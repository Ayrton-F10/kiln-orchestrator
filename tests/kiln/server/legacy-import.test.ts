import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import {
  createWorkspaceStore,
  importLegacyDashboardState,
  LEGACY_IMPORT_MARKER,
} from "@f10-io/kiln-orchestrator/kiln/server/store";
import type {
  StoreEvent,
  WorkspaceStore,
} from "@f10-io/kiln-orchestrator/kiln/server/store";

const roots: string[] = [];
const stores: WorkspaceStore[] = [];

/** Swap a store's `append` at runtime, to simulate a mid-import write failure. */
afterEach(async () => {
  await Promise.allSettled(
    stores.splice(0).map(async (store) => store.close()),
  );
  await Promise.all(
    roots
      .splice(0)
      .map(async (root) => rm(root, { recursive: true, force: true })),
  );
});

/** A fresh workspace cwd with a `.sandcastle` directory, and a data home. */
const makeWorkspace = async (): Promise<{
  cwd: string;
  dataHome: string;
}> => {
  const root = await mkdtemp(join(tmpdir(), "kiln-legacy-"));
  roots.push(root);
  const cwd = join(root, "repo");
  await mkdir(join(cwd, ".sandcastle"), { recursive: true });
  return { cwd, dataHome: join(root, "data") };
};

const legacyPath = (cwd: string): string =>
  join(cwd, ".sandcastle", "dashboard-state.json");

const open = async (
  dataHome: string,
  writer = "writer",
): Promise<WorkspaceStore> => {
  const store = await createWorkspaceStore({
    workspaceId: "ws",
    writer,
    dataHome,
  });
  stores.push(store);
  return store;
};

const legacyRun = {
  runId: "run-a",
  label: "Run A",
  startedAt: "2026-12-01T00:00:00.000Z",
  status: "completed",
  iteration: 0,
};

const legacyPlan = {
  orchestrationId: "orch",
  name: "Orch",
  createdAt: "2026-12-01T00:00:00.000Z",
  globalPhases: [],
  taskPhases: [],
  tasks: [],
};

const legacyHistory = {
  orchestrationId: "orch",
  tags: ["urgent"],
  archived: false,
};

const legacyLaunch = ["orch", { taskFile: "tasks.md", flags: {} }] as const;

const legacyGraphChange = {
  changeId: "change-1",
  commitId: "commit-1",
  description: "change",
  conflict: false,
  empty: false,
  diffStat: "",
};

const legacyHistoryEvent = {
  type: "plan_declared",
  runId: "orch",
  timestamp: "2026-12-01T00:00:00.000Z",
};

const legacyState = (
  overrides: Record<string, unknown> = {},
): Record<string, unknown> => ({
  version: 1,
  generation: 3,
  writer: "legacy",
  runs: [legacyRun],
  plans: [legacyPlan],
  orchestrationHistory: [legacyHistory],
  launches: [legacyLaunch],
  history: [],
  graph: [],
  activeOrchestrations: [],
  ...overrides,
});

/** The store kinds a legacy import carries, one entry each. */
type LegacyKind = "run" | "plan" | "orchestration_history" | "launch";

/**
 * The store event that represents `kind`'s single legacy entry, already in the
 * store under the same identity but carrying different non-identity fields.
 * Matching it needs the stable id, not a whole-record comparison.
 */
const seededEventFor = (kind: LegacyKind): StoreEvent => {
  switch (kind) {
    case "run": {
      return { kind: "run", run: { ...legacyRun, label: "Seeded run" } };
    }
    case "plan": {
      return { kind: "plan", plan: { ...legacyPlan, name: "Seeded plan" } };
    }
    case "orchestration_history": {
      return {
        kind: "orchestration_history",
        entry: { ...legacyHistory, tags: ["seeded"] },
      };
    }
    case "launch": {
      return {
        kind: "launch",
        id: legacyLaunch[0],
        launch: { taskFile: "seeded.md", flags: {} },
      };
    }
  }
};

/** How many entries of `kind` the store's folded state holds. */
const entryCount = (store: WorkspaceStore, kind: LegacyKind): number => {
  switch (kind) {
    case "run": {
      return store.state.runs.length;
    }
    case "plan": {
      return store.state.plans.length;
    }
    case "orchestration_history": {
      return store.state.orchestrationHistory.length;
    }
    case "launch": {
      return store.state.launches.length;
    }
  }
};

const writeLegacy = async (cwd: string, state: unknown): Promise<string> => {
  const text = JSON.stringify(state);
  await writeFile(legacyPath(cwd), text, "utf8");
  return text;
};

