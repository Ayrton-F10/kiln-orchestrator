import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

const graphResponseSchema = z.object({
  graph: graphSchema,
  error: z.string().optional(),
});

const publishSchema = z.object({
  graph: graphSchema,
  results: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      status: z.enum(["published", "already-linked", "skipped", "failed"]),
      issueRef: z.string().optional(),
      error: z.string().optional(),
    }),
  ),
});

type NodeInput = z.infer<typeof nodeSchema>;

const rootNode: NodeInput = {
  id: "issue:owner/repo#7",
  issueRef: "owner/repo#7",
  contentSource: "tracker",
  title: "Parent issue",
  acceptance: [],
  dependsOn: [],
};

const draft = (
  id: string,
  title: string,
  overrides: Partial<NodeInput> = {},
): NodeInput => ({
  id,
  contentSource: "local",
  title,
  body: `Brief for ${title}.`,
  acceptance: [`${title} works.`],
  dependsOn: [],
  branch: `sandcastle/${id.split("/").at(-1) ?? id}`,
  ...overrides,
});

const nestedNodes = (): NodeInput[] => [
  rootNode,
  draft("issue:owner/repo#7/feature", "Feature", {
    parentId: rootNode.id,
    acceptance: [],
  }),
  draft("issue:owner/repo#7/feature/api", "API", {
    parentId: "issue:owner/repo#7/feature",
    body: "Build the API.",
    acceptance: ["The API works."],
  }),
  draft("issue:owner/repo#7/feature/ui", "UI", {
    parentId: "issue:owner/repo#7/feature",
    dependsOn: ["issue:owner/repo#7/feature/api"],
    acceptance: ["The UI works."],
  }),
];

const tempRepo = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "work-graph-publish-"));
  execFileSync("git", ["init", "-b", "main"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["commit", "--allow-empty", "-m", "init"], {
    cwd: dir,
    stdio: "ignore",
  });
  return dir;
};

const fakeGh = (bin: string): void => {
  writeFileSync(
    join(bin, "gh"),
    `#!/bin/sh
case "$*" in
  *Fail*) echo "boom" >&2; exit 1 ;;
esac
if [ "$GH_NO_PARENT" = "1" ]; then
  case "$*" in
    *--parent*) echo "unknown flag: --parent" >&2; exit 1 ;;
  esac
fi
count_file="$GH_COUNT"
n=$(cat "$count_file" 2>/dev/null || echo 100)
n=$((n+1))
echo "$n" > "$count_file"
printf '%s\\n' "$*" >> "$GH_LOG"
body=""
previous=""
for arg in "$@"; do
  if [ "$previous" = "--body-file" ]; then body="$arg"; fi
  previous="$arg"
done
if [ "$body" = "-" ]; then
  cat > "$GH_BODY_DIR/$n.md"
elif [ -n "$body" ]; then
  cp "$body" "$GH_BODY_DIR/$n.md"
fi
echo "https://github.com/owner/repo/issues/$n"
`,
    { mode: 0o755 },
  );
};

const graphUrl = (dashboardUrl: string, cwd: string): URL => {
  const url = new URL("/api/work-graph", dashboardUrl);
  url.searchParams.set("cwd", cwd);
  return url;
};

const publishUrl = (dashboardUrl: string, cwd: string): URL => {
  const url = new URL("/api/work-graph/publish", dashboardUrl);
  url.searchParams.set("cwd", cwd);
  return url;
};

const writeGraph = async (
  url: URL,
  nodes: readonly NodeInput[],
): Promise<void> => {
  const response = await fetch(url, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ expectedRevision: 0, nodes }),
  });
  expect(response.status).toBe(200);
};

