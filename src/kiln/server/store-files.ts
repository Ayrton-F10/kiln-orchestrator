import { createHash } from "node:crypto";
import {
  parsePersistedState,
  STATE_VERSION,
} from "../../dashboard/state-format.js";
import type { PersistedState } from "../../dashboard/state-format.js";
import { describeCause, StoreError } from "./errors.js";
import { rehydrateDashboardEvent } from "./store-events.js";
import { isRecord, MANIFEST_VERSION } from "./store-types.js";
import type { StoreManifest, StoreState } from "./store-types.js";

/** sha256 of the text, as lowercase hex. */
export const checksum = (text: string): string =>
  createHash("sha256").update(text, "utf8").digest("hex");

/** Fold the store state into the snapshot the dashboard's reader understands. */
export const stateToSnapshot = (
  state: StoreState,
  writer: string,
  generation: number,
): PersistedState => ({
  version: STATE_VERSION,
  generation,
  writer,
  runs: [...state.runs],
  plans: [...state.plans],
  launches: [...state.launches],
  orchestrationHistory: [...state.orchestrationHistory],
  history: [...state.history],
  graph: [...state.graph],
  activeOrchestrations: [...state.activeOrchestrations],
});

/** The snapshot's JSON text. */
export const encodeSnapshot = (snapshot: PersistedState): string =>
  JSON.stringify(snapshot);

/** Parse and validate a snapshot's bytes; throws a `StoreError` when malformed. */
export const decodeSnapshot = (text: string): PersistedState => {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new StoreError({
      message: `The snapshot could not be read: ${describeCause(error)}`,
      operation: "snapshot",
    });
  }
  try {
    const snapshot = parsePersistedState(raw);
    return {
      ...snapshot,
      history: snapshot.history.map((event) =>
        rehydrateDashboardEvent(event),
      ),
    };
  } catch (error) {
    throw new StoreError({
      message: `The snapshot could not be read: ${describeCause(error)}`,
      operation: "snapshot",
    });
  }
};

/** The manifest's JSON text. */
export const encodeManifest = (manifest: StoreManifest): string =>
  JSON.stringify(manifest);

const numberField = (value: unknown, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

const stringField = (value: unknown, fallback: string): string =>
  typeof value === "string" ? value : fallback;

const readImports = (value: unknown): Record<string, string> => {
  if (!isRecord(value)) {
    return {};
  }
  const imports: Record<string, string> = {};
  for (const [marker, at] of Object.entries(value)) {
    if (typeof at === "string") {
      imports[marker] = at;
    }
  }
  return imports;
};

/** Parse a manifest's bytes; throws a `StoreError` when malformed. */
export const decodeManifest = (text: string): StoreManifest => {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new StoreError({
      message: `The manifest could not be read: ${describeCause(error)}`,
      operation: "manifest",
    });
  }
  if (!isRecord(raw)) {
    throw new StoreError({
      message: "The manifest is not a JSON object.",
      operation: "manifest",
    });
  }
  return {
    version: numberField(raw["version"], MANIFEST_VERSION),
    generation: numberField(raw["generation"], 0),
    snapshotRevision: numberField(raw["snapshotRevision"], 0),
    snapshotChecksum: stringField(raw["snapshotChecksum"], ""),
    logOffset: numberField(raw["logOffset"], 0),
    writer: stringField(raw["writer"], ""),
    updatedAt: stringField(raw["updatedAt"], ""),
    imports: readImports(raw["imports"]),
  };
};