const backupNames = async (cwd: string): Promise<string[]> => {
  const names = await readdir(join(cwd, ".sandcastle"));
  return names.filter((name) => name.startsWith("dashboard-state.backup-"));
};

test("imports runs, plans, orchestration history and launches into the store", async () => {
  const { cwd, dataHome } = await makeWorkspace();
  await writeLegacy(cwd, legacyState());

  const store = await open(dataHome);
  const result = await importLegacyDashboardState(store, cwd);

  expect(result.status).toBe("imported");
  expect(store.state.runs.map((run) => run["runId"])).toStrictEqual(["run-a"]);
  expect(store.state.plans.map((plan) => plan.orchestrationId)).toStrictEqual([
    "orch",
  ]);
  expect(store.state.orchestrationHistory).toStrictEqual([
    { orchestrationId: "orch", tags: ["urgent"], archived: false },
  ]);
  expect(store.state.launches).toStrictEqual([
    ["orch", { taskFile: "tasks.md", flags: {} }],
  ]);

  // The import is durable: a fresh store replays the same state.
  const reopened = await open(dataHome, "other");
  expect(reopened.state.runs.map((run) => run["runId"])).toStrictEqual([
    "run-a",
  ]);
  expect(reopened.state.orchestrationHistory).toStrictEqual([
    { orchestrationId: "orch", tags: ["urgent"], archived: false },
  ]);
});

test("imports the dashboard event log and work graph into the store", async () => {
  const { cwd, dataHome } = await makeWorkspace();
  await writeLegacy(
    cwd,
    legacyState({
      history: [legacyHistoryEvent],
      graph: [legacyGraphChange],
    }),
  );

  const store = await open(dataHome);
  const result = await importLegacyDashboardState(store, cwd);

  expect(result.status).toBe("imported");
  // The store folds the event log under the same `DashboardEvent` shape, with
  // its timestamp revived to a `Date`.
  expect(store.state.history.map((event) => event.type)).toStrictEqual([
    "plan_declared",
  ]);
  expect(store.state.history[0]?.timestamp).toBeInstanceOf(Date);
  expect(store.state.graph.map((change) => change.changeId)).toStrictEqual([
    "change-1",
  ]);

  // Both survive a reopen, like the other legacy fields.
  const reopened = await open(dataHome, "other");
  expect(reopened.state.history.map((event) => event.type)).toStrictEqual([
    "plan_declared",
  ]);
  expect(reopened.state.graph.map((change) => change.changeId)).toStrictEqual([
    "change-1",
  ]);
});

test("does not duplicate the event log or work graph already in the store", async () => {
  const { cwd, dataHome } = await makeWorkspace();
  await writeLegacy(
    cwd,
    legacyState({
      history: [legacyHistoryEvent],
      graph: [legacyGraphChange],
    }),
  );

  const seeding = await open(dataHome);
  await seeding.append({
    type: "plan_declared",
    runId: "orch",
    timestamp: new Date("2026-12-01T00:00:00.000Z"),
  });
  await seeding.append({ kind: "graph", graph: [legacyGraphChange] });
  const reopened = await open(dataHome, "other");
  expect(reopened.state.history).toHaveLength(1);
  expect(reopened.state.graph).toHaveLength(1);

  const result = await importLegacyDashboardState(reopened, cwd);

  expect(result.status).toBe("imported");
  expect(reopened.state.history).toHaveLength(1);
  expect(reopened.state.graph.map((change) => change.changeId)).toStrictEqual([
    "change-1",
  ]);
  // The two seeds plus the four missing runs/plans/tags/launches events: the
  // event log and graph were already stored, so neither was appended again.
  expect(reopened.manifest.generation).toBe(6);
});

test("migrates orchestration owners so recovery can decide whether they are gone", async () => {
  const { cwd, dataHome } = await makeWorkspace();
  await writeLegacy(
    cwd,
    legacyState({
      activeOrchestrations: [
        [
          "orch",
          {
            pid: 1234,
            port: 4567,
            sessionId: "00000000-0000-4000-8000-000000000000",
          },
        ],
      ],
    }),
  );

  const store = await open(dataHome);
  const result = await importLegacyDashboardState(store, cwd);

  expect(result.status).toBe("imported");
  // The owner is the evidence recovery needs: it probes the process, marks a
  // gone owner's orchestration aborted, and leaves a live one alone. Dropping
  // it would leave an unfinished orchestration looking like it was running.
  expect(store.state.activeOrchestrations).toStrictEqual([
    [
      "orch",
      {
        pid: 1234,
        port: 4567,
        sessionId: "00000000-0000-4000-8000-000000000000",
      },
    ],
  ]);
  // The rest of the legacy state is not lost with them.
  expect(store.state.runs.map((run) => run["runId"])).toStrictEqual(["run-a"]);
  expect(store.state.orchestrationHistory).toHaveLength(1);
});

