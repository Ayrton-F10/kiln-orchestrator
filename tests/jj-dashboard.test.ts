import { execFile } from "node:child_process";
import { once } from "node:events";
import { existsSync, promises as fsPromises } from "node:fs";
import { IncomingMessage, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import {
  afterEach,
  assert,
  beforeEach,
  describe,
  expect,
  it,
  test,
} from "vitest";
import { z } from "zod";
import {
  createBindMountSandboxProvider,
  startDashboard,
} from "@ai-hero/sandcastle";
import type { AgentProvider, JjCommandRunnerOption } from "@ai-hero/sandcastle";

const execFileVoid = (
  task: { file: string; args: string[]; options?: { cwd?: string } },
  callback: (
    error: Error | null,
    value: { stdout: string; stderr: string },
  ) => void,
): void => {
  execFile(
    task.file,
    task.args,
    { ...task.options, encoding: "utf8" },
    (error, stdout, stderr) => {
      callback(error, { stdout, stderr });
    },
  );
};
const execPromisified = promisify(execFileVoid);
const execAsync = async (
  file: string,
  args: string[],
  options?: { cwd?: string },
) => execPromisified({ file, args, options });

const readHttpResponse = async (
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
const httpRequest = async (
  url: URL,
  method = "GET",
): Promise<{ status: number | undefined; body: string }> => {
  const outgoing = request(url, { method });
  outgoing.end();
  const incoming = await readHttpResponse(outgoing);
  let body = "";
  for await (const chunk of incoming) {
    body += String(chunk);
  }
  return { status: incoming.statusCode, body };
};

const openEvents = async (url: URL): Promise<IncomingMessage> => {
  const outgoing = request(url);
  outgoing.end();
  return readHttpResponse(outgoing);
};

const stateSchema = z.object({
  runs: z.array(z.object({ runId: z.string(), events: z.array(z.unknown()) })),
  history: z.array(z.object({ runId: z.string(), type: z.string() })),
  graph: z.array(z.object({ changeId: z.string() })),
});
const lastMounts = (): string[] => mountSnapshots.at(-1) ?? [];
const isGitMetadataPath = (path: string): boolean =>
  path.endsWith("/.git") || path.endsWith("/.jj/repo");
const hasUpdateForRun = (
  history: { runId: string; type: string }[],
  runId: string,
): boolean =>
  history.some((event) => event.type === "jj_updated" && event.runId === runId);
const hasJj = (process.env.PATH ?? "")
  .split(":")
  .some((dir) => existsSync(join(dir, "jj")));
const dirs: string[] = [];
const mountSnapshots: string[][] = [];
beforeEach(() => {
  mountSnapshots.length = 0;
});
afterEach(async () => {
  await Promise.all(
    dirs
      .splice(0)
      .map(async (path) =>
        fsPromises.rm(path, { recursive: true, force: true }),
      ),
  );
});

const sandbox = createBindMountSandboxProvider({
  name: "test-jj-bind",
  create: async ({ worktreePath, mounts }) => {
    mountSnapshots.push(mounts.map((mount) => mount.hostPath));
    return {
      worktreePath,
      exec: async (command, options) => {
        const result = await execAsync("sh", ["-c", command], {
          cwd: options?.cwd ?? worktreePath,
        });
        for (const line of result.stdout.trimEnd().split("\n")) {
          if (line.length > 0) {
            options?.onLine?.(line);
          }
        }
        return { stdout: result.stdout, stderr: result.stderr, exitCode: 0 };
      },
      copyFileIn: async () => undefined,
      copyFileOut: async () => undefined,
      close: async () => undefined,
    };
  },
});

const agent = (file: string): AgentProvider => ({
  name: file,
  env: {},
  captureSessions: false,
  buildPrintCommand: () => ({
    command: `printf '${file}' > ${file}.txt; printf '<promise>COMPLETE</promise>\\n'`,
  }),
  parseStreamLine: (line) => [{ type: "text", text: line }],
});

const mockJjRunner = (
  cwd: string,
  calls: string[][],
): JjCommandRunnerOption => {
  let stale = true;
  return {
    run: async (args) => {
      calls.push([...args]);
      if (args.includes("root")) {
        return cwd;
      }
      if (args.includes("add")) {
        await fsPromises.mkdir(args[2] ?? "", { recursive: true });
        return "";
      }
      if (args.includes("status") && stale) {
        stale = false;
        throw new Error("The working copy is stale");
      }
      if (args.includes("log")) {
        const template = args.at(-1) ?? "";
        if (template === "commit_id") {
          return "0123456789";
        }
        if (template.includes("change_id ++")) {
          return "abcdefgh\n0123456789";
        }
        return '"abcdefgh"\t"0123456789"\t"description"\tfalse\ttrue\t[]\t[]\n';
      }
      return "";
    },
  };
};

test("uses injected jj commands, recovers stale copies, and preserves conflicts", async () => {
  const cwd = await fsPromises.mkdtemp(join(tmpdir(), "sandcastle-jj-di-"));
  dirs.push(cwd);
  const calls: string[][] = [];
  const dashboard = await startDashboard({
    cwd,
    jjCommandRunner: mockJjRunner(cwd, calls),
  });
  try {
    const result = await dashboard.trackRun({
      agent: agent("conflict"),
      sandbox,
      cwd,
      vcs: "jj",
      prompt: "Write a file",
      branchStrategy: { type: "merge-to-head" },
    });
    expect(result.hasConflicts).toBe(true);
    expect(calls.some((args) => args.includes("root"))).toBe(true);
    expect(calls.some((args) => args.includes("--no-colocate"))).toBe(true);
    expect(calls.some((args) => args.includes("update-stale"))).toBe(true);
    expect(calls.some((args) => args.includes("rebase"))).toBe(true);
    expect(calls.some((args) => args.includes("new"))).toBe(true);
    expect(calls.some((args) => args.includes("forget"))).toBe(true);
    expect(calls.filter((args) => args.includes("bookmark"))).toHaveLength(1);
    expect(calls.find((args) => args.includes("bookmark"))?.at(2)).toMatch(
      /^sandcastle\/conflict\//u,
    );
  } finally {
    await dashboard.close();
  }
});

describe.skipIf(!hasJj)("jj dashboard integration", () => {
  it("supports explicit jj head mode in a colocated repo", async () => {
    const cwd = await fsPromises.mkdtemp(
      join(tmpdir(), "sandcastle-jj-colocated-"),
    );
    dirs.push(cwd);
    await execAsync("jj", ["git", "init", "--colocate", cwd]);
    const dashboard = await startDashboard({ cwd });
    try {
      const result = await dashboard.trackRun({
        agent: agent("head"),
        sandbox,
        cwd,
        vcs: "jj",
        prompt: "Write a file",
        branchStrategy: { type: "head" },
      });
      expect(result.changes?.at(-1)?.empty).toBe(false);
      expect(result.workspaceName).toBeUndefined();
      const mounts = lastMounts();
      expect(mounts.some((path) => path.endsWith("/.git"))).toBe(false);
    } finally {
      await dashboard.close();
    }
  }, 30_000);

  it("aborts one registered run without touching another", async () => {
    const cwd = await fsPromises.mkdtemp(
      join(tmpdir(), "sandcastle-jj-abort-"),
    );
    dirs.push(cwd);
    const dashboard = await startDashboard({ cwd });
    try {
      dashboard.createLoggingBridge("one", "One");
      dashboard.createLoggingBridge("two", "Two");
      const response = await httpRequest(
        new URL("/api/runs/one/abort", dashboard.url),
        "POST",
      );
      expect(response.status).toBe(200);
      expect(dashboard.runs.get("one")?.abortController.signal.aborted).toBe(
        true,
      );
      expect(dashboard.runs.get("two")?.abortController.signal.aborted).toBe(
        false,
      );
    } finally {
      await dashboard.close();
    }
  });

  it("multiplexes two parallel runs and preserves both changes", async () => {
    const cwd = await fsPromises.mkdtemp(
      join(tmpdir(), "sandcastle-jj-dashboard-"),
    );
    dirs.push(cwd);
    await execAsync("jj", ["git", "init", "--no-colocate", cwd]);
    const dashboard = await startDashboard({ cwd });
    const events = await openEvents(new URL("/api/events", dashboard.url));
    try {
      const [one, two] = await Promise.all(
        ["one", "two"].map(async (label) =>
          dashboard.trackRun(
            {
              agent: agent(label),
              sandbox,
              cwd,
              name: label,
              prompt: "Write a file",
              branchStrategy: { type: "merge-to-head" },
              vcs: "jj",
            },
            label,
          ),
        ),
      );
      assert(one);
      assert(two);
      expect(one.changes?.length).toBeGreaterThan(0);
      expect(two.changes?.length).toBeGreaterThan(0);
      expect(
        [...dashboard.runs.values()].map((run) => run.status),
      ).toStrictEqual(["completed", "completed"]);
      const stateResponse = await httpRequest(
        new URL("/api/state", dashboard.url),
      );
      const state = stateSchema.parse(JSON.parse(stateResponse.body));
      assert(state.runs[0]);
      assert(state.runs[1]);
      expect(state.runs).toHaveLength(2);
      expect(state.graph.length).toBeGreaterThanOrEqual(3);
      expect(state.runs[0].events.length).toBeGreaterThan(0);
      expect(state.runs[1].events.length).toBeGreaterThan(0);
      expect(
        new Set(
          state.history
            .filter((event) => event.type === "agent")
            .map((event) => event.runId),
        ).size,
      ).toBe(2);
      expect(hasUpdateForRun(state.history, state.runs[0].runId)).toBe(true);
      expect(mountSnapshots).toHaveLength(2);
      expect(
        mountSnapshots.flat().some((path) => isGitMetadataPath(path)),
      ).toBe(false);
      const firstDiff = await httpRequest(
        new URL(`/api/runs/${state.runs[0].runId}/diff`, dashboard.url),
      );
      expect(firstDiff.body).toContain(".txt");
      const eventIterator = events[Symbol.asyncIterator]();
      const eventRead = await eventIterator.next();
      const eventChunk = String(eventRead.value);
      expect(eventChunk).toContain("run_started");
      const ui = await httpRequest(new URL(dashboard.url));
      expect(ui.body).toContain("Agent stream");
      const { stdout } = await execAsync(
        "jj",
        [
          "log",
          "-r",
          "ancestors(@, 5)",
          "--no-graph",
          "-T",
          String.raw`commit_id ++ "\n"`,
        ],
        { cwd },
      );
      expect(stdout.trim().split("\n").length).toBeGreaterThanOrEqual(3);
    } finally {
      events.destroy();
      await dashboard.close();
    }
  }, 30_000);

  it("keeps a named bookmark after the workspace is removed", async () => {
    const cwd = await fsPromises.mkdtemp(
      join(tmpdir(), "sandcastle-jj-branch-"),
    );
    dirs.push(cwd);
    await execAsync("jj", ["git", "init", "--no-colocate", cwd]);
    const dashboard = await startDashboard({ cwd });
    try {
      const result = await dashboard.trackRun({
        agent: agent("feature"),
        sandbox,
        cwd,
        vcs: "jj",
        name: "feature",
        prompt: "Write a file",
        branchStrategy: { type: "branch", branch: "agent/feature" },
      });
      expect(result.bookmark).toBe("agent/feature");
      expect(result.changes?.at(-1)?.bookmark).toContain("agent/feature");
      const { stdout } = await execAsync("jj", ["bookmark", "list"], { cwd });
      expect(stdout).toContain("agent/feature");
      expect(result.workspaceName).toBeDefined();
    } finally {
      await dashboard.close();
    }
  }, 30_000);

  it.each(["squash", "merge"] as const)(
    "integrates with %s mode",
    async (mode) => {
      const cwd = await fsPromises.mkdtemp(
        join(tmpdir(), `sandcastle-jj-${mode}-`),
      );
      dirs.push(cwd);
      await execAsync("jj", ["git", "init", "--no-colocate", cwd]);
      const dashboard = await startDashboard({ cwd });
      try {
        const result = await dashboard.trackRun({
          agent: agent(mode),
          sandbox,
          cwd,
          vcs: "jj",
          jjStrategy: mode,
          prompt: "Write a file",
          branchStrategy: { type: "merge-to-head" },
        });
        expect(result.changes?.some((change) => !change.empty)).toBe(true);
        const { stdout } = await execAsync(
          "jj",
          ["file", "show", "-r", "@", `${mode}.txt`],
          { cwd },
        );
        expect(stdout).toBe(mode);
      } finally {
        await dashboard.close();
      }
    },
    30_000,
  );
});
