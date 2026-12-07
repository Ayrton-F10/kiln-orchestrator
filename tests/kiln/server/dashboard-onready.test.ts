import { execFileSync, spawn } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

// The dashboard start spawns real plugins and an HTTP listener, so the default
// timeout is too tight when the suite runs in parallel.
vi.setConfig({ testTimeout: 30_000 });

// `startDashboardEffect` is the dashboard's Effect entry point, not re-exported
// through the package surface. Like tests/kiln/server/lock.test.ts, this drives
// it in a real Node process through tsx, reached by an absolute file URL rather
// than a relative import into src/, so the fork-local `onReady` contract can be
// tested without widening the public API.

const ROOT = join(import.meta.dirname, "..", "..", "..");
const TSX = pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href;
const SERVER_URL = pathToFileURL(
  join(ROOT, "src", "dashboard", "server.ts"),
).href;
const RUN_URL = pathToFileURL(join(ROOT, "src", "run.ts")).href;

const SERVER_PATH = "KILN_DASHBOARD_SERVER";
const RUN_PATH = "KILN_DASHBOARD_RUN";
const PORT_PATH = "KILN_DASHBOARD_PORT";
const CWD_PATH = "KILN_DASHBOARD_CWD";

// A hook that throws must surface as a typed failure with the server it was
// handed closed — never as a defect that leaks the listener. The probe starts
// the dashboard, records the failure, then tries to rebind the same port: the
// bind only succeeds if the failed start released its server.
const PROBE = `
import { createServer } from "node:http";
import { FetchHttpClient } from "@effect/platform";
import { NodeFileSystem } from "@effect/platform-node";
import { Effect, Layer, ManagedRuntime } from "effect";
const { startDashboardEffect } = await import(process.env.${SERVER_PATH});
const { run } = await import(process.env.${RUN_PATH});
const runtime = ManagedRuntime.make(
  Layer.merge(NodeFileSystem.layer, FetchHttpClient.layer),
);
const port = Number(process.env.${PORT_PATH});
const program = startDashboardEffect(
  { cwd: process.env.${CWD_PATH}, vcs: "git", port },
  run,
  {
    runtime,
    extras: {
      onReady: () => {
        throw new Error("onReady boom");
      },
    },
  },
);
const either = await runtime.runPromise(program.pipe(Effect.either));
const canRebind = await new Promise((resolve) => {
  const probe = createServer();
  probe.once("error", () => resolve(false));
  probe.listen(port, "127.0.0.1", () => probe.close(() => resolve(true)));
});
process.stdout.write(
  JSON.stringify(
    either._tag === "Left"
      ? { ok: true, message: either.left.message, canRebind }
      : { ok: false, canRebind: false, message: "the start unexpectedly succeeded" },
  ),
  () => process.exit(0),
);
`;

const probeSchema = z.object({
  ok: z.boolean(),
  message: z.string(),
  canRebind: z.boolean(),
});

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(
    roots
      .splice(0)
      .map(async (root) => rm(root, { recursive: true, force: true })),
  );
});

const makeRepo = async (): Promise<string> => {
  const root = await mkdtemp(join(tmpdir(), "kiln-onready-"));
  roots.push(root);
  const cwd = join(root, "repo");
  await mkdir(join(cwd, ".sandcastle"), { recursive: true });
  execFileSync("git", ["init", "-b", "main"], { cwd, stdio: "ignore" });
  execFileSync("git", ["commit", "--allow-empty", "-m", "init"], {
    cwd,
    stdio: "ignore",
  });
  return cwd;
};

/** An ephemeral port, bound then released, to start the dashboard on. */
const freePort = async (): Promise<number> => {
  const probe = createServer();
  await new Promise<void>((resolve) => {
    probe.listen(0, "127.0.0.1", resolve);
  });
  const address = probe.address();
  const port =
    typeof address === "object" && address !== null ? address.port : 0;
  await new Promise<void>((resolve, reject) => {
    probe.close((error) => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });
  });
  return port;
};

interface ProbeRun {
  readonly stdout: string;
  readonly stderr: string;
  readonly code: number | null;
}

const runProbe = async (input: {
  readonly cwd: string;
  readonly port: number;
}): Promise<ProbeRun> =>
  new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ["--import", TSX, "--input-type=module", "--eval", PROBE],
      {
        cwd: ROOT,
        env: {
          ...process.env,
          [SERVER_PATH]: SERVER_URL,
          [RUN_PATH]: RUN_URL,
          [PORT_PATH]: String(input.port),
          [CWD_PATH]: input.cwd,
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => {
      resolve({ stdout, stderr, code });
    });
  });

describe("dashboard start onReady", () => {
  it("turns a throwing onReady into a typed failure and releases its server", async () => {
    const cwd = await makeRepo();
    const port = await freePort();

    const { stdout, stderr, code } = await runProbe({ cwd, port });

    expect(stderr).toBe("");
    const parsed = probeSchema.parse(JSON.parse(stdout));
    expect(parsed.ok).toBe(true);
    expect(parsed.message).toContain("onReady boom");
    expect(parsed.canRebind).toBe(true);
    expect(code).toBe(0);
  });
});