test("preserves and surfaces an unreadable event timestamp while the store still opens", async () => {
  const { cwd, dataHome } = await makeWorkspace();
  const malformed = await writeLegacy(
    cwd,
    legacyState({
      history: [
        { type: "plan_declared", runId: "orch", timestamp: "not-a-date" },
      ],
    }),
  );

  const store = await open(dataHome);
  const result = await importLegacyDashboardState(store, cwd);

  expect(result.status).toBe("failed");
  expect(result.error).toBeDefined();
  // Nothing was applied and the marker stays clear, so a repaired file can
  // still import later; the original bytes are preserved.
  expect(store.state.history).toStrictEqual([]);
  expect(store.hasImported(LEGACY_IMPORT_MARKER)).toBe(false);
  expect(store.state.stateError).toBeUndefined();
  await expect(readFile(legacyPath(cwd), "utf8")).resolves.toBe(malformed);
});

test("copies the legacy file to a backup and leaves the original untouched", async () => {
  const { cwd, dataHome } = await makeWorkspace();
  const original = await writeLegacy(cwd, legacyState());

  const store = await open(dataHome);
  await importLegacyDashboardState(store, cwd);

  await expect(readFile(legacyPath(cwd), "utf8")).resolves.toBe(original);
  const backups = await backupNames(cwd);
  expect(backups).toHaveLength(1);
  await expect(
    readFile(join(cwd, ".sandcastle", String(backups[0])), "utf8"),
  ).resolves.toBe(original);
});

test("reuses one backup across repeated imports of an unchanged malformed file", async () => {
  const { cwd, dataHome } = await makeWorkspace();
  const malformed = "{ this is not json";
  await writeFile(legacyPath(cwd), malformed, "utf8");

  const store = await open(dataHome);
  await expect(importLegacyDashboardState(store, cwd)).resolves.toMatchObject({
    status: "failed",
  });
  await expect(importLegacyDashboardState(store, cwd)).resolves.toMatchObject({
    status: "failed",
  });
  await expect(importLegacyDashboardState(store, cwd)).resolves.toMatchObject({
    status: "failed",
  });

  // Three starts over the same bytes leave exactly one backup, and the
  // original file is still there, byte for byte.
  const backups = await backupNames(cwd);
  expect(backups).toHaveLength(1);
  await expect(readFile(legacyPath(cwd), "utf8")).resolves.toBe(malformed);
  await expect(
    readFile(join(cwd, ".sandcastle", String(backups[0])), "utf8"),
  ).resolves.toBe(malformed);
});

test("records the marker so a second import adds nothing", async () => {
  const { cwd, dataHome } = await makeWorkspace();
  await writeLegacy(cwd, legacyState());

  const store = await open(dataHome);
  await importLegacyDashboardState(store, cwd);
  expect(store.hasImported(LEGACY_IMPORT_MARKER)).toBe(true);

  const runsBefore = store.state.runs.length;
  const generationBefore = store.manifest.generation;
  const second = await importLegacyDashboardState(store, cwd);

  expect(second.status).toBe("already-imported");
  expect(store.state.runs).toHaveLength(runsBefore);
  expect(store.manifest.generation).toBe(generationBefore);

  const reopened = await open(dataHome, "other");
  expect(reopened.hasImported(LEGACY_IMPORT_MARKER)).toBe(true);
  await expect(
    importLegacyDashboardState(reopened, cwd),
  ).resolves.toStrictEqual({ status: "already-imported" });
  expect(reopened.state.runs).toHaveLength(runsBefore);
});

test("preserves and surfaces a malformed legacy file while the store still opens", async () => {
  const { cwd, dataHome } = await makeWorkspace();
  const malformed = "{ this is not json";
  await writeFile(legacyPath(cwd), malformed, "utf8");

  const store = await open(dataHome);
  const result = await importLegacyDashboardState(store, cwd);

  expect(result.status).toBe("failed");
  expect(result.error).toBeDefined();
  expect(store.state.runs).toStrictEqual([]);
  expect(store.state.stateError).toBeUndefined();
  await expect(readFile(legacyPath(cwd), "utf8")).resolves.toBe(malformed);
});

