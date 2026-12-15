import { DatabaseSync } from "node:sqlite";
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { createWorkspaceStore } from "@f10-io/kiln-orchestrator/kiln/server/store";
import type {
  StoreEvent,
  WorkspaceStore,
} from "@f10-io/kiln-orchestrator/kiln/server/store";

const homes: string[] = [];
const stores: WorkspaceStore[] = [];

afterEach(async () => {
  await Promise.allSettled(
    stores.splice(0).map(async (store) => store.close()),
  );
  await Promise.all(
    homes
      .splice(0)
      .map(async (home) => rm(home, { recursive: true, force: true })),
  );
});

const makeHome = async (): Promise<string> => {
  const home = await mkdtemp(join(tmpdir(), "kiln-store-"));
  homes.push(home);
  return home;
};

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

const databaseFile = (store: WorkspaceStore): string =>
  join(store.directory, "store.db");

/** Run `read` against a second connection to the store's database. */
const withDatabase = <A>(path: string, read: (db: DatabaseSync) => A): A => {
  const db = new DatabaseSync(path);
  try {
    return read(db);
  } finally {
    db.close();
  }
};

const runIds = (store: WorkspaceStore): unknown[] =>
  store.state.runs.map((run) => run["runId"]);

const runEvent = (runId: string): StoreEvent => ({
  kind: "run",
  run: { runId, label: runId, startedAt: "2026-12-01T00:00:00.000Z" },
});

const planEvent = (orchestrationId: string): StoreEvent => ({
  kind: "plan",
  plan: {
    orchestrationId,
    name: orchestrationId,
    createdAt: "2026-12-01T00:00:00.000Z",
    globalPhases: [],
    taskPhases: [],
    tasks: [],
  },
});

const historyEvent = (runId: string): StoreEvent => ({
  type: "plan_declared",
  runId,
  timestamp: new Date("2026-12-01T00:00:00.000Z"),
});

const tagsEvent = (orchestrationId: string): StoreEvent => ({
  kind: "orchestration_history",
  entry: { orchestrationId, tags: ["urgent"], archived: false },
});

const launchEvent = (id: string): StoreEvent => ({
  kind: "launch",
  id,
  launch: { taskFile: "tasks.md", flags: {} },
});

const graphEvent = (changeId: string): StoreEvent => ({
  kind: "graph",
  graph: [
    {
      changeId,
      commitId: `${changeId}-commit`,
      description: "change",
      conflict: false,
      empty: false,
      diffStat: "",
    },
  ],
});

const appendAll = async (
  store: WorkspaceStore,
  events: readonly StoreEvent[],
): Promise<void> => {
  // `append` folds and writes synchronously before it returns, so mapping runs
  // the events in order while still satisfying the no-await-in-loop rule.
  await Promise.all(
    events.map(async (event) => {
      await store.append(event);
    }),
  );
};

test("appends and replays runs, plans, history, tags, launches and graph", async () => {
  const dataHome = await makeHome();
  const first = await open(dataHome, "one");
  await appendAll(first, [
    runEvent("run-a"),
    planEvent("orch"),
    historyEvent("orch"),
    tagsEvent("orch"),
    launchEvent("orch"),
    graphEvent("change-1"),
  ]);

  const second = await open(dataHome, "two");
  expect(runIds(second)).toStrictEqual(["run-a"]);
  expect(second.state.plans.map((plan) => plan.orchestrationId)).toStrictEqual([
    "orch",
  ]);
  expect(second.state.orchestrationHistory).toStrictEqual([
    { orchestrationId: "orch", tags: ["urgent"], archived: false },
  ]);
  expect(second.state.launches).toStrictEqual([
    ["orch", { taskFile: "tasks.md", flags: {} }],
  ]);
  expect(second.state.graph.map((change) => change.changeId)).toStrictEqual([
    "change-1",
  ]);
  expect(second.state.history).toHaveLength(1);
  expect(second.state.history[0]?.type).toBe("plan_declared");
  expect(second.state.history[0]?.runId).toBe("orch");
  expect(second.state.stateError).toBeUndefined();
});

test("runs in WAL mode and records the applied migrations", async () => {
  const dataHome = await makeHome();
  const store = await open(dataHome);

  const journalMode = withDatabase(
    databaseFile(store),
    (db) => db.prepare("PRAGMA journal_mode").get()?.["journal_mode"],
  );
  expect(journalMode).toBe("wal");

  const migrations = withDatabase(databaseFile(store), (db) =>
    db
      .prepare("SELECT version, name FROM schema_migrations ORDER BY version")
      .all()
      .map((row) => ({ version: row["version"], name: row["name"] })),
  );
  expect(migrations).toStrictEqual([
    { version: 1, name: "initial" },
    { version: 2, name: "job-attempt-budget" },
  ]);
});