const publish = async (
  dashboardUrl: string,
  cwd: string,
  body: unknown,
): Promise<Response> =>
  fetch(publishUrl(dashboardUrl, cwd), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

describe("publishing work graph drafts", () => {
  let dirs: string[] = [];
  let log = "";
  let bodies = "";

  beforeEach(() => {
    dirs = [];
    log = "";
    bodies = "";
  });

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
    vi.unstubAllEnvs();
  });

  const setup = () => {
    const root = tempRepo();
    const bin = mkdtempSync(join(tmpdir(), "work-graph-publish-bin-"));
    const bodyDir = mkdtempSync(join(tmpdir(), "work-graph-publish-body-"));
    dirs.push(root, bin, bodyDir);
    mkdirSync(join(root, ".sandcastle"));
    writeFileSync(
      join(root, ".sandcastle", "config.json"),
      JSON.stringify({ issueTracker: "github-issues" }),
    );
    fakeGh(bin);
    log = join(root, "gh.log");
    bodies = bodyDir;
    vi.stubEnv("PATH", [bin, process.env.PATH].join(delimiter));
    vi.stubEnv("GH_LOG", log);
    vi.stubEnv("GH_COUNT", join(root, "gh.count"));
    vi.stubEnv("GH_BODY_DIR", bodyDir);
    return root;
  };

  it.skipIf(process.platform === "win32")(
    "publishes a tree depth-first and pins every new reference",
    async () => {
      const root = setup();
      const dashboard = await startDashboard({ cwd: root });
      try {
        await writeGraph(graphUrl(dashboard.url, root), nestedNodes());
        const response = await publish(dashboard.url, root, {
          expectedRevision: 1,
          rootId: rootNode.id,
        });
        expect(response.status).toBe(200);
        const payload = publishSchema.parse(await response.json());
        expect(
          payload.results.map((item) => [item.id, item.status]),
        ).toStrictEqual([
          ["issue:owner/repo#7/feature", "published"],
          ["issue:owner/repo#7/feature/api", "published"],
          ["issue:owner/repo#7/feature/ui", "published"],
        ]);
        expect(payload.graph.nodes.map((node) => node.issueRef)).toStrictEqual([
          "owner/repo#7",
          "owner/repo#101",
          "owner/repo#102",
          "owner/repo#103",
        ]);
        const byId = new Map(
          payload.graph.nodes.map((node) => [node.id, node]),
        );
        expect(byId.get("issue:owner/repo#7/feature")).toMatchObject({
          contentSource: "tracker",
          parentId: rootNode.id,
          acceptance: [],
        });
        expect(byId.get("issue:owner/repo#7/feature")).not.toHaveProperty(
          "body",
        );
        expect(byId.get("issue:owner/repo#7/feature/api")).toMatchObject({
          contentSource: "tracker",
          branch: "sandcastle/api",
          acceptance: ["The API works."],
        });
        expect(byId.get("issue:owner/repo#7/feature/api")).not.toHaveProperty(
          "body",
        );

        const calls = readFileSync(log, "utf8").trim().split("\n");
        expect(calls).toHaveLength(3);
        expect(calls[0]).toContain(
          "--parent https://github.com/owner/repo/issues/7",
        );
        expect(calls[1]).toContain(
          "--parent https://github.com/owner/repo/issues/101",
        );
        expect(calls[2]).toContain(
          "--parent https://github.com/owner/repo/issues/101",
        );
        expect(readFileSync(join(bodies, "103.md"), "utf8")).toContain(
          "- [ ] The UI works.",
        );
        expect(readFileSync(join(bodies, "101.md"), "utf8")).toContain(
          "Tracks 2 sub-issues.",
        );
      } finally {
        await dashboard.close();
      }
    },
    30_000,
  );

  it.skipIf(process.platform === "win32")(
    "skips already-linked nodes instead of creating duplicates",
    async () => {
      const root = setup();
      const dashboard = await startDashboard({ cwd: root });
      try {
        await writeGraph(graphUrl(dashboard.url, root), nestedNodes());
        const firstResponse = await publish(dashboard.url, root, {
          expectedRevision: 1,
          rootId: rootNode.id,
        });
        const first = publishSchema.parse(await firstResponse.json());
        const second = await publish(dashboard.url, root, {
          expectedRevision: first.graph.revision,
          rootId: rootNode.id,
        });
        expect(second.status).toBe(200);
        const payload = publishSchema.parse(await second.json());
        expect(
          payload.results.every((item) => item.status === "already-linked"),
        ).toBe(true);
        expect(payload.results).toHaveLength(3);
        expect(readFileSync(log, "utf8").trim().split("\n")).toHaveLength(3);
      } finally {
        await dashboard.close();
      }
    },
    30_000,
  );

  it.skipIf(process.platform === "win32")(
    "fails one subtree and still publishes its siblings",
    async () => {
      const root = setup();
      const dashboard = await startDashboard({ cwd: root });
      try {
        await writeGraph(graphUrl(dashboard.url, root), [
          rootNode,
          draft("issue:owner/repo#7/failing", "Fail this", {
            parentId: rootNode.id,
          }),
          draft("issue:owner/repo#7/failing/child", "Child", {
            parentId: "issue:owner/repo#7/failing",
          }),
          draft("issue:owner/repo#7/sibling", "Sibling", {
            parentId: rootNode.id,
          }),
        ]);
        const response = await publish(dashboard.url, root, {
          expectedRevision: 1,
          rootId: rootNode.id,
        });
        expect(response.status).toBe(200);
        const payload = publishSchema.parse(await response.json());
        expect(
          payload.results.map((item) => [item.id, item.status]),
        ).toStrictEqual([
          ["issue:owner/repo#7/failing", "failed"],
          ["issue:owner/repo#7/failing/child", "skipped"],
          ["issue:owner/repo#7/sibling", "published"],
        ]);
        expect(payload.results[0]?.error).toContain("boom");
        expect(readFileSync(log, "utf8").trim()).toContain("--title Sibling");
        expect(existsSync(join(root, "gh.count"))).toBe(true);
      } finally {
        await dashboard.close();
      }
    },
    30_000,
  );

  it.skipIf(process.platform === "win32")(
    "keeps a published node's content when a plan reprojects it",
    async () => {
      const root = tempRepo();
      const bin = mkdtempSync(join(tmpdir(), "work-graph-replan-bin-"));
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
printf '%s\\n' '${JSON.stringify({ type: "text", part: { type: "text", text: "<promise>COMPLETE</promise>" } })}'
`,
        { mode: 0o755 },
      );
      vi.stubEnv("PATH", [bin, process.env.PATH].join(delimiter));
      const dashboard = await startDashboard({ cwd: root, vcs: "git" });
      try {
        await writeGraph(graphUrl(dashboard.url, root), [
          rootNode,
          {
            id: "issue:owner/repo#7/email-sender",
            parentId: rootNode.id,
            issueRef: "owner/repo#99",
            contentSource: "tracker",
            title: "Old title",
            acceptance: ["Old acceptance"],
            dependsOn: [],
          },
        ]);
        const response = await fetch(
          new URL("/api/orchestrate", dashboard.url),
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              issue: "owner/repo#7",
              task: {
                key: "email-sender",
                title: "New title",
                body: "New body",
                acceptance: ["New acceptance"],
              },
            }),
          },
        );
        expect(response.status).toBe(202);
        const readGraphPayload = async () => {
          const graphResponse = await fetch(graphUrl(dashboard.url, root));
          return graphResponseSchema.parse(await graphResponse.json());
        };
        await expect
          .poll(
            async () => {
              const payload = await readGraphPayload();
              return payload.graph.revision;
            },
            { timeout: 15_000 },
          )
          .toBeGreaterThanOrEqual(2);
        const { graph } = await readGraphPayload();
        const node = graph.nodes.find(
          (candidate) => candidate.id === "issue:owner/repo#7/email-sender",
        );
        expect(node).toMatchObject({
          issueRef: "owner/repo#99",
          contentSource: "tracker",
          title: "Old title",
          acceptance: ["Old acceptance"],
          branch: "sandcastle/task-email-sender",
        });
        expect(node).not.toHaveProperty("body");
      } finally {
        await dashboard.close();
      }
    },
    30_000,
  );

  it.skipIf(process.platform === "win32")(
    "falls back to a Parent line when gh rejects --parent",
    async () => {
      const root = setup();
      vi.stubEnv("GH_NO_PARENT", "1");
      const dashboard = await startDashboard({ cwd: root });
      try {
        await writeGraph(graphUrl(dashboard.url, root), [
          rootNode,
          draft("issue:owner/repo#7/api", "API", {
            parentId: rootNode.id,
          }),
        ]);
        const response = await publish(dashboard.url, root, {
          expectedRevision: 1,
          rootId: rootNode.id,
        });
        expect(response.status).toBe(200);
        const payload = publishSchema.parse(await response.json());
        expect(payload.results[0]?.status).toBe("published");
        expect(readFileSync(join(bodies, "101.md"), "utf8")).toContain(
          "Parent: https://github.com/owner/repo/issues/7",
        );
      } finally {
        await dashboard.close();
      }
    },
    30_000,
  );

  it.skipIf(process.platform === "win32")(
    "rejects a stale revision and a foreign origin",
    async () => {
      const root = setup();
      const dashboard = await startDashboard({ cwd: root });
      try {
        await writeGraph(graphUrl(dashboard.url, root), nestedNodes());
        const stale = await publish(dashboard.url, root, {
          expectedRevision: 0,
          rootId: rootNode.id,
        });
        expect(stale.status).toBe(409);
        const foreign = await fetch(publishUrl(dashboard.url, root), {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://evil.example",
          },
          body: JSON.stringify({
            expectedRevision: 1,
            rootId: rootNode.id,
          }),
        });
        expect(foreign.status).toBe(403);
      } finally {
        await dashboard.close();
      }
    },
    30_000,
  );
});
