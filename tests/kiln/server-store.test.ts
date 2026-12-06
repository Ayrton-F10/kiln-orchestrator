import { createHash } from "node:crypto";
import {
  appendFile,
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
import { createWorkspaceStore } from "@ai-hero/sandcastle/kiln/server/store";
import type {
  StoreEvent,
  WorkspaceStore,
} from "@ai-hero/sandcastle/kiln/server/store";

const homes: string[] = [];

afterEach(async () => {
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
  snapshotEvery = 64,
): Promise<WorkspaceStore> =>
  createWorkspaceStore({ workspaceId: "ws", writer, dataHome, snapshotEvery });

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const readJson = async (path: string): Promise<unknown> =>
  JSON.parse(await readFile(path, "utf8"));

const readJsonSafe = async (path: string): Promise<Record<string, unknown>> => {
  const raw = await readJson(path);
  return isRecord(raw) ? raw : {};
};

const manifestOf = async (
  directory: string,
): Promise<Record<string, unknown>> => {
  const raw = await readJson(join(directory, "manifest.json"));
  if (!isRecord(raw)) {
    throw new Error("manifest is not an object");
  }
  return raw;
};

const sha256 = (text: string): string =>
  createHash("sha256").update(text, "utf8").digest("hex");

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

test("appends and replays runs, plans, history, tags, launches and graph", async () => {
  const dataHome = await makeHome();
  const first = await open(dataHome, "one");
  const events = [
    runEvent("run-a"),
    planEvent("orch"),
    historyEvent("orch"),
    tagsEvent("orch"),
    launchEvent("orch"),
    graphEvent("change-1"),
  ];
  await events.reduce(async (chain, event) => {
    await chain;
    await first.append(event);
  }, Promise.resolve());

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

test("an explicit snapshot round-trips the state and its checksum", async () => {
  const dataHome = await makeHome();
  const first = await open(dataHome, "one");
  await first.append(runEvent("run-a"));
  await first.snapshot();

  const manifest = await manifestOf(first.directory);
  const snapshot = await readFile(join(first.directory, "state.json"), "utf8");
  expect(manifest["snapshotRevision"]).toBe(1);
  expect(manifest["logOffset"]).toBe(1);
  expect(manifest["snapshotChecksum"]).toBe(sha256(snapshot));

  const second = await open(dataHome, "two");
  expect(runIds(second)).toStrictEqual(["run-a"]);
});

test("replays the snapshot and only the log tail", async () => {
  const dataHome = await makeHome();
  const first = await open(dataHome, "one");
  await first.append(runEvent("run-a"));
  await first.snapshot();
  await first.append(runEvent("run-b"));

  // Damage the line the snapshot already covers. A replay from the snapshot
  // never reads it, so run-a must still be recovered.
  const logPath = join(first.directory, "events.jsonl");
  const raw = await readFile(logPath, "utf8");
  const lines = raw.trimEnd().split("\n");
  await writeFile(
    logPath,
    `{"kind":"broken"}\n${lines.slice(1).join("\n")}\n`,
    "utf8",
  );

  const second = await open(dataHome, "two");
  expect(runIds(second)).toStrictEqual(["run-a", "run-b"]);
  expect(second.manifest.snapshotRevision).toBe(1);
});

test("truncates a partial final log line and replays the rest", async () => {
  const dataHome = await makeHome();
  const first = await open(dataHome, "one");
  await first.append(runEvent("run-a"));

  const logPath = join(first.directory, "events.jsonl");
  await appendFile(logPath, '{"kind":"run","run":{"runId":"run-b"', "utf8");

  const second = await open(dataHome, "two");
  expect(runIds(second)).toStrictEqual(["run-a"]);
  expect(second.state.stateError).toBe("A partial final event was discarded.");

  const repaired = await readFile(logPath, "utf8");
  expect(repaired.endsWith("\n")).toBe(true);
  expect(repaired).not.toContain("run-b");
});

test("quarantines a snapshot whose checksum does not match", async () => {
  const dataHome = await makeHome();
  const first = await open(dataHome, "one");
  await first.append(runEvent("run-a"));
  await first.snapshot();

  const snapshotPath = join(first.directory, "state.json");
  const tampered = JSON.stringify({
    ...(await readJsonSafe(snapshotPath)),
    runs: [],
  });
  await writeFile(snapshotPath, tampered, "utf8");

  const second = await open(dataHome, "two");
  expect(second.state.stateError).toContain("preserved");
  expect(runIds(second)).toStrictEqual(["run-a"]);

  const names = await readdir(first.directory);
  const corrupt = names.find((name) => name.startsWith("state.corrupt-"));
  expect(corrupt).toBeDefined();
  expect(corrupt).toContain(".json");
  await expect(
    readFile(join(first.directory, String(corrupt)), "utf8"),
  ).resolves.toBe(tampered);
});

test("snapshots automatically every N events", async () => {
  const dataHome = await makeHome();
  const store = await open(dataHome, "one", 2);
  await store.append(runEvent("run-a"));
  expect(store.manifest.snapshotRevision).toBe(0);
  await store.append(runEvent("run-b"));
  expect(store.manifest.snapshotRevision).toBe(2);
  expect(store.manifest.logOffset).toBe(2);
});

test("a snapshot records the physical log line count as its offset", async () => {
  const dataHome = await makeHome();
  const store = await open(dataHome, "one");
  await store.append(runEvent("run-a"));
  await store.append(runEvent("run-b"));
  await store.append(runEvent("run-c"));
  await store.snapshot();

  const logPath = join(store.directory, "events.jsonl");
  const raw = await readFile(logPath, "utf8");
  const lines = raw.split("\n").filter((line) => line !== "");
  expect(lines).toHaveLength(3);
  expect(store.manifest.logOffset).toBe(lines.length);
  expect(store.manifest.logOffset).toBe(store.manifest.snapshotRevision);

  // A replay from the snapshot reads no tail events.
  const second = await open(dataHome, "two");
  expect(runIds(second)).toStrictEqual(["run-a", "run-b", "run-c"]);
  expect(second.manifest.logOffset).toBe(3);
});

test("quarantines a corrupt log and replays the good prefix", async () => {
  const dataHome = await makeHome();
  const first = await open(dataHome, "one");
  await first.append(runEvent("run-a"));
  await first.append(runEvent("run-b"));
  await first.append(runEvent("run-c"));

  const logPath = join(first.directory, "events.jsonl");
  const raw = await readFile(logPath, "utf8");
  const lines = raw.trimEnd().split("\n");
  lines[1] = '{"kind":"not-a-real-kind"}';
  await writeFile(logPath, `${lines.join("\n")}\n`, "utf8");

  const second = await open(dataHome, "two");
  // run-a is before the bad line; run-b was dropped and run-c is not applied.
  expect(runIds(second)).toStrictEqual(["run-a"]);
  expect(second.state.stateError).toContain("could not be read");
  // The dropped line is not counted in the generation, and the log offset was
  // reset because the corrupt log was moved aside.
  expect(second.manifest.generation).toBe(1);
  expect(second.manifest.logOffset).toBe(0);

  // The corrupt log, including the line and the events after it, is preserved.
  const names = await readdir(first.directory);
  const quarantined = names.find((name) =>
    name.startsWith("events.corrupt-"),
  );
  expect(quarantined).toBeDefined();
  const preserved = await readFile(
    join(first.directory, String(quarantined)),
    "utf8",
  );
  expect(preserved).toContain("not-a-real-kind");
  expect(preserved).toContain("run-c");

  // The store is now clean and stable; the next open no longer warns.
  const third = await open(dataHome, "three");
  expect(runIds(third)).toStrictEqual(["run-a"]);
  expect(third.manifest.generation).toBe(1);
  expect(third.state.stateError).toBeUndefined();
});

test("quarantines a corrupt log whose first line is unreadable", async () => {
  const dataHome = await makeHome();
  const first = await open(dataHome, "one");
  await first.append(runEvent("run-a"));

  const logPath = join(first.directory, "events.jsonl");
  await writeFile(logPath, '{"kind":"broken"}\n', "utf8");

  const second = await open(dataHome, "two");
  expect(runIds(second)).toStrictEqual([]);
  expect(second.state.stateError).toContain("could not be read");
  expect(second.manifest.generation).toBe(0);

  const names = await readdir(first.directory);
  expect(names.some((name) => name.startsWith("events.corrupt-"))).toBe(true);

  const third = await open(dataHome, "three");
  expect(runIds(third)).toStrictEqual([]);
  expect(third.manifest.generation).toBe(0);
});

test("concurrent snapshots do not collide on one temp file", async () => {
  const dataHome = await makeHome();
  const store = await open(dataHome, "one");
  await store.append(runEvent("run-a"));

  await Promise.all([store.snapshot(), store.snapshot(), store.snapshot()]);

  const second = await open(dataHome, "two");
  expect(runIds(second)).toStrictEqual(["run-a"]);
  const names = await readdir(store.directory);
  const leftovers = names.filter((name) => name.endsWith(".tmp"));
  expect(leftovers).toStrictEqual([]);
});

test("persists import-once markers", async () => {
  const dataHome = await makeHome();
  const first = await open(dataHome, "one");
  expect(first.hasImported("legacy")).toBe(false);
  await first.markImported("legacy");
  expect(first.hasImported("legacy")).toBe(true);

  const second = await open(dataHome, "two");
  expect(second.hasImported("legacy")).toBe(true);
  expect(second.hasImported("other")).toBe(false);
});

test("places the store under the data home", async () => {
  const dataHome = await makeHome();
  const store = await open(dataHome);
  expect(store.directory).toBe(
    join(dataHome, "kiln", "server", "workspaces", "ws"),
  );
});

test("rehydrates event timestamps from the log and the snapshot", async () => {
  const dataHome = await makeHome();
  const first = await open(dataHome, "one");
  await first.append(historyEvent("run-a"));

  const fromLog = await open(dataHome, "two");
  const [logEvent] = fromLog.state.history;
  expect(logEvent?.timestamp).toBeInstanceOf(Date);
  expect(logEvent?.timestamp.getTime()).toBe(
    new Date("2026-12-01T00:00:00.000Z").getTime(),
  );

  await fromLog.snapshot();
  const fromSnapshot = await open(dataHome, "three");
  const [snapshotEvent] = fromSnapshot.state.history;
  expect(snapshotEvent?.timestamp).toBeInstanceOf(Date);
  expect(snapshotEvent?.timestamp.getTime()).toBe(
    new Date("2026-12-01T00:00:00.000Z").getTime(),
  );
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

test("quarantines a snapshot with invalid JSON", async () => {
  const dataHome = await makeHome();
  const directory = join(dataHome, "kiln", "server", "workspaces", "ws");
  await mkdir(directory, { recursive: true });
  const invalid = "{";
  await writeFile(join(directory, "state.json"), invalid, "utf8");
  await writeFile(
    join(directory, "manifest.json"),
    JSON.stringify({
      version: 1,
      generation: 1,
      snapshotRevision: 1,
      snapshotChecksum: sha256(invalid),
      logOffset: 0,
      writer: "one",
      updatedAt: "2026-12-01T00:00:00.000Z",
      imports: {},
    }),
    "utf8",
  );

  const store = await open(dataHome, "one");
  expect(store.state.stateError).toContain("could not be read");
  const names = await readdir(directory);
  expect(names.some((name) => name.startsWith("state.corrupt-"))).toBe(true);
});
