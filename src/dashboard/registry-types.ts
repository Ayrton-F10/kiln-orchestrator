import type { ServerResponse } from "node:http";
import type { LoggingOption } from "../kiln/adapters/run.js";

import type { OrchestrateFlags } from "../orchestrate/config.js";

import type { createDisplayIds } from "./display-ids.js";
import type { DashboardOwner } from "./orchestration-recovery.js";
import type {
  DashboardEvent,
  DashboardRun,
  OrchestrationHistory,
  OrchestrationPlan,
  RunMeta,
} from "./types.js";
import type { JjChangeInfo } from "../kiln/jj/service.js";

export interface DashboardLaunch {
  readonly taskFile: string;
  readonly name?: string;
  readonly flags: OrchestrateFlags;
}

export interface DashboardRegistry {
  readonly activeOrchestrations: Map<string, DashboardOwner>;
  readonly launches: Map<string, DashboardLaunch>;
  readonly displayIds: ReturnType<typeof createDisplayIds>;
  readonly cwd: string;
  /** The dashboard session that owns this registry. */
  readonly sessionId: string;
  /** The generation this registry last loaded or wrote. */
  stateGeneration: number;
  /** The file revision this registry last loaded or wrote. */
  stateRevision: string | undefined;
  /** The last state read/write problem, surfaced in the dashboard. */
  stateError: string | undefined;
  /** Set when a corrupt state could not be preserved, so writes are refused. */
  stateReadOnly: boolean;
  readonly runs: Map<string, DashboardRun>;
  readonly plans: Map<string, OrchestrationPlan>;
  readonly orchestrationHistory: Map<string, OrchestrationHistory>;
  readonly clients: Set<ServerResponse>;
  readonly history: DashboardEvent[];
  readonly graph: JjChangeInfo[];
  readonly publish: (event: DashboardEvent) => void;
  readonly flush: (force?: boolean) => boolean;
  readonly shutdown: () => void;
  readonly shutdownSignal: AbortSignal;
  readonly createLoggingBridge: (
    runId: string,
    label: string,
    meta: RunMeta,
  ) => Extract<LoggingOption, { type: "file" }>;
  readonly createStandaloneBridge: (
    runId: string,
    label: string,
  ) => Extract<LoggingOption, { type: "file" }>;
  readonly declarePlan: (plan: OrchestrationPlan) => void;
  readonly blockTask: (orchestrationId: string, taskKey: string) => void;
}
