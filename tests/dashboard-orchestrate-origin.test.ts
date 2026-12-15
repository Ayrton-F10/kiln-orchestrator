import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { IncomingMessage, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startDashboard } from "@f10-io/kiln-orchestrator";
import type { SandcastleDashboard } from "@f10-io/kiln-orchestrator";

interface PostResult {
  readonly status: number | undefined;
  readonly body: string;
}

const errorMessage = (body: string): string => {
  const parsed: unknown = JSON.parse(body);
  if (typeof parsed !== "object" || parsed === null || !("error" in parsed)) {
    return "";
  }
  const { error } = parsed;
  return typeof error === "string" ? error : "";
};

const readResponse = async (
  outgoing: ReturnType<typeof request>,
): Promise<IncomingMessage> => {
  const emitted: unknown = await once(outgoing, "response");
  if (!Array.isArray(emitted)) {
    throw new TypeError("HTTP response missing");
  }
  const incoming: unknown = emitted[0];
  if (!(incoming instanceof IncomingMessage)) {
    throw new TypeError("HTTP response missing");
  }
  return incoming;
};

const postJson = async (
  url: URL,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<PostResult> => {
  const outgoing = request(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
  });
  outgoing.end(JSON.stringify(body));
  const incoming = await readResponse(outgoing);
  let text = "";
  for await (const chunk of incoming) {
    text += String(chunk);
  }
  return { status: incoming.statusCode, body: text };
};

describe("POST /api/orchestrate origin guard", () => {
  let cwd = "";
  let dashboard: SandcastleDashboard | undefined;

  beforeEach(async () => {
    cwd = mkdtempSync(join(tmpdir(), "dashboard-orchestrate-origin-"));
    execFileSync("git", ["init", "-b", "main"], { cwd, stdio: "ignore" });
    execFileSync("git", ["commit", "--allow-empty", "-m", "init"], {
      cwd,
      stdio: "ignore",
    });
    dashboard = await startDashboard({ cwd, vcs: "git" });
  });

  afterEach(async () => {
    await dashboard?.close();
    dashboard = undefined;
    rmSync(cwd, { recursive: true, force: true });
  });

  it("rejects a foreign Origin with 403", async () => {
    const current = expectDashboard(dashboard);
    const result = await postJson(
      new URL("/api/orchestrate", current.url),
      { prompt: "Start a fixture orchestration." },
      { origin: "https://evil.example" },
    );

    expect(result.status).toBe(403);
    expect(errorMessage(result.body)).toContain("dashboard");
    expect(current.runs.size).toBe(0);
    expect(current.plans.size).toBe(0);
  });

  it("rejects a missing Origin marked cross-site with 403", async () => {
    const current = expectDashboard(dashboard);
    const result = await postJson(
      new URL("/api/orchestrate", current.url),
      { prompt: "Start a fixture orchestration." },
      { "sec-fetch-site": "cross-site" },
    );

    expect(result.status).toBe(403);
    expect(errorMessage(result.body)).toContain("dashboard");
    expect(current.runs.size).toBe(0);
    expect(current.plans.size).toBe(0);
  });

  it("does not reject a same-origin request at the guard", async () => {
    const current = expectDashboard(dashboard);
    const result = await postJson(
      new URL("/api/orchestrate", current.url),
      {},
      { origin: new URL(current.url).origin },
    );

    expect(result.status).not.toBe(403);
    expect(result.status).toBe(400);
  });

  it("does not reject an Origin-less non-cross-site request at the guard", async () => {
    const current = expectDashboard(dashboard);
    const result = await postJson(
      new URL("/api/orchestrate", current.url),
      {},
      { "sec-fetch-site": "same-origin" },
    );

    expect(result.status).not.toBe(403);
    expect(result.status).toBe(400);
  });
});

const expectDashboard = (
  dashboard: SandcastleDashboard | undefined,
): SandcastleDashboard => {
  if (dashboard === undefined) {
    throw new Error("Expected the dashboard to be running");
  }
  return dashboard;
};
