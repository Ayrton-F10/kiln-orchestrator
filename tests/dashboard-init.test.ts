import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { request } from "node:http";
import type { IncomingMessage } from "node:http";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startDashboard } from "@ai-hero/sandcastle";

const gitRepo = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "dashboard-init-"));
  execFileSync("git", ["init", "-b", "main"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["commit", "--allow-empty", "-m", "init"], {
    cwd: dir,
    stdio: "ignore",
  });
  return dir;
};

const readResponse = async (
  outgoing: ReturnType<typeof request>,
): Promise<IncomingMessage> => {
  const emitted: unknown = await once(outgoing, "response");
  if (!Array.isArray(emitted)) {
    throw new TypeError("HTTP response missing");
  }
  const incoming: unknown = emitted[0];
  if (!(incoming instanceof Object)) {
    throw new TypeError("HTTP response missing");
  }
  return incoming as IncomingMessage;
};

const postJson = async (
  url: URL,
  body: unknown,
): Promise<{ status: number | undefined; body: string }> => {
  const payload = JSON.stringify(body);
  const outgoing = request(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
  });
  outgoing.end(payload);
  const incoming = await readResponse(outgoing);
  let text = "";
  for await (const chunk of incoming) {
    text += String(chunk);
  }
  return { status: incoming.statusCode, body: text };
};

describe("dashboard workspace initialization", () => {
  let dirs: string[] = [];

  beforeEach(() => {
    dirs = [];
  });

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("initializes a folder when it is added as a workspace", async () => {
    const root = gitRepo();
    const target = gitRepo();
    dirs.push(root, target);
    const dashboard = await startDashboard({ cwd: root });
    try {
      const response = await postJson(
        new URL("/api/workspaces", dashboard.url),
        { cwd: target },
      );

      expect(response.status).toBe(201);
      const configPath = join(target, ".sandcastle", "config.json");
      expect(existsSync(configPath)).toBe(true);
      expect(JSON.parse(readFileSync(configPath, "utf8"))).toMatchObject({
        vcs: "git",
        reviewAgent: "pr-agent",
      });
      expect(existsSync(join(target, ".sandcastle", "main.mts"))).toBe(true);
    } finally {
      await dashboard.close();
    }
  }, 30_000);
});
