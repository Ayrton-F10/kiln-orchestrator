/**
 * The public types of the local Kiln server bootstrap. Kept separate from the
 * orchestration so no Effect type reaches the published `.d.ts` surface.
 */

import type { DashboardServerError } from "../../dashboard/server-transport.js";
import type { Server } from "node:http";
import type { ServerBootstrapError } from "./errors.js";
import type { LossReporter } from "./bootstrap-loss.js";
import type { HealthProbe, WorkspaceStore } from "./lifecycle.js";
import type { JobWorkerSpawner } from "./job-service-types.js";

/** Every failure that can stop the bootstrap from owning a server. */
export type StartError = ServerBootstrapError | DashboardServerError;

/** Options for `startServer`. */
export interface StartServerOptions {
  /** Workspace root the server serves and imports legacy state from. */
  readonly cwd: string;
  /** Port to listen on, or zero (the default) for an ephemeral port. */
  readonly port?: number;
  /** Server version reported by health; defaults to the package version. */
  readonly version?: string;
  /** Store directory name; defaults to the encoded workspace root. */
  readonly workspaceId?: string;
  /** Data root override for the store and lock; defaults to the XDG data home. */
  readonly dataHome?: string;
  /** Home directory used when no data root is given. */
  readonly home?: string;
  /** Snapshot after this many appends. */
  readonly snapshotEvery?: number;
  /** Enable the dsh dashboard bridge with this server-only token. */
  readonly dshBridgeToken?: string;
  /** Override automatic version control detection for the workspace. */
  readonly vcs?: "git" | "jj";
  /** Heartbeat age after which a lock is taken over. */
  readonly staleMs?: number;
  /** How often to refresh the lock heartbeat. */
  readonly heartbeatMs?: number;
  /** How long a job's workspace lease stays valid without a heartbeat. */
  readonly leaseTtlMs?: number;
  /** How long an aborted worker gets before SIGKILL. */
  readonly killGraceMs?: number;
  /** Wall-clock bound for one job before its worker group is killed. */
  readonly jobTimeoutMs?: number;
  /** Attempts per job, including the first, before it is dead-lettered. */
  readonly maxAttempts?: number;
  /** First retry delay; each retry doubles it. */
  readonly retryBaseMs?: number;
  /** Upper bound on a retry delay. */
  readonly retryMaxMs?: number;
  /** How often the supervisor looks for expired leases and orphans. */
  readonly reaperIntervalMs?: number;
  /**
   * Idle interval before a job's SSE stream writes a keep-alive comment.
   * Defaults to 15s, below the 300s body timeout of Node's HTTP client.
   */
  readonly jobEventKeepAliveMs?: number;
  /** Store writer identity; defaults to a per-process name. */
  readonly writer?: string;
  /** Health probe used to decide whether a discovered server is live. */
  readonly healthProbe?: HealthProbe;
  /** Override how job workers are started; defaults to re-executing the CLI. */
  readonly jobSpawner?: JobWorkerSpawner;
}

/** The inputs of one owned server start, shared by its two halves. */
export interface OwnedStart {
  readonly options: StartServerOptions;
  readonly server: Server;
  readonly port: number;
  readonly directory: string;
  readonly dataHome: string;
  readonly workspaceId: string;
  readonly version: string;
  readonly generation: number;
  readonly token: string;
  readonly lost: LossReporter;
}

/** Set when an owned server loses its store to another server. */
export interface ServerLost {
  /** Human-readable reason the server stopped owning the store. */
  readonly message: string;
}

/** A running (or reused) local Kiln server. */
export interface KilnServer {
  /** Base URL clients use to reach the server. */
  readonly url: string;
  /** The server process id reported by health. */
  readonly pid: number;
  /** The server version. */
  readonly version: string;
  /** Monotonic start generation, shared with the discovery entry. */
  readonly generation: number;
  /** True when an existing live server was reused instead of started. */
  readonly reused: boolean;
  /** The workspace store directory, home of the lock file. */
  readonly directory: string;
  /** The opened store when this process owns it; undefined when reused. */
  readonly store: WorkspaceStore | undefined;
  /**
   * Resolves when this process loses the store to another server — its lock
   * was taken over — so the server closes rather than serve a store it no
   * longer owns. It stays pending while this process owns the store, and never
   * resolves for a reused server this process does not own.
   */
  readonly lost: Promise<ServerLost>;
  /** Stop the server, release the lock and clear the discovery entry. */
  readonly close: () => Promise<void>;
}

export type { LossReporter } from "./bootstrap-loss.js";
