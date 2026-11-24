import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startDashboard } from "@ai-hero/sandcastle";
import { Context } from "@deepseek-ai/cordis";
import { WebServer } from "@deepseek-ai/dsh-host-webserver";
import { expect, it, vi } from "vitest";
import * as plugin from "@ai-hero/sandcastle/dsh-dashboard";

it("shares the authenticated dashboard with dsh and disposes only its proxy", async () => {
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
    const authorization = ctx.on("webserver/authorize", (request) => {
      const { headers } = request;
      const token =
        headers instanceof Headers
          ? headers.get("authorization")
          : headers.authorization;
      return token === "Bearer dsh-test"
        ? { kind: "allow", peer }
        : { kind: "deny", status: 401 };
    });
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
      const assetPath = /src="(\.\/assets\/[^"]+)"/u.exec(html)?.[1];
      expect(assetPath).toBeDefined();
      const asset = await fetch(new URL(assetPath!, page.url), options);
      expect(asset.status).toBe(200);
      await asset.body?.cancel();

      dashboard.createStandaloneBridge("shared-run", "Shared run");
      const remoteState = await fetch(`${kiln}/api/state`, options);
      expect(remoteState.ok).toBe(true);
      expect(await remoteState.json()).toEqual(
        await (await fetch(new URL("/api/state", dashboard.url))).json(),
      );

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
      const reader = events.body!.getReader();
      expect(new TextDecoder().decode((await reader.read()).value)).toContain(
        "connected",
      );

      const aborted = await fetch(`${kiln}/api/runs/shared-run/abort`, {
        method: "POST",
        headers: { ...headers, origin },
      });
      expect(await aborted.json()).toEqual({ ok: true });
      expect(
        dashboard.runs.get("shared-run")?.abortController.signal.aborted,
      ).toBe(true);

      await bridge.dispose();
      await expect(reader.read()).rejects.toThrow();
      const afterUnload = await fetch(`${kiln}/api/state`, options);
      expect(afterUnload.status).toBe(404);
      await afterUnload.body?.cancel();
      expect((await fetch(new URL("/api/state", dashboard.url))).ok).toBe(true);

      const ownerEvents = await fetch(new URL("/api/events", dashboard.url));
      const ownerReader = ownerEvents.body!.getReader();
      await ownerReader.read();
      const closed = ownerReader.read().then(
        (result) => result.done,
        () => true,
      );
      await dashboard.close();
      expect(await closed).toBe(true);
    } finally {
      await bridge.dispose();
      await dashboard.close();
      await authorization();
    }
  } finally {
    await server.dispose();
    vi.unstubAllEnvs();
    await rm(cwd, { recursive: true, force: true });
  }
});
