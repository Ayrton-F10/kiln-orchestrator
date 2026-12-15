/* oxlint-disable typescript/no-unsafe-type-assertion, typescript/strict-boolean-expressions */
import { DateTime } from "effect";
import { readDiffMetadata } from "./run-diff-store.js";
import { makeRun } from "./run-factory.js";
import {
  describeStateError,
  emptyPersistedState,
  STATE_VERSION,
} from "./state-format.js";
import type { PersistedState } from "./state-format.js";
import { toLoadedState } from "./state-load.js";
import type { LoadedState } from "./state-load.js";
import { mergePersistedState } from "./state-merge.js";
import type { DashboardStatePersistence } from "./state-persistence.js";
import { persisted } from "./state-serialize.js";
import type { PersistableRegistry } from "./state-serialize.js";
import type { DashboardRun } from "./types.js";

export type { DashboardStatePersistence } from "./state-persistence.js";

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
 * Read the workspace state from its persistence backend. A read problem the
 * backend preserved is surfaced, never silently replaced with an empty state.
 */
export const loadState = (
  cwd: string,
  persistence: DashboardStatePersistence,
): LoadedState => {
  const loaded = persistence.load(cwd);
  return {
    ...toLoadedState(loaded.state, loaded.revision, loadRuns),
    stateError: loaded.stateError,
    stateReadOnly: loaded.stateReadOnly,
  };
};

/**
 * Persist the registry through its backend.
 *
 * When another writer has advanced the state since this registry loaded it, the
 * two views are merged. A backend that could not preserve its previous state is
 * reported and refuses the write.
 */
const mergedForSave = (
  registry: PersistableRegistry,
  persistence: DashboardStatePersistence,
):
  | { readonly state: PersistedState; readonly error: string | undefined }
  | undefined => {
  const revision = persistence.revision(registry.cwd);
  const sameRevision = revision === registry.stateRevision;
  const onDisk = sameRevision ? undefined : persistence.load(registry.cwd);
  if (onDisk?.stateReadOnly === true) {
    registry.stateError = onDisk.stateError;
    registry.stateReadOnly = true;
    return undefined;
  }
  const incoming = persisted(registry);
  const base = onDisk?.state ?? emptyPersistedState();
  const merged = sameRevision ? incoming : mergePersistedState(base, incoming);
  return {
    state: {
      ...merged,
      version: STATE_VERSION,
      generation: Math.max(base.generation, registry.stateGeneration) + 1,
      writer: registry.sessionId,
    },
    error: onDisk?.stateError,
  };
};

export const saveState = (
  registry: PersistableRegistry,
  persistence: DashboardStatePersistence,
): boolean => {
  if (registry.stateReadOnly) {
    registry.stateError ??=
      "The dashboard state is read-only because its previous state could not be preserved.";
    return false;
  }
  try {
    const next = mergedForSave(registry, persistence);
    if (next === undefined) {
      return false;
    }
    persistence.save(registry.cwd, next.state);
    registry.stateGeneration = next.state.generation;
    registry.stateRevision = persistence.revision(registry.cwd);
    if (next.error !== undefined) {
      registry.stateError = next.error;
    }
    return true;
  } catch (error) {
    registry.stateError = describeStateError(error);
    return false;
  }
};
