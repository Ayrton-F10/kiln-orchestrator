import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { startDashboard } from "@f10-io/kiln-orchestrator";

const graphSchema = z.object({
  graph: z.object({
    revision: z.number().int().nonnegative(),
    nodes: z.array(
      z.object({
        id: z.string(),
        issueRef: z.string().optional(),
        parentId: z.string().optional(),
        contentSource: z.enum(["tracker", "local"]),
        title: z.string(),
        body: z.string().optional(),
        acceptance: z.array(z.string()),
        dependsOn: z.array(z.string()),
        branch: z.string().optional(),
      }),
    ),
  }),
  error: z.string().optional(),
});

const plan = {
  tasks: [
    {
      key: "first",
      title: "First deliverable",
      body: "Produce the first fixture.",
      acceptance: ["The first fixture exists."],
      dependsOn: [],
      branch: "sandcastle/first",
    },
    {
      key: "second",
      title: "Second deliverable",
      body: "Produce the dependent fixture.",
      acceptance: ["The second fixture exists."],
      dependsOn: ["first"],
      branch: "sandcastle/second",
    },
  ],
};

const nestedPlan = {
  tasks: [
    {
      key: "foundation",
      title: "Foundation",
      body: "Lay the foundation.",
      acceptance: ["The foundation exists."],
      dependsOn: [],
      branch: "sandcastle/foundation",
    },
    {
      key: "feature",
      title: "Feature",
      dependsOn: ["foundation"],
      children: [
        {
          key: "api",
          title: "API",
          body: "Build the API.",
          acceptance: ["The API works."],
          dependsOn: [],
          branch: "sandcastle/api",
        },
        {
          key: "ui",
          title: "UI",
          body: "Build the UI.",
          acceptance: ["The UI works."],
          dependsOn: ["api"],
          branch: "sandcastle/ui",
        },
      ],
    },
  ],
};

const event = (text: string): string =>
  JSON.stringify({ type: "text", part: { type: "text", text } });

const tempRepo = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "work-graph-plan-"));
  execFileSync("git", ["init", "-b", "main"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["commit", "--allow-empty", "-m", "init"], {
    cwd: dir,
    stdio: "ignore",
  });
  return dir;
};

const graphUrl = (dashboardUrl: string, cwd: string): URL => {
  const url = new URL("/api/work-graph", dashboardUrl);
  url.searchParams.set("cwd", cwd);
  return url;
};

const launch = async (dashboardUrl: string, body: unknown): Promise<Response> =>
  fetch(new URL("/api/orchestrate", dashboardUrl), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

describe("plan projection into the work graph", () => {
  let dirs: string[] = [];

  beforeEach(() => {
    dirs = [];
  });

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
    vi.unstubAllEnvs();
  });

  it.skipIf(process.platform === "win32")(
    "records the issue root, sub-issues and dependency edges",
    async () => {
      const root = tempRepo();
      const bin = mkdtempSync(join(tmpdir(), "work-graph-plan-bin-"));
      dirs.push(root, bin);
      mkdirSync(join(root, ".sandcastle"));
      writeFileSync(
        join(root, ".sandcastle", "config.json"),
        JSON.stringify({
          agent: "opencode",
          sandboxProvider: "no-sandbox",
          reviewAgent: "builtin",
        }),
      );
      writeFileSync(
        join(bin, "opencode"),
        `#!/bin/sh
for arg do prompt="$arg"; done
case "$prompt" in
  *'# TASK DOCUMENT'*) printf '%s\\n' '${event(`<plan>${JSON.stringify(plan)}</plan>`)}' ;;
  *) printf '%s\\n' '${event("<promise>COMPLETE</promise>")}' ;;
esac
`,
        { mode: 0o755 },
      );
      vi.stubEnv("PATH", [bin, process.env.PATH].join(delimiter));
      const dashboard = await startDashboard({ cwd: root, vcs: "git" });
      try {
        const response = await launch(dashboard.url, {
          prompt: "Build the fixture.",
          issue: "owner/repo#7",
        });
        expect(response.status).toBe(202);
        const readGraph = async () => {
          const graphResponse = await fetch(graphUrl(dashboard.url, root));
          return graphSchema.parse(await graphResponse.json());
        };
        await expect
          .poll(
            async () => {
              const payload = await readGraph();
              return payload.graph.nodes.length;
            },
            { timeout: 15_000 },
          )
          .toBe(3);
        const payload = await readGraph();
        const { nodes } = payload.graph;
        const byId = new Map(nodes.map((node) => [node.id, node]));
        expect(byId.get("issue:owner/repo#7")).toMatchObject({
          issueRef: "owner/repo#7",
          contentSource: "tracker",
        });
        expect(byId.get("issue:owner/repo#7/first")).toMatchObject({
          parentId: "issue:owner/repo#7",
          dependsOn: [],
        });
        expect(byId.get("issue:owner/repo#7/second")).toMatchObject({
          parentId: "issue:owner/repo#7",
          dependsOn: ["issue:owner/repo#7/first"],
        });
      } finally {
        await dashboard.close();
      }
    },
    30_000,
  );

  it.skipIf(process.platform === "win32")(
    "projects a hierarchical plan into group and deliverable nodes",
    async () => {
      const root = tempRepo();
      const bin = mkdtempSync(join(tmpdir(), "work-graph-plan-bin-"));
      dirs.push(root, bin);
      mkdirSync(join(root, ".sandcastle"));
      writeFileSync(
        join(root, ".sandcastle", "config.json"),
        JSON.stringify({
          agent: "opencode",
          sandboxProvider: "no-sandbox",
          reviewAgent: "builtin",
        }),
      );
      writeFileSync(
        join(bin, "opencode"),
        `#!/bin/sh
for arg do prompt="$arg"; done
case "$prompt" in
  *'# TASK DOCUMENT'*) printf '%s\\n' '${event(`<plan>${JSON.stringify(nestedPlan)}</plan>`)}' ;;
  *) printf '%s\\n' '${event("<promise>COMPLETE</promise>")}' ;;
esac
`,
        { mode: 0o755 },
      );
      vi.stubEnv("PATH", [bin, process.env.PATH].join(delimiter));
      const dashboard = await startDashboard({ cwd: root, vcs: "git" });
      try {
        const response = await launch(dashboard.url, {
          prompt: "Build the fixture.",
          issue: "owner/repo#7",
        });
        expect(response.status).toBe(202);
        const readGraph = async () => {
          const graphResponse = await fetch(graphUrl(dashboard.url, root));
          return graphSchema.parse(await graphResponse.json());
        };
        await expect
          .poll(
            async () => {
              const payload = await readGraph();
              return payload.graph.nodes.length;
            },
            { timeout: 15_000 },
          )
          .toBe(5);
        const payload = await readGraph();
        const { nodes } = payload.graph;
        const byId = new Map(nodes.map((node) => [node.id, node]));
        const group = byId.get("issue:owner/repo#7/feature");
        expect(group).toMatchObject({
          parentId: "issue:owner/repo#7",
          title: "Feature",
          acceptance: [],
          dependsOn: ["issue:owner/repo#7/foundation"],
        });
        expect(group?.body).toBeUndefined();
        expect(byId.get("issue:owner/repo#7/api")).toMatchObject({
          parentId: "issue:owner/repo#7/feature",
          dependsOn: [],
        });
        expect(byId.get("issue:owner/repo#7/ui")).toMatchObject({
          parentId: "issue:owner/repo#7/feature",
          dependsOn: ["issue:owner/repo#7/api"],
        });
      } finally {
        await dashboard.close();
      }
    },
    30_000,
  );
});