test("does nothing when there is no legacy file", async () => {
  const { cwd, dataHome } = await makeWorkspace();
  const store = await open(dataHome);

  await expect(importLegacyDashboardState(store, cwd)).resolves.toStrictEqual({
    status: "missing",
  });
  expect(store.hasImported(LEGACY_IMPORT_MARKER)).toBe(false);
});

test("retries a malformed legacy file once it is repaired", async () => {
  const { cwd, dataHome } = await makeWorkspace();
  await writeFile(legacyPath(cwd), "{ this is not json", "utf8");

  const store = await open(dataHome);
  const first = await importLegacyDashboardState(store, cwd);

  // A failed import is not recorded, so the marker stays clear.
  expect(first.status).toBe("failed");
  expect(store.hasImported(LEGACY_IMPORT_MARKER)).toBe(false);

  await writeLegacy(cwd, legacyState());
  const second = await importLegacyDashboardState(store, cwd);

  expect(second.status).toBe("imported");
  expect(store.hasImported(LEGACY_IMPORT_MARKER)).toBe(true);
  expect(store.state.runs.map((run) => run["runId"])).toStrictEqual(["run-a"]);
  expect(store.state.plans.map((plan) => plan.orchestrationId)).toStrictEqual([
    "orch",
  ]);
});

test("a retry after a failed batch writes nothing twice", async () => {
  const { cwd, dataHome } = await makeWorkspace();
  await writeLegacy(cwd, legacyState());

  const store = await open(dataHome);
  const originalAppendMany = store.appendMany;
  // The batch is one transaction: this failure lands nothing at all.
  const batch = vi
    .fn<WorkspaceStore["appendMany"]>(originalAppendMany)
    .mockRejectedValueOnce(new Error("the disk is full"));
  Reflect.set(store, "appendMany", batch);

  await expect(importLegacyDashboardState(store, cwd)).rejects.toThrow(
    "the disk is full",
  );
  expect(store.hasImported(LEGACY_IMPORT_MARKER)).toBe(false);
  expect(store.state.runs).toStrictEqual([]);
  expect(store.state.plans).toStrictEqual([]);

  // The retry imports the whole file once, without replaying anything.
  Reflect.set(store, "appendMany", originalAppendMany);
  const retry = await importLegacyDashboardState(store, cwd);

  expect(retry.status).toBe("imported");
  expect(store.hasImported(LEGACY_IMPORT_MARKER)).toBe(true);
  expect(store.state.runs.map((run) => run["runId"])).toStrictEqual(["run-a"]);
  expect(store.state.plans.map((plan) => plan.orchestrationId)).toStrictEqual([
    "orch",
  ]);
  expect(store.state.orchestrationHistory).toHaveLength(1);
  expect(store.state.launches).toHaveLength(1);
  // The four legacy events advanced the generation once each, in one write.
  expect(store.manifest.generation).toBe(4);

  const reopened = await open(dataHome, "other");
  expect(reopened.state.runs.map((run) => run["runId"])).toStrictEqual([
    "run-a",
  ]);
  expect(reopened.state.plans).toHaveLength(1);
  expect(reopened.state.orchestrationHistory).toHaveLength(1);
  expect(reopened.state.launches).toHaveLength(1);
});

// The dedup matches each state change by its stable identity — a run by
// `runId`, a plan and a history entry by `orchestrationId`, a launch by its id
// — the same key the store folds on. Seeding an entry under the same identity
// but with different non-identity fields, reopening from disk so the dedup sees
// the replayed state, then importing the whole file must leave one entry of
// each kind and append only the three that were missing. A whole-record
// comparison would miss the seeded event and append it, bumping the generation.
test.each<LegacyKind>(["run", "plan", "orchestration_history", "launch"])(
  "does not duplicate the %s already in the store, after reopening from disk",
  async (kind) => {
    const { cwd, dataHome } = await makeWorkspace();
    await writeLegacy(cwd, legacyState());

    const seeding = await open(dataHome);
    await seeding.append(seededEventFor(kind));
    const reopened = await open(dataHome, "other");
    expect(entryCount(reopened, kind)).toBe(1);

    const result = await importLegacyDashboardState(reopened, cwd);

    expect(result.status).toBe("imported");
    expect(entryCount(reopened, kind)).toBe(1);
    expect(reopened.state.runs).toHaveLength(1);
    expect(reopened.state.plans).toHaveLength(1);
    expect(reopened.state.orchestrationHistory).toHaveLength(1);
    expect(reopened.state.launches).toHaveLength(1);
    // One append seeded the event; the import added only the other three.
    expect(reopened.manifest.generation).toBe(4);
  },
);
