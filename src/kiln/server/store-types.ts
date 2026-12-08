import type { JjChangeInfo } from "../../JjWorkspaceManager.js";
import type { DashboardLaunch } from "../../dashboard/registry-types.js";
import type { JobStore } from "./job-types.js";
import { emptyPersistedState } from "../../dashboard/state-format.js";
import type { PersistedState } from "../../dashboard/state-format.js";
import type { PersistedDashboardState } from "../../dashboard/state-persistence.js";
import type {
  DashboardEvent,
  OrchestrationHistory,
  OrchestrationPlan,
} from "../../dashboard/types.js";

/** Bumped when the manifest's shape changes in a way readers must know about. */
export const MANIFEST_VERSION = 1;

/** The store's source-of-truth metadata, kept next to the log and snapshot. */
export interface StoreManifest {
  /** Manifest schema version. */
  readonly version: number;
  /** Events ever appended, folded into the snapshot plus the replayed tail. */
  readonly generation: number;
  /** The generation the snapshot captured, or 0 when there is no snapshot. */
  readonly snapshotRevision: number;
  /** sha256 of the snapshot's bytes, or "" when there is no snapshot. */
  readonly snapshotChecksum: string;
  /** Complete log lines folded into the snapshot, or 0 when there is none. */
  readonly logOffset: number;
  /** The identity of the process that wrote the store. */
  readonly writer: string;
  /** When the manifest was last written, as an ISO string. */
  readonly updatedAt: string;
  /** Import-once markers: a marker name to the time it ran. */
  readonly imports: Readonly<Record<string, string>>;
}

/** One run as it is stored. The dashboard decodes it on load. */
export type StoredRun = Record<string, unknown>;

/** A run, plan, tag, launch or graph change, under a `kind` discriminator. */
export type StoreStateEvent =
  | { readonly kind: "run"; readonly run: StoredRun }
  | { readonly kind: "plan"; readonly plan: OrchestrationPlan }
  | {
      readonly kind: "orchestration_history";
      readonly entry: OrchestrationHistory;
    }
  | {
      readonly kind: "launch";
      readonly id: string;
      readonly launch: DashboardLaunch;
    }
  | { readonly kind: "graph"; readonly graph: readonly JjChangeInfo[] }
  | {
      readonly kind: "active_orchestration";
      readonly id: string;
      readonly owner: unknown;
    };

/**
 * One line of the event log: a `DashboardEvent` exactly as the dashboard
 * publishes it, or a `StoreStateEvent` carrying a state change.
 */
export type StoreEvent = DashboardEvent | StoreStateEvent;

/** One workspace's recovered state, snapshot and log tail folded together. */
export interface StoreState extends PersistedState {
  /** The last read problem, surfaced in the dashboard, if any. */
  readonly stateError: string | undefined;
  /** Set when a corrupt snapshot could not be preserved, so snapshots are refused. */
  readonly stateReadOnly: boolean;
}

/** Options for opening one workspace's store. */
export interface WorkspaceStoreOptions {
  /** Workspace id used as the store directory's name. */
  readonly workspaceId: string;
  /** The identity of the process writing the store. */
  readonly writer: string;
  /** Data root override; defaults to the XDG data home. */
  readonly dataHome?: string;
  /** Home directory used when no data root is given. */
  readonly home?: string;
  /** Snapshot after this many appends. Defaults to 64. */
  readonly snapshotEvery?: number;
}

/** A durable, single-writer store for one workspace. */
export interface WorkspaceStore {
  /** The store's directory on disk. */
  readonly directory: string;
  /** The recovered state, updated by every append. */
  readonly state: StoreState;
  /** The current manifest, derived from the database. */
  readonly manifest: StoreManifest;
  /** The coordination tables: jobs, leases, attempts, events and incidents. */
  readonly jobs: JobStore;
  /** Append one event, durably, and fold it into the stored state. */
  readonly append: (event: StoreEvent) => Promise<void>;
  /** Fold and persist a batch in one write; used by the legacy import. */
  readonly appendMany: (events: readonly StoreEvent[]) => Promise<void>;
  /** Checkpoint the WAL. Kept for callers that used to force a snapshot. */
  readonly snapshot: () => Promise<void>;
  /** Record an import-once marker in the store. */
  readonly markImported: (marker: string) => Promise<void>;
  /** Whether an import-once marker is set. */
  readonly hasImported: (marker: string) => boolean;
  /** Read the dashboard state the live registry loads. */
  readonly loadDashboardState: () => PersistedDashboardState;
  /** Replace the dashboard state the live registry saves. */
  readonly saveDashboardState: (state: PersistedState) => void;
  /** The revision a writer compares to detect another writer's state. */
  readonly revision: () => string | undefined;
  /** Write a consistent copy with `VACUUM INTO`; the destination must be new. */
  readonly backup: (destination: string) => Promise<void>;
  /** Close the database handle. Safe to call more than once. */
  readonly close: () => Promise<void>;
}

/** A JSON object, the shape every record in the store is narrowed to. */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** An empty recovered state. */
export const emptyStoreState = (): StoreState => ({
  ...emptyPersistedState(),
  stateError: undefined,
  stateReadOnly: false,
});

/** An empty manifest for a store that has no snapshot yet. */
export const emptyManifest = (
  writer: string,
  generation: number,
  updatedAt: string,
): StoreManifest => ({
  version: MANIFEST_VERSION,
  generation,
  snapshotRevision: 0,
  snapshotChecksum: "",
  logOffset: 0,
  writer,
  updatedAt,
  imports: {},
});
