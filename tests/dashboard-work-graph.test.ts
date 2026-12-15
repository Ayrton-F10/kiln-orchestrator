import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { startDashboard } from "@f10-io/kiln-orchestrator";

const nodeSchema = z.object({
  id: z.string(),
  issueRef: z.string().optional(),
  parentId: z.string().optional(),
  contentSource: z.enum(["tracker", "local"]),
  title: z.string(),
  body: z.string().optional(),
  acceptance: z.array(z.string()),
  dependsOn: z.array(z.string()),
  branch: z.string().optional(),
});

const graphSchema = z.object({
  version: z.literal(1),
  revision: z.number().int().nonnegative(),
  nodes: z.array(nodeSchema),
});

const responseSchema = z.object({
  graph: graphSchema,
  error: z.string().optional(),
});

const errorSchema = z.object({ error: z.string() });

type NodeInput = z.infer<typeof nodeSchema>;

const node = (id: string, overrides: Partial<NodeInput> = {}): NodeInput => ({
  id,
  contentSource: "local",
  title: `Title ${id}`,
  acceptance: [],
  dependsOn: [],
  ...overrides,
});

const tempRepo = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "work-graph-"));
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

const putGraph = async (url: URL, body: unknown): Promise<Response> =>
  fetch(url, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const readGraph = async (url: URL) => {
  const response = await fetch(url);
  return {
    status: response.status,
    payload: responseSchema.parse(await response.json()),
  };
};

describe("work graph", () => {
  let dirs: string[] = [];

  beforeEach(() => {
    dirs = [];
  });

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("serves an empty graph when none is saved", async () => {
    const dir = tempRepo();
    dirs.push(dir);
    const dashboard = await startDashboard({ cwd: dir });
    try {
      const { status, payload } = await readGraph(graphUrl(dashboard.url, dir));
      expect(status).toBe(200);
      expect(payload.graph).toStrictEqual({
        version: 1,
        revision: 0,
        nodes: [],
      });
      expect(payload.error).toBeUndefined();
    } finally {
      await dashboard.close();
    }
  });

  it("persists nodes and dependency edges across restarts", async () => {
    const dir = tempRepo();
    dirs.push(dir);
    const nodes = [
      node("issue", {
        issueRef: "o/r#7",
        contentSource: "tracker",
        title: "Bug",
      }),
      node("child", { parentId: "issue", dependsOn: ["issue"] }),
    ];
    let dashboard = await startDashboard({ cwd: dir });
    try {
      const response = await putGraph(graphUrl(dashboard.url, dir), {
        expectedRevision: 0,
        nodes,
      });
      expect(response.status).toBe(200);
      const written = responseSchema.parse(await response.json());
      expect(written.graph.revision).toBe(1);
      expect(written.graph.nodes.map((entry) => entry.id)).toStrictEqual([
        "issue",
        "child",
      ]);
      await dashboard.close();
      dashboard = await startDashboard({ cwd: dir });
      const { payload } = await readGraph(graphUrl(dashboard.url, dir));
      expect(payload.graph.revision).toBe(1);
      expect(payload.graph.nodes).toStrictEqual(nodes);
    } finally {
      await dashboard.close();
    }
  });

  it("rejects a write against a stale revision", async () => {
    const dir = tempRepo();
    dirs.push(dir);
    const dashboard = await startDashboard({ cwd: dir });
    try {
      const url = graphUrl(dashboard.url, dir);
      await putGraph(url, { expectedRevision: 0, nodes: [node("a")] });
      const response = await putGraph(url, {
        expectedRevision: 0,
        nodes: [node("b")],
      });
      expect(response.status).toBe(409);
      const payload = errorSchema.parse(await response.json());
      expect(payload.error).toMatch(/revision/u);
    } finally {
      await dashboard.close();
    }
  });

  it("rejects unknown dependencies and dependency cycles", async () => {
    const dir = tempRepo();
    dirs.push(dir);
    const dashboard = await startDashboard({ cwd: dir });
    try {
      const url = graphUrl(dashboard.url, dir);
      const unknown = await putGraph(url, {
        expectedRevision: 0,
        nodes: [node("a", { dependsOn: ["missing"] })],
      });
      expect(unknown.status).toBe(400);
      expect(errorSchema.parse(await unknown.json()).error).toMatch(/unknown/u);

      const cycle = await putGraph(url, {
        expectedRevision: 0,
        nodes: [
          node("a", { dependsOn: ["b"] }),
          node("b", { dependsOn: ["a"] }),
        ],
      });
      expect(cycle.status).toBe(400);
      expect(errorSchema.parse(await cycle.json()).error).toMatch(/cycle/u);
    } finally {
      await dashboard.close();
    }
  });

  it("rejects duplicate ids and duplicate issue references", async () => {
    const dir = tempRepo();
    dirs.push(dir);
    const dashboard = await startDashboard({ cwd: dir });
    try {
      const url = graphUrl(dashboard.url, dir);
      const duplicateId = await putGraph(url, {
        expectedRevision: 0,
        nodes: [node("a"), node("a")],
      });
      expect(duplicateId.status).toBe(400);
      expect(errorSchema.parse(await duplicateId.json()).error).toMatch(
        /duplicate/u,
      );

      const duplicateRef = await putGraph(url, {
        expectedRevision: 0,
        nodes: [
          node("a", { issueRef: "o/r#1", contentSource: "tracker" }),
          node("b", { issueRef: "o/r#1", contentSource: "tracker" }),
        ],
      });
      expect(duplicateRef.status).toBe(400);
      expect(errorSchema.parse(await duplicateRef.json()).error).toMatch(
        /duplicate/u,
      );
    } finally {
      await dashboard.close();
    }
  });

  it("rejects a tracker node without an issue reference", async () => {
    const dir = tempRepo();
    dirs.push(dir);
    const dashboard = await startDashboard({ cwd: dir });
    try {
      const response = await putGraph(graphUrl(dashboard.url, dir), {
        expectedRevision: 0,
        nodes: [node("a", { contentSource: "tracker" })],
      });
      expect(response.status).toBe(400);
      expect(errorSchema.parse(await response.json()).error).toMatch(
        /content source/u,
      );
    } finally {
      await dashboard.close();
    }
  });

  it("pins an issue reference once it is set", async () => {
    const dir = tempRepo();
    dirs.push(dir);
    const dashboard = await startDashboard({ cwd: dir });
    try {
      const url = graphUrl(dashboard.url, dir);
      const first = await putGraph(url, {
        expectedRevision: 0,
        nodes: [node("a", { issueRef: "o/r#1", contentSource: "tracker" })],
      });
      expect(first.status).toBe(200);
      const response = await putGraph(url, {
        expectedRevision: 1,
        nodes: [node("a", { issueRef: "o/r#2", contentSource: "tracker" })],
      });
      expect(response.status).toBe(409);
      expect(errorSchema.parse(await response.json()).error).toMatch(/pinned/u);
    } finally {
      await dashboard.close();
    }
  });

  it("rejects a parent cycle", async () => {
    const dir = tempRepo();
    dirs.push(dir);
    const dashboard = await startDashboard({ cwd: dir });
    try {
      const response = await putGraph(graphUrl(dashboard.url, dir), {
        expectedRevision: 0,
        nodes: [node("a", { parentId: "b" }), node("b", { parentId: "a" })],
      });
      expect(response.status).toBe(400);
      expect(errorSchema.parse(await response.json()).error).toMatch(/cycle/u);
    } finally {
      await dashboard.close();
    }
  });

  it("deduplicates repeated dependency edges", async () => {
    const dir = tempRepo();
    dirs.push(dir);
    const dashboard = await startDashboard({ cwd: dir });
    try {
      const response = await putGraph(graphUrl(dashboard.url, dir), {
        expectedRevision: 0,
        nodes: [node("a"), node("b", { dependsOn: ["a", "a"] })],
      });
      expect(response.status).toBe(200);
      const payload = responseSchema.parse(await response.json());
      expect(payload.graph.nodes[1]?.dependsOn).toStrictEqual(["a"]);
    } finally {
      await dashboard.close();
    }
  });

  it("rejects a write from another origin", async () => {
    const dir = tempRepo();
    dirs.push(dir);
    const dashboard = await startDashboard({ cwd: dir });
    try {
      const response = await fetch(graphUrl(dashboard.url, dir), {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          origin: "http://evil.example",
        },
        body: JSON.stringify({ expectedRevision: 0, nodes: [node("a")] }),
      });
      expect(response.status).toBe(403);
      expect(errorSchema.parse(await response.json()).error).toMatch(
        /must be updated from the dashboard/u,
      );
    } finally {
      await dashboard.close();
    }
  });

  it("refuses a write while another process holds the lock", async () => {
    const dir = tempRepo();
    dirs.push(dir);
    mkdirSync(join(dir, ".sandcastle"));
    writeFileSync(join(dir, ".sandcastle", "work-graph.lock"), "");
    const dashboard = await startDashboard({ cwd: dir });
    try {
      const response = await putGraph(graphUrl(dashboard.url, dir), {
        expectedRevision: 0,
        nodes: [node("a")],
      });
      expect(response.status).toBe(423);
      expect(errorSchema.parse(await response.json()).error).toMatch(
        /Another Kiln process/u,
      );
    } finally {
      await dashboard.close();
    }
  });

  it("surfaces an unreadable saved graph instead of crashing", async () => {
    const dir = tempRepo();
    dirs.push(dir);
    mkdirSync(join(dir, ".sandcastle"));
    writeFileSync(
      join(dir, ".sandcastle", "work-graph.json"),
      JSON.stringify({
        version: 1,
        revision: 3,
        nodes: [
          { ...node("a"), dependsOn: ["b"] },
          { ...node("b"), dependsOn: ["a"] },
        ],
      }),
    );
    const dashboard = await startDashboard({ cwd: dir });
    try {
      const { status, payload } = await readGraph(graphUrl(dashboard.url, dir));
      expect(status).toBe(200);
      expect(payload.graph).toStrictEqual({
        version: 1,
        revision: 0,
        nodes: [],
      });
      expect(payload.error).toMatch(/cycle/u);
    } finally {
      await dashboard.close();
    }
  });
});