test("exposes a revision that advances with each write", async () => {
  const dataHome = await makeHome();
  const store = await open(dataHome, "one");

  expect(store.revision()).toBeUndefined();
  await store.append(runEvent("run-a"));
  expect(store.revision()).toBe("1");

  const loaded = store.loadDashboardState();
  expect(loaded.state.runs.map((run) => run["runId"])).toStrictEqual(["run-a"]);
  expect(loaded.revision).toBe("1");
  expect(loaded.stateError).toBeUndefined();

  await store.append(runEvent("run-b"));
  expect(store.revision()).toBe("2");
});

test("round-trips dashboard state saved by the live registry", async () => {
  const dataHome = await makeHome();
  const first = await open(dataHome, "one");
  await first.append(runEvent("run-a"));
  const snapshot = first.loadDashboardState().state;
  first.saveDashboardState({
    ...snapshot,
    generation: snapshot.generation + 1,
    writer: "dashboard",
  });

  const second = await open(dataHome, "two");
  expect(second.state.writer).toBe("dashboard");
  expect(runIds(second)).toStrictEqual(["run-a"]);
  expect(second.state.generation).toBe(2);
});

test("backs the store up with VACUUM INTO and refuses an existing file", async () => {
  const dataHome = await makeHome();
  const store = await open(dataHome);
  await store.append(runEvent("run-a"));

  const destination = join(dataHome, "backup", "store.db");
  await mkdir(join(dataHome, "backup"), { recursive: true });
  await store.backup(destination);

  const backupRuns = withDatabase(destination, (db) =>
    db
      .prepare("SELECT run_id FROM runs ORDER BY rowid")
      .all()
      .map((row) => row["run_id"]),
  );
  expect(backupRuns).toStrictEqual(["run-a"]);

  // VACUUM INTO only writes a new file; a second copy to the same path fails.
  await expect(store.backup(destination)).rejects.toThrow(/already exists/u);
});

test("records import-once markers on a store with no writes yet", async () => {
  const dataHome = await makeHome();
  const first = await open(dataHome, "one");
  expect(first.hasImported("legacy")).toBe(false);
  await first.markImported("legacy");
  expect(first.hasImported("legacy")).toBe(true);

  const second = await open(dataHome, "two");
  expect(second.hasImported("legacy")).toBe(true);
  expect(second.hasImported("other")).toBe(false);
});

test("places the SQLite database under the data home", async () => {
  const dataHome = await makeHome();
  const store = await open(dataHome);
  expect(store.directory).toBe(
    join(dataHome, "kiln", "server", "workspaces", "ws"),
  );
  await expect(access(databaseFile(store))).resolves.toBeUndefined();
});

test("rehydrates event timestamps from the database", async () => {
  const dataHome = await makeHome();
  const first = await open(dataHome, "one");
  await first.append(historyEvent("run-a"));

  const second = await open(dataHome, "two");
  const [event] = second.state.history;
  expect(event?.timestamp).toBeInstanceOf(Date);
  expect(event?.timestamp.getTime()).toBe(
    new Date("2026-12-01T00:00:00.000Z").getTime(),
  );
});

test("quarantines a corrupt database and preserves its bytes", async () => {
  const dataHome = await makeHome();
  const first = await open(dataHome, "one");
  await first.append(runEvent("run-a"));
  const { directory } = first;
  const path = databaseFile(first);
  await first.close();

  // A closed store has checkpointed its WAL; remove any sidecars too so the
  // bytes we write below are the only thing SQLite can read.
  await Promise.all(
    [`${path}-wal`, `${path}-shm`].map(async (sidecar) => {
      await rm(sidecar, { force: true });
    }),
  );
  const garbage = "this is not a sqlite database";
  await writeFile(path, garbage, "utf8");

  const second = await open(dataHome, "two");
  expect(second.state.stateError).toContain("preserved");
  expect(second.state.stateReadOnly).toBe(false);
  expect(runIds(second)).toStrictEqual([]);

  const names = await readdir(directory);
  const corrupt = names.find((name) => name.startsWith("store.corrupt-"));
  expect(corrupt).toBeDefined();
  await expect(
    readFile(join(directory, String(corrupt)), "utf8"),
  ).resolves.toBe(garbage);

  // The store is now healthy; the next open no longer warns and keeps the
  // quarantined file for inspection.
  const third = await open(dataHome, "three");
  expect(third.state.stateError).toBeUndefined();
  expect(runIds(third)).toStrictEqual([]);
  const namesAfter = await readdir(directory);
  expect(namesAfter.some((name) => name === corrupt)).toBe(true);
});

test("rejects a workspace id that escapes the data directory", async () => {
  const dataHome = await makeHome();
  await expect(
    createWorkspaceStore({
      workspaceId: "../escape",
      writer: "one",
      dataHome,
    }),
  ).rejects.toThrow(/workspace id/u);
});
