/* oxlint-disable node/no-sync, typescript/no-unsafe-type-assertion, typescript/strict-boolean-expressions */
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";
import { DateTime } from "effect";
import { readDiffMetadata } from "./run-diff-store.js";
import { makeRun, now } from "./run-factory.js";
import {
  describeStateError,
  emptyPersistedState,
  errorCode,
  parsePersistedState,
  STATE_VERSION,
} from "./state-format.js";
import type { PersistedState } from "./state-format.js";
import { emptyLoadedState, toLoadedState } from "./state-load.js";
import type { LoadedState } from "./state-load.js";
import { mergePersistedState } from "./state-merge.js";
import { persisted } from "./state-serialize.js";
import type { PersistableRegistry } from "./state-serialize.js";
import type { DashboardRun } from "./types.js";

const STATE_DIR = ".sandcastle";
const STATE_FILE = "dashboard-state.json";
const LOCK_FILE = "dashboard-state.lock";
const RETRY_MS = 25;
const ATTEMPTS = 20;
const STALE_MS = 30_000;

const statePath = (cwd: string): string => join(cwd, STATE_DIR, STATE_FILE);
const lockPath = (cwd: string): string => join(cwd, STATE_DIR, LOCK_FILE);

export const stateRevision = (cwd: string): string | undefined => {
  try {
    const info = statSync(statePath(cwd), { bigint: true });
    return `${info.ino}:${info.mtimeNs}:${info.size}`;
  } catch {
    return undefined;
  }
};

const quarantine = (
  cwd: string,
  path: string,
): { path?: string; error?: string } => {
  const stamp = now().toISOString().replaceAll(/[:.]/gu, "-");
  const destination = join(
    cwd,
    STATE_DIR,
    `dashboard-state.corrupt-${stamp}.json`,
  );
  try {
    renameSync(path, destination);
    return { path: destination };
  } catch (error) {
    return { error: `The file could not be moved aside: ${describeStateError(error)}` };
  }
};

interface ReadState {
  readonly state?: PersistedState;
  readonly warning?: string;
  readonly readOnly?: boolean;
}

/** Read the state under the lock; a malformed file is preserved, not replaced. */
const readForSave = (cwd: string, path: string): ReadState => {
  if (!existsSync(path)) {
    return {};
  }
  try {
    const raw: unknown = JSON.parse(readFileSync(path, "utf8"));
    return { state: parsePersistedState(raw) };
  } catch (error) {
    if (errorCode(error) === "ENOENT") {
      return {};
    }
    const reason = describeStateError(error);
    const moved = quarantine(cwd, path);
    if (moved.path !== undefined) {
      return {
        warning: `The previous dashboard state could not be read (${reason}) and was preserved at ${moved.path}.`,
      };
    }
    return {
      warning: `The previous dashboard state could not be read (${reason}). ${moved.error ?? ""}`,
      readOnly: true,
    };
  }
};

const writeAtomic = (target: string, state: PersistedState): void => {
  const temporary = `${target}.${String(process.pid)}.tmp`;
  try {
    const fd = openSync(temporary, "w");
    try {
      writeSync(fd, JSON.stringify(state));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temporary, target);
  } catch (error) {
    try {
      rmSync(temporary, { force: true });
    } catch {
      // The original file is untouched; a stale temp is cleaned next time.
    }
    throw error;
  }
};

const isLockStale = (path: string): boolean => {
  try {
    return now().getTime() - statSync(path).mtimeMs > STALE_MS;
  } catch {
    return true;
  }
};

const removeLock = (path: string): void => {
  try {
    rmSync(path, { force: true });
  } catch {
    // A lock that cannot be removed is retried by the next writer.
  }
};

const sleep = (milliseconds: number): void => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
};

const acquireLock = (path: string): void => {
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    try {
      closeSync(openSync(path, "wx"));
      return;
    } catch (error) {
      if (errorCode(error) !== "EEXIST") {
        throw error;
      }
    }
    if (isLockStale(path)) {
      removeLock(path);
      continue;
    }
    if (attempt < ATTEMPTS - 1) {
      sleep(RETRY_MS);
    }
  }
  throw new Error(
    "Another Kiln process is saving the dashboard state. Try again.",
  );
};

const withStateLock = <T>(cwd: string, save: () => T): T => {
  const path = lockPath(cwd);
  mkdirSync(join(cwd, STATE_DIR), { recursive: true });
  acquireLock(path);
  try {
    return save();
  } finally {
    removeLock(path);
  }
};

