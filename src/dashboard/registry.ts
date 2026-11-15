import { DateTime } from "effect";
import type { ServerResponse } from "node:http";
import { join } from "node:path";
import type { LoggingOption } from "../run.js";
import type { DashboardEvent, DashboardRun } from "./types.js";

export interface DashboardRegistry {
  readonly cwd: string;
  readonly runs: Map<string, DashboardRun>;
  readonly clients: Set<ServerResponse>;
  readonly history: DashboardEvent[];
  readonly publish: (event: DashboardEvent) => void;
  readonly createLoggingBridge: (
    runId: string,
    label: string,
    workspaceName?: string,
  ) => Extract<LoggingOption, { type: "file" }>;
}

export const now = (): Date => DateTime.toDate(DateTime.unsafeNow());

export const makeRun = (
  runId: string,
  label: string,
  options: { abortController?: AbortController; workspaceName?: string } = {},
): DashboardRun => ({
  runId,
  label,
  workspaceName: options.workspaceName,
  status: "running",
  iteration: 0,
  startedAt: now(),
  abortController: options.abortController ?? new AbortController(),
  latestChanges: [],
  events: [],
});

const makeLoggingBridge = (
  registry: DashboardRegistry,
  request: { runId: string; label: string; workspaceName?: string },
): Extract<LoggingOption, { type: "file" }> => {
  const { runId, label, workspaceName } = request;
  if (!registry.runs.has(runId)) {
    const entry = makeRun(runId, label, { workspaceName });
    registry.runs.set(runId, entry);
    registry.publish({
      type: "run_started",
      runId,
      workspaceName,
      timestamp: entry.startedAt,
    });
  }
  return {
    type: "file",
    path: join(registry.cwd, ".sandcastle", "logs", `${runId}.log`),
    onAgentStreamEvent: (event) => {
      const entry = registry.runs.get(runId);
      if (entry !== undefined) {
        entry.events.push(event);
        if (entry.events.length > 2000) {
          entry.events.shift();
        }
        entry.iteration = event.iteration;
      }
      registry.publish({
        type: "agent",
        runId,
        workspaceName: entry?.workspaceName ?? workspaceName,
        event,
        timestamp: event.timestamp,
      });
    },
  };
};

export const createRegistry = (cwd: string): DashboardRegistry => {
  const runs = new Map<string, DashboardRun>();
  const clients = new Set<ServerResponse>();
  const history: DashboardEvent[] = [];
  const publish = (event: DashboardEvent): void => {
    history.push(event);
    if (history.length > 2000) {
      history.shift();
    }
    const payload = `data: ${JSON.stringify(event)}\n\n`;
    for (const client of clients) {
      client.write(payload);
    }
  };
  const registry: DashboardRegistry = {
    cwd,
    runs,
    clients,
    history,
    publish,
    createLoggingBridge: (runId, label, workspaceName) =>
      makeLoggingBridge(registry, { runId, label, workspaceName }),
  };
  return registry;
};
