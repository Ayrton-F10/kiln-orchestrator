import { homedir } from "node:os";
import { join } from "node:path";
import { StoreError } from "./errors.js";

/** The append-only event log's file name. */
export const EVENTS_FILE = "events.jsonl";
/** The atomic state snapshot's file name. */
export const SNAPSHOT_FILE = "state.json";
/** The manifest's file name. */
export const MANIFEST_FILE = "manifest.json";

/** Where the store for one workspace lives. */
export interface StoreLocation {
  /** Workspace id used as the directory name. */
  readonly workspaceId: string;
  /** Data root; defaults to `$XDG_DATA_HOME` then `~/.local/share`. */
  readonly dataHome?: string;
  /** Home directory used when no data root is given. */
  readonly home?: string;
}

const WORKSPACE_ID = /^[A-Za-z0-9_-]+$/u;

/** `$XDG_DATA_HOME/kiln/server/workspaces/<id>/` (fallback `~/.local/share`). */
export const storeDirectory = (location: StoreLocation): string => {
  if (!WORKSPACE_ID.test(location.workspaceId)) {
    throw new StoreError({
      message: `The workspace id ${JSON.stringify(location.workspaceId)} is not a safe store directory name.`,
      operation: "path",
    });
  }
  const root =
    location.dataHome ?? join(location.home ?? homedir(), ".local", "share");
  return join(root, "kiln", "server", "workspaces", location.workspaceId);
};

/** The event log's path inside a store directory. */
export const eventsPath = (directory: string): string =>
  join(directory, EVENTS_FILE);

/** The snapshot's path inside a store directory. */
export const snapshotPath = (directory: string): string =>
  join(directory, SNAPSHOT_FILE);

/** The manifest's path inside a store directory. */
export const manifestPath = (directory: string): string =>
  join(directory, MANIFEST_FILE);
