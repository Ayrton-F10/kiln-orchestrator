import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { startDashboard } from "@f10-io/kiln-orchestrator";
import type {
  DashboardRun,
  SandcastleDashboard,
} from "@f10-io/kiln-orchestrator";
import { createWorkspaceStore } from "@f10-io/kiln-orchestrator/kiln/server/store";

const dashboards: SandcastleDashboard[] = [];
const dirs: string[] = [];

afterEach(async () => {
  const closing = dashboards
    .splice(0)
    .map(async (dashboard) => dashboard.close());
  await Promise.allSettled(closing);
  vi.unstubAllEnvs();
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const present = <T>(value: T | undefined): T => {
  if (value === undefined) {
    throw new Error("expected a value");
  }
  return value;
};

interface World {
  readonly root: string;
  readonly dataHome: string;
}

/** A fresh git workspace, with its own XDG data home for the store. */
const world = (): World => {
  const base = mkdtempSync(join(tmpdir(), "kiln-state-"));
  dirs.push(base);
  const root = join(base, "repo");
  mkdirSync(join(root, ".sandcastle"), { recursive: true });
  execFileSync("git", ["init", "-b", "main"], { cwd: root, stdio: "ignore" });
  execFileSync("git", ["commit", "--allow-empty", "-m", "init"], {
    cwd: root,
    stdio: "ignore",
  });
  const dataHome = join(base, "data");
  vi.stubEnv("XDG_DATA_HOME", dataHome);
  return { root, dataHome };
};

/** The workspace id the embedded dashboard derives from the cwd. */
const workspaceId = (root: string): string =>
  Buffer.from(root, "utf8").toString("base64url");

const storeDirectory = (input: World): string =>
  join(input.dataHome, "kiln", "server", "workspaces", workspaceId(input.root));
const storeFile = (input: World): string =>
  join(storeDirectory(input), "store.db");
const legacyFile = (root: string): string =>
  join(root, ".sandcastle", "dashboard-state.json");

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

const readState = async (
  dashboard: SandcastleDashboard,
): Promise<Record<string, unknown>> => {
  const response = await fetch(new URL("/api/state", dashboard.url));
  const raw: unknown = await response.json();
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

const runStatus = (state: Record<string, unknown>, runId: string): unknown => {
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

const corruptStoreFile = (input: World): string | undefined =>
  readdirSync(storeDirectory(input)).find((name) =>
    name.startsWith("store.corrupt-"),
  );

test("persists a run in SQLite without writing the legacy state file", async () => {
  const input = world();
  const dashboard = await start(input.root);
  dashboard.runs.set(
    "run-a",
    run("run-a", "completed", new Date("2026-12-01T01:00:00.000Z")),
  );
  save(dashboard);

  const state = await readState(dashboard);
  expect(runIds(state)).toContain("run-a");
  expect(existsSync(storeFile(input))).toBe(true);
  expect(existsSync(legacyFile(input.root))).toBe(false);
});

test("merges two live dashboards instead of clobbering one", async () => {
  const input = world();
  const first = await start(input.root);
  const second = await start(input.root);

  first.runs.set("run-a", run("run-a", "completed", undefined));
  save(first);
  second.runs.set("run-b", run("run-b", "completed", undefined));
  save(second);

  const reader = await start(input.root);
  expect(runIds(await readState(reader)).toSorted()).toStrictEqual([
    "run-a",
    "run-b",
  ]);
});

test("keeps the more advanced copy of the same run", async () => {
  const input = world();
  const first = await start(input.root);
  const second = await start(input.root);

  first.runs.set("shared", run("shared", "running", undefined));
  save(first);
  second.runs.set(
    "shared",
    run("shared", "completed", new Date("2026-12-02T00:00:00.000Z")),
  );
  save(second);

  const reader = await start(input.root);
  expect(runStatus(await readState(reader), "shared")).toBe("completed");
});

test("unions plans declared by different dashboards", async () => {
  const input = world();
  const first = await start(input.root);
  const second = await start(input.root);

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

  const reader = await start(input.root);
  expect(planIds(await readState(reader)).toSorted()).toStrictEqual([
    "one",
    "two",
  ]);
});

test("restores runs and plans after a restart from SQLite", async () => {
  const input = world();
  const first = await start(input.root);
  first.runs.set("run-a", run("run-a", "completed", undefined));
  first.declarePlan({
    orchestrationId: "orch",
    name: "Orchestration",
    createdAt: "2026-12-01T00:00:00.000Z",
    globalPhases: [],
    taskPhases: [],
    tasks: [],
  });
  await first.close();

  const restarted = await start(input.root);
  const state = await readState(restarted);
  expect(runIds(state)).toContain("run-a");
  expect(planIds(state)).toContain("orch");
});

test("recovers a persisted standalone running run after restart", async () => {
  const input = world();
  const first = await start(input.root);
  first.createStandaloneBridge("standalone-run", "Standalone run");
  const firstRun = present(first.runs.get("standalone-run"));
  const lastActivity = new Date(firstRun.startedAt.getTime() + 60_000);
  first.publish({
    type: "iteration_completed",
    runId: "standalone-run",
    iteration: 1,
    timestamp: lastActivity,
  });
  await first.close();

  const restarted = await start(input.root);
  expect(runStatus(await readState(restarted), "standalone-run")).toBe(
    "aborted",
  );
  expect(restarted.runs.get("standalone-run")).toMatchObject({
    status: "aborted",
    error: "Kiln stopped before recording a final result.",
    finishedAt: lastActivity,
  });

  const abort = await fetch(
    new URL("/api/runs/standalone-run/abort", restarted.url),
    { method: "POST" },
  );
  expect(abort.status).toBe(409);
  await expect(abort.json()).resolves.toStrictEqual({
    error: "This run is no longer active.",
  });
  expect(runStatus(await readState(restarted), "standalone-run")).toBe(
    "aborted",
  );
});

test("aborting a live standalone run updates its row", async () => {
  const input = world();
  const dashboard = await start(input.root);
  dashboard.createStandaloneBridge("standalone-run", "Standalone run");
  const response = await fetch(
    new URL("/api/runs/standalone-run/abort", dashboard.url),
    { method: "POST" },
  );
  expect(response.status).toBe(200);
  await expect(response.json()).resolves.toStrictEqual({ ok: true });

  const entry = dashboard.runs.get("standalone-run");
  expect(entry).toMatchObject({
    status: "aborted",
    error: "Aborted from dashboard",
  });
  expect(entry?.finishedAt).toBeInstanceOf(Date);
  expect(entry?.abortController.signal.aborted).toBe(true);
  expect(runStatus(await readState(dashboard), "standalone-run")).toBe(
    "aborted",
  );
});

test("quarantines a corrupt store and reports it in the dashboard", async () => {
  const input = world();

  // Seed a real store through the same path the embedded dashboard uses, then
  // replace the database with bytes SQLite cannot read.
  const seeded = await createWorkspaceStore({
    workspaceId: workspaceId(input.root),
    writer: "seed",
    dataHome: input.dataHome,
  });
  await seeded.append({
    kind: "run",
    run: {
      runId: "run-a",
      label: "Run A",
      startedAt: "2026-12-01T00:00:00.000Z",
    },
  });
  await seeded.close();
  for (const sidecar of [
    `${storeFile(input)}-wal`,
    `${storeFile(input)}-shm`,
  ]) {
    rmSync(sidecar, { force: true });
  }
  const garbage = "this is not a sqlite database";
  writeFileSync(storeFile(input), garbage, "utf8");

  const dashboard = await start(input.root);
  const state = await readState(dashboard);
  expect(stateError(state)).toContain("preserved");
  expect(runIds(state)).not.toContain("run-a");

  const corrupt = corruptStoreFile(input);
  expect(corrupt).toBeDefined();
  expect(
    readFileSync(join(storeDirectory(input), String(corrupt)), "utf8"),
  ).toBe(garbage);
});

test("imports the legacy state once and does not overwrite it", async () => {
  const input = world();
  const legacy = JSON.stringify({
    version: 1,
    generation: 3,
    writer: "legacy",
    runs: [
      {
        runId: "legacy-run",
        label: "Legacy",
        startedAt: "2026-12-01T00:00:00.000Z",
        status: "completed",
        iteration: 0,
      },
    ],
    plans: [],
    orchestrationHistory: [],
    launches: [],
    history: [],
    graph: [],
    activeOrchestrations: [],
  });
  writeFileSync(legacyFile(input.root), legacy, "utf8");

  const first = await start(input.root);
  expect(runIds(await readState(first))).toContain("legacy-run");
  await first.close();

  const restarted = await start(input.root);
  expect(runIds(await readState(restarted))).toContain("legacy-run");
  expect(readFileSync(legacyFile(input.root), "utf8")).toBe(legacy);
});

test("a corrupt legacy file does not replace a good store", async () => {
  const input = world();
  const seeded = await createWorkspaceStore({
    workspaceId: workspaceId(input.root),
    writer: "seed",
    dataHome: input.dataHome,
  });
  await seeded.append({
    kind: "run",
    run: {
      runId: "run-a",
      label: "Run A",
      startedAt: "2026-12-01T00:00:00.000Z",
    },
  });
  await seeded.close();

  const malformed = "{ this is not json";
  writeFileSync(legacyFile(input.root), malformed, "utf8");

  const dashboard = await start(input.root);
  expect(runIds(await readState(dashboard))).toContain("run-a");
  expect(readFileSync(legacyFile(input.root), "utf8")).toBe(malformed);
});
