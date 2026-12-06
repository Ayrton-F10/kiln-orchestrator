import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { startDashboard } from "@ai-hero/sandcastle";
import type {
  DashboardRun,
  SandcastleDashboard,
} from "@ai-hero/sandcastle";

const dashboards: SandcastleDashboard[] = [];
const dirs: string[] = [];

afterEach(async () => {
  const closing = dashboards
    .splice(0)
    .map(async (dashboard) => dashboard.close());
  await Promise.allSettled(closing);
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const gitRepo = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "kiln-state-"));
  execFileSync("git", ["init", "-b", "main"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["commit", "--allow-empty", "-m", "init"], {
    cwd: dir,
    stdio: "ignore",
  });
  mkdirSync(join(dir, ".sandcastle"), { recursive: true });
  dirs.push(dir);
  return dir;
};

const stateFile = (root: string): string =>
  join(root, ".sandcastle", "dashboard-state.json");
const lockFile = (root: string): string =>
  join(root, ".sandcastle", "dashboard-state.lock");

const start = async (root: string): Promise<SandcastleDashboard> => {
  const dashboard = await startDashboard({ cwd: root, vcs: "git" });
  dashboards.push(dashboard);
  return dashboard;
};

const run = (
  runId: string,
  status: DashboardRun["status"],
  finishedAt: Date | undefined,
): DashboardRun => ({
  runId,
  label: runId,
  status,
  iteration: 0,
  startedAt: new Date("2026-12-01T00:00:00.000Z"),
  ...(finishedAt === undefined ? {} : { finishedAt }),
  abortController: new AbortController(),
  latestChanges: [],
  events: [],
  meta: {
    orchestrationId: "orch",
    orchestrationName: "Orchestration",
    phase: "implementer",
  },
});

const save = (dashboard: SandcastleDashboard): void => {
  dashboard.publish({
    type: "plan_declared",
    runId: "orch",
    timestamp: new Date("2026-12-01T00:00:00.000Z"),
  });
};

const readState = (root: string): Record<string, unknown> => {
  const raw: unknown = JSON.parse(readFileSync(stateFile(root), "utf8"));
  if (!isRecord(raw)) {
    throw new Error("state is not an object");
  }
  return raw;
};

const runIds = (state: Record<string, unknown>): string[] => {
  if (!Array.isArray(state["runs"])) {
    return [];
  }
  return state["runs"].flatMap((entry) =>
    isRecord(entry) && typeof entry["runId"] === "string"
      ? [entry["runId"]]
      : [],
  );
};

const runStatus = (
  state: Record<string, unknown>,
  runId: string,
): unknown => {
  if (!Array.isArray(state["runs"])) {
    return undefined;
  }
  const runs: unknown[] = state["runs"];
  const entry = runs.find(
    (candidate) => isRecord(candidate) && candidate["runId"] === runId,
  );
  return isRecord(entry) ? entry["status"] : undefined;
};

const planIds = (state: Record<string, unknown>): string[] => {
  if (!Array.isArray(state["plans"])) {
    return [];
  }
  return state["plans"].flatMap((entry) =>
    isRecord(entry) && typeof entry["orchestrationId"] === "string"
      ? [entry["orchestrationId"]]
      : [],
  );
};

const stateError = (payload: unknown): string => {
  if (!isRecord(payload)) {
    return "";
  }
  const value = payload["stateError"];
  return typeof value === "string" ? value : "";
};

const corruptFile = (root: string): string | undefined =>
  readdirSync(join(root, ".sandcastle")).find((name) =>
    name.startsWith("dashboard-state.corrupt-"),
  );

test("writes a version, generation, writer and the run", async () => {
  const root = gitRepo();
  const dashboard = await start(root);
  dashboard.runs.set(
    "run-a",
    run("run-a", "completed", new Date("2026-12-01T01:00:00.000Z")),
  );
  save(dashboard);

  const state = readState(root);
  expect(state["version"]).toBe(1);
  expect(state["generation"]).toBeTypeOf("number");
  expect(state["writer"]).toBeTypeOf("string");
  expect(runIds(state)).toContain("run-a");
});

test("merges two live dashboards instead of clobbering one", async () => {
  const root = gitRepo();
  const first = await start(root);
  const second = await start(root);

  first.runs.set("run-a", run("run-a", "completed", undefined));
  save(first);
  second.runs.set("run-b", run("run-b", "completed", undefined));
  save(second);

  expect(runIds(readState(root)).toSorted()).toStrictEqual([
    "run-a",
    "run-b",
  ]);
});

test("keeps the more advanced copy of the same run", async () => {
  const root = gitRepo();
  const first = await start(root);
  const second = await start(root);

  first.runs.set("shared", run("shared", "running", undefined));
  save(first);
  second.runs.set(
    "shared",
    run("shared", "completed", new Date("2026-12-02T00:00:00.000Z")),
  );
  save(second);

  expect(runStatus(readState(root), "shared")).toBe("completed");
});

test("unions plans declared by different dashboards", async () => {
  const root = gitRepo();
  const first = await start(root);
  const second = await start(root);

  first.declarePlan({
    orchestrationId: "one",
    name: "First",
    createdAt: "2026-12-01T00:00:00.000Z",
    globalPhases: [],
    taskPhases: [],
    tasks: [],
  });
  second.declarePlan({
    orchestrationId: "two",
    name: "Second",
    createdAt: "2026-12-02T00:00:00.000Z",
    globalPhases: [],
    taskPhases: [],
    tasks: [],
  });

  expect(planIds(readState(root)).toSorted()).toStrictEqual(["one", "two"]);
});

test("quarantines malformed JSON and reports it", async () => {
  const root = gitRepo();
  writeFileSync(stateFile(root), "{");
  const dashboard = await start(root);
  save(dashboard);

  const response = await fetch(new URL("/api/state", dashboard.url));
  const payload: unknown = await response.json();
  expect(stateError(payload)).toContain("could not be read");
  expect(corruptFile(root)).toBeDefined();
  expect(() => readFileSync(stateFile(root), "utf8")).not.toThrow();
});

test("quarantines a malformed run entry", async () => {
  const root = gitRepo();
  writeFileSync(
    stateFile(root),
    JSON.stringify({ runs: [{ label: "No id" }] }),
  );
  const dashboard = await start(root);

  const response = await fetch(new URL("/api/state", dashboard.url));
  const payload: unknown = await response.json();
  expect(stateError(payload)).toContain("runs contains an entry");
  expect(corruptFile(root)).toBeDefined();
});

test("refuses to save while a live writer holds the lock", async () => {
  const root = gitRepo();
  writeFileSync(lockFile(root), "live");
  const dashboard = await start(root);
  save(dashboard);

  const response = await fetch(new URL("/api/state", dashboard.url));
  const payload: unknown = await response.json();
  expect(stateError(payload)).toContain("Another Kiln process");
});

test("takes over a stale lock", async () => {
  const root = gitRepo();
  const lock = lockFile(root);
  writeFileSync(lock, "stale");
  const old = new Date("2020-01-01T00:00:00.000Z");
  utimesSync(lock, old, old);
  const dashboard = await start(root);
  dashboard.runs.set("run-a", run("run-a", "completed", undefined));
  save(dashboard);

  expect(runIds(readState(root))).toContain("run-a");
});