/**
 * Persist the registry under the state lock.
 *
 * When another writer has advanced the file since this registry loaded it, the
 * two views are merged. A corrupt file is moved aside and reported; the write
 * proceeds only when the original is preserved.
 */
export const saveState = (registry: PersistableRegistry): boolean => {
  if (registry.stateReadOnly) {
    registry.stateError ??=
      "The dashboard state is read-only because its previous file could not be preserved.";
    return false;
  }
  const target = statePath(registry.cwd);
  try {
    mkdirSync(join(registry.cwd, STATE_DIR), { recursive: true });
    return withStateLock(registry.cwd, () => {
      const revision = stateRevision(registry.cwd);
      const sameRevision = revision === registry.stateRevision;
      const onDisk = sameRevision ? {} : readForSave(registry.cwd, target);
      if (onDisk.readOnly === true) {
        registry.stateError = onDisk.warning;
        registry.stateReadOnly = true;
        return false;
      }
      const incoming = persisted(registry);
      const base = onDisk.state ?? emptyPersistedState();
      const merged = sameRevision
        ? incoming
        : mergePersistedState(base, incoming);
      const next: PersistedState = {
        ...merged,
        version: STATE_VERSION,
        generation: Math.max(base.generation, registry.stateGeneration) + 1,
        writer: registry.sessionId,
      };
      writeAtomic(target, next);
      registry.stateGeneration = next.generation;
      registry.stateRevision = stateRevision(registry.cwd);
      if (onDisk.warning !== undefined) {
        registry.stateError = onDisk.warning;
      }
      return true;
    });
  } catch (error) {
    registry.stateError = describeStateError(error);
    return false;
  }
};

const loadRuns = (rawRuns: Record<string, unknown>[]): DashboardRun[] =>
  rawRuns.map((r) => {
    const entry = makeRun(String(r.runId), String(r.label), {
      workspaceName: r.workspaceName as string | undefined,
      vcs: r.vcs as "git" | "jj" | undefined,
      meta: r.meta as DashboardRun["meta"],
    });
    entry.status = (r.status as DashboardRun["status"]) ?? "completed";
    entry.iteration = (r.iteration as number) ?? 0;
    (entry as { startedAt: Date }).startedAt = r.startedAt
      ? DateTime.toDate(
          DateTime.unsafeMake(r.startedAt as string | number | Date),
        )
      : entry.startedAt;
    if (r.finishedAt) {
      entry.finishedAt = DateTime.toDate(
        DateTime.unsafeMake(r.finishedAt as string | number | Date),
      );
    }
    entry.issueRef = r.issueRef as string | undefined;
    entry.issue = r.issue as DashboardRun["issue"];
    entry.reportPath = r.reportPath as string | undefined;
    entry.partial = r.partial as boolean | undefined;
    entry.checkpoint = r.checkpoint as DashboardRun["checkpoint"];
    entry.error = r.error as string | undefined;
    entry.latestChanges =
      (r.latestChanges as DashboardRun["latestChanges"]) ?? [];
    entry.recordedDiff = readDiffMetadata(r.recordedDiff);
    const loadedEvents = (r.events as DashboardRun["events"]) ?? [];
    entry.events.length = 0;
    entry.events.push(...loadedEvents);
    return entry;
  });

/**
 * Read the workspace state. A malformed file is moved aside and reported; it
 * is never silently replaced with an empty state.
 */
export const loadState = (cwd: string): LoadedState => {
  const path = statePath(cwd);
  if (!existsSync(path)) {
    return emptyLoadedState();
  }
  try {
    const raw: unknown = JSON.parse(readFileSync(path, "utf8"));
    return toLoadedState(
      parsePersistedState(raw),
      stateRevision(cwd),
      loadRuns,
    );
  } catch (error) {
    const reason = describeStateError(error);
    const moved = quarantine(cwd, path);
    if (moved.path !== undefined) {
      return {
        ...emptyLoadedState(),
        stateError: `The dashboard state could not be read (${reason}). It was preserved at ${moved.path}.`,
        stateRevision: stateRevision(cwd),
      };
    }
    return {
      ...emptyLoadedState(),
      stateError: `The dashboard state could not be read (${reason}). ${moved.error ?? ""}`,
      stateReadOnly: true,
      stateRevision: stateRevision(cwd),
    };
  }
};
