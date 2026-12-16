import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startDashboard } from "@f10-io/kiln-orchestrator";
import { Context } from "@deepseek-ai/cordis";
import { WebServer } from "@deepseek-ai/dsh-host-webserver";
import type {
  WebAdmission,
  WebAuthRequest,
} from "@deepseek-ai/dsh-host-webserver";
import { assert, expect, test, vi } from "vitest";
import * as plugin from "@f10-io/kiln-orchestrator/dsh-dashboard";

const bytesOf = (value: unknown): Uint8Array => {
  if (!(value instanceof Uint8Array)) {
    throw new TypeError("expected the events stream to send a chunk");
  }
  return value;
};

const assetPathOf = (html: string): string => {
  const assetPath = /src="(?<path>\.\/assets\/[^"]+)"/u.exec(html)?.groups
    ?.path;
  if (assetPath === undefined) {
    throw new TypeError("missing the dashboard asset path");
  }
  return assetPath;
};

const authorizeWith =
  (peer: { readonly signal?: AbortSignal | undefined }) =>
  (request: WebAuthRequest): WebAdmission => {
    const { headers } = request;
    const authorization =
      headers instanceof Headers
        ? headers.get("authorization")
        : headers.authorization;
    if (authorization === "Bearer dsh-test") {
      return { kind: "allow", peer };
    }
    return { kind: "deny", status: 401 };
  };

test("shares the authenticated dashboard with dsh and disposes only its proxy", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "kiln-dsh-"));
  const file = join(cwd, "token");
  const token = "dashboard-bridge-token-for-the-test";
  await writeFile(file, token, { mode: 0o600 });
  vi.stubEnv("KILN_DSH_TOKEN_FILE", file);

  const ctx = new Context();
  const server = ctx.plugin(WebServer, { host: "127.0.0.1", port: 0 });
  try {
    await server;
    const peer = { signal: new AbortController().signal };
    const authorization = ctx.on("webserver/authorize", authorizeWith(peer));
    const dashboard = await startDashboard({
      cwd,
      vcs: "git",
      dshBridgeToken: token,
    });
    const port = Number(new URL(dashboard.url).port);
    const bridge = ctx.plugin(plugin, { port });
    try {
      await bridge;
      const origin = ctx.webServer.getOrigin();
      const kiln = `${origin}/kiln`;
      const headers = { authorization: "Bearer dsh-test" };
      const options = { headers };
      const denied = await fetch(`${kiln}/api/state`);
      expect(denied.status).toBe(401);
      await denied.body?.cancel();

      const ownerDenied = await fetch(
        new URL("/__kiln_dsh/api/state", dashboard.url),
      );
      expect(ownerDenied.status).toBe(404);
      await ownerDenied.body?.cancel();
      const page = await fetch(kiln, options);
      expect(page.url).toBe(`${kiln}/`);
      expect(page.status).toBe(200);
      const html = await page.text();
      const assetPath = assetPathOf(html);
      expect(assetPath).toBeDefined();
      const asset = await fetch(new URL(assetPath, page.url), options);
      expect(asset.status).toBe(200);
      await asset.body?.cancel();

      dashboard.createStandaloneBridge("shared-run", "Shared run");
      const remoteState = await fetch(`${kiln}/api/state`, options);
      expect(remoteState.ok).toBe(true);
      const remoteBody: unknown = await remoteState.json();
      const ownerState = await fetch(new URL("/api/state", dashboard.url));
      const ownerBody: unknown = await ownerState.json();
      expect(remoteBody).toStrictEqual(ownerBody);

      const rejected = await fetch(`${kiln}/api/runs/shared-run/abort`, {
        method: "POST",
        headers: { ...headers, origin: "https://untrusted.example" },
      });
      expect(rejected.status).toBe(403);
      await rejected.body?.cancel();
      expect(
        dashboard.runs.get("shared-run")?.abortController.signal.aborted,
      ).toBe(false);

      const events = await fetch(`${kiln}/api/events`, options);
      expect(events.headers.get("content-type")).toContain("text/event-stream");
      assert(events.body);
      const reader = events.body.getReader();
      const connected = await reader.read();
      const connectedValue: unknown = connected.value;
      expect(new TextDecoder().decode(bytesOf(connectedValue))).toContain(
        "connected",
      );

      const aborted = await fetch(`${kiln}/api/runs/shared-run/abort`, {
        method: "POST",
        headers: { ...headers, origin },
      });
      await expect(aborted.json()).resolves.toStrictEqual({ ok: true });
      expect(
        dashboard.runs.get("shared-run")?.abortController.signal.aborted,
      ).toBe(true);
      const abortEvent = await reader.read();
      expect(new TextDecoder().decode(bytesOf(abortEvent.value))).toContain(
        "run_aborted",
      );

      await bridge.dispose();
      await expect(reader.read()).rejects.toThrow("terminated");
      const afterUnload = await fetch(`${kiln}/api/state`, options);
      expect(afterUnload.status).toBe(404);
      await afterUnload.body?.cancel();
      const ownerAfterUnload = await fetch(
        new URL("/api/state", dashboard.url),
      );
      expect(ownerAfterUnload.ok).toBe(true);

      const ownerEvents = await fetch(new URL("/api/events", dashboard.url));
      assert(ownerEvents.body);
      const ownerReader = ownerEvents.body.getReader();
      await ownerReader.read();
      const closed = ownerReader.read().then(
        (result) => result.done,
        () => true,
      );
      await dashboard.close();
      await expect(closed).resolves.toBe(true);
    } finally {
      await bridge.dispose();
      await dashboard.close();
      authorization();
    }
  } finally {
    await server.dispose();
    vi.unstubAllEnvs();
    await rm(cwd, { recursive: true, force: true });
  }
});
