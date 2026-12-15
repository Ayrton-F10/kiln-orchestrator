import { createServer } from "node:http";
import type { Server } from "node:http";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearServerDiscovery,
  probeServerHealth,
  readServerDiscovery,
  serverDiscoveryPath,
  writeServerDiscovery,
} from "@f10-io/kiln-orchestrator";
import type { HealthProbe, ServerEntry } from "@f10-io/kiln-orchestrator";

// Discovery is the file that tells a Kiln client where the local server is.
// These tests pin its read path — missing, live, stale — and that a write and
// a clear are atomic and round-trip the token.

const dirs: string[] = [];

/** A fresh config home, pointed at by `XDG_CONFIG_HOME`. */
const tempConfigHome = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), "kiln-discovery-"));
  dirs.push(dir);
  vi.stubEnv("XDG_CONFIG_HOME", dir);
  return dir;
};

afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(
    dirs
      .splice(0)
      .map(async (dir) => rm(dir, { recursive: true, force: true })),
  );
});

const entry = (overrides: Partial<ServerEntry> = {}): ServerEntry => ({
  url: "http://127.0.0.1:3417",
  pid: 4242,
  token: "secret-token",
  generation: 1,
  startedAt: "2026-12-06T00:00:00.000Z",
  version: "0.15.0",
  ...overrides,
});

/** A probe that reports a server with the given pid. */
const reportingProbe =
  (pid: number): HealthProbe =>
  async () => ({ pid });

/** A probe for a server that does not answer. */
const unreachableProbe: HealthProbe = async () => undefined;

const readRaw = async (): Promise<unknown> => {
  const text = await readFile(serverDiscoveryPath(), "utf8");
  const parsed: unknown = JSON.parse(text);
  return parsed;
};

const canReadFile = async (): Promise<boolean> => {
  try {
    await readFile(serverDiscoveryPath(), "utf8");
    return true;
  } catch {
    return false;
  }
};

/** Listen on an ephemeral port, resolving to the port the OS assigned. */
const listen = async (server: Server): Promise<number> =>
  new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        throw new Error("the test server has no TCP address");
      }
      resolve(address.port);
    });
  });

/** Close the server, dropping any kept-alive connections first. */
const close = async (server: Server): Promise<void> =>
  new Promise((resolve) => {
    server.closeAllConnections();
    server.close(() => {
      resolve();
    });
  });

describe("server discovery", () => {
  it("reports no server when the discovery file is missing", async () => {
    await tempConfigHome();

    const result = await readServerDiscovery(reportingProbe(4242));

    expect(result).toStrictEqual({ status: "none" });
  });

  it("reuses a live server whose pid matches the probe", async () => {
    await tempConfigHome();
    const server = entry();
    await writeServerDiscovery(server);

    const result = await readServerDiscovery(reportingProbe(server.pid));

    expect(result).toStrictEqual({ status: "live", server });
  });

  it("reports a server stale when the probe reports a different pid", async () => {
    await tempConfigHome();
    await writeServerDiscovery(entry({ pid: 1 }));

    const result = await readServerDiscovery(reportingProbe(2));

    expect(result).toStrictEqual({ status: "stale" });
  });

  it("reports a server stale when the health probe fails", async () => {
    await tempConfigHome();
    await writeServerDiscovery(entry());

    const result = await readServerDiscovery(unreachableProbe);

    expect(result).toStrictEqual({ status: "stale" });
  });

  it("reports an unreadable entry stale", async () => {
    const dir = await tempConfigHome();
    await mkdir(join(dir, "kiln"), { recursive: true });
    await writeFile(serverDiscoveryPath(), "{ not json", "utf8");

    const result = await readServerDiscovery(reportingProbe(4242));

    expect(result).toStrictEqual({ status: "stale" });
  });

  it("reports a stale server when the entry cannot be read as a file", async () => {
    await tempConfigHome();
    // A directory sits at the entry's path: it exists, but reading it as a
    // file fails, so the read path must report stale rather than throw.
    await mkdir(serverDiscoveryPath(), { recursive: true });

    const result = await readServerDiscovery(reportingProbe(4242));

    expect(result).toStrictEqual({ status: "stale" });
  });

  it.skipIf(process.platform === "win32")(
    "writes the token owner-only",
    async () => {
      await tempConfigHome();

      await writeServerDiscovery(entry({ token: "ingest-token-xyz" }));

      const file = await stat(serverDiscoveryPath());
      const directory = await stat(dirname(serverDiscoveryPath()));
      // Group and other have no access, so another local user cannot read the
      // bearer token. Assert the permission bits that expose it are clear,
      // which holds whatever the process umask is.
      expect(file.mode % 0o100).toBe(0);
      expect(directory.mode % 0o100).toBe(0);
    },
  );

  it("round-trips the entry, token included, and clears it", async () => {
    await tempConfigHome();
    const server = entry({ token: "ingest-token-xyz" });

    await writeServerDiscovery(server);

    await expect(readRaw()).resolves.toStrictEqual(server);

    await clearServerDiscovery();

    await expect(canReadFile()).resolves.toBe(false);
  });

  it("resolves a duplicate start to the last entry", async () => {
    await tempConfigHome();
    const first = entry({ url: "http://127.0.0.1:1111", pid: 1111 });
    const second = entry({ url: "http://127.0.0.1:2222", pid: 2222 });

    await writeServerDiscovery(first);
    await writeServerDiscovery(second);

    await expect(readRaw()).resolves.toStrictEqual(second);
    await expect(
      readServerDiscovery(reportingProbe(second.pid)),
    ).resolves.toStrictEqual({ status: "live", server: second });
  });

  it("reuses a live server the production probe reaches over HTTP", async () => {
    await tempConfigHome();
    const server = createServer((_request, response) => {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ pid: 7777 }));
    });
    const port = await listen(server);
    try {
      const value = entry({
        url: `http://127.0.0.1:${String(port)}`,
        pid: 7777,
      });
      await writeServerDiscovery(value);

      const result = await readServerDiscovery(probeServerHealth);

      expect(result).toStrictEqual({ status: "live", server: value });
    } finally {
      await close(server);
    }
  });

  it("reports a server stale when the production probe cannot connect", async () => {
    await tempConfigHome();
    await writeServerDiscovery(entry({ url: "http://127.0.0.1:1", pid: 7777 }));

    const result = await readServerDiscovery(probeServerHealth);

    expect(result).toStrictEqual({ status: "stale" });
  });
});
