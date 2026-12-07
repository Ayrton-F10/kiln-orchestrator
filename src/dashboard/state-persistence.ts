import { emptyPersistedState } from "./state-format.js";
import type { PersistedState } from "./state-format.js";

export type { PersistedState } from "./state-format.js";

/** A persisted dashboard state together with the markers a read may surface. */
export interface PersistedDashboardState {
  /** The durable state. */
  readonly state: PersistedState;
  /** A read problem to surface in the dashboard, if any. */
  readonly stateError: string | undefined;
  /** Set when the state could not be preserved, so writes are refused. */
  readonly stateReadOnly: boolean;
  /** An opaque revision used to detect another writer, if the backend has one. */
  readonly revision: string | undefined;
}

/**
 * Where a live registry loads and saves its dashboard state.
 *
 * The embedded dashboard and the local Kiln server both provide one. It is
 * synchronous because the registry's debounced flush is synchronous and the
 * SQLite-backed implementation uses `node:sqlite`'s synchronous API.
 */
export interface DashboardStatePersistence {
  /** Open or prepare the backend for a workspace before its registry loads. */
  readonly prepare?: (cwd: string) => Promise<void>;
  /** Read one workspace's durable state. */
  readonly load: (cwd: string) => PersistedDashboardState;
  /** Replace one workspace's durable state. */
  readonly save: (cwd: string, state: PersistedState) => void;
  /** The current revision of one workspace's state. */
  readonly revision: (cwd: string) => string | undefined;
  /** Close any files the backend owns. */
  readonly close?: () => Promise<void>;
}

/**
 * A process-local persistence for a dashboard started without a store.
 *
 * It is used by the dashboard's internal Effect entry point when a caller does
 * not inject a durable backend. Production entry points always inject SQLite,
 * so this only keeps direct library use working without touching a state file.
 */
export const createMemoryPersistence = (): DashboardStatePersistence => {
  const states = new Map<string, PersistedState>();
  const revision = (cwd: string): string | undefined => {
    const state = states.get(cwd);
    return state === undefined || state.generation <= 0
      ? undefined
      : String(state.generation);
  };
  return {
    load: (cwd) => ({
      state: states.get(cwd) ?? emptyPersistedState(),
      stateError: undefined,
      stateReadOnly: false,
      revision: revision(cwd),
    }),
    save: (cwd, state) => {
      states.set(cwd, state);
    },
    revision,
  };
};
