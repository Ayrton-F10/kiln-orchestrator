import { join } from "node:path";
import type {
  AgentStreamEvent,
  CapturedRunDiff,
} from "../kiln/adapters/run.js";

import type { DashboardRegistry } from "./registry-types.js";
import { removeRunDiff, storeRunDiff } from "./run-diff-store.js";
import { makeRun, now } from "./run-factory.js";
import { runLogFilename } from "./run-log-path.js";
import type { DashboardRun, RunMeta } from "./types.js";

const ensureRun = (
  registry: DashboardRegistry,
  request: { runId: string; label: string; meta?: RunMeta },
): DashboardRun => {
  const { runId, label, meta } = request;
  const previous = registry.runs.get(runId);
  if (
    previous === undefined ||
    (meta !== undefined && previous.status !== "running")
  ) {
    const entry = makeRun(runId, label, { meta });
    if (previous !== undefined) {
      entry.events.push(...previous.events);
      entry.checkpoint = previous.checkpoint;
    }
    registry.runs.set(runId, entry);
    registry.publish({
      type: "run_started",
      runId,
      timestamp: entry.startedAt,
    });
    return entry;
  }
  if (meta !== undefined) {
    previous.meta = meta;
  }
  return previous;
};

const streamEvent = (
  registry: DashboardRegistry,
  runId: string,
  event: AgentStreamEvent,
): void => {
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
    workspaceName: entry?.workspaceName,
    event,
    timestamp: event.timestamp,
  });
};

/** Attach a run's agent stream and diffs to the dashboard registry. */
export const makeLoggingBridge = (
  registry: DashboardRegistry,
  request: { runId: string; label: string; meta?: RunMeta },
) => {
  const { runId } = request;
  const previous = registry.runs.get(runId);
  const attempt = ensureRun(registry, request);
  let priorDiff = attempt.recordedDiff ?? previous?.recordedDiff;
  return {
    type: "file" as const,
    path: join(registry.cwd, ".sandcastle", "logs", runLogFilename(runId)),
    onRunDiff: (diff: CapturedRunDiff) => {
      if (
        attempt === undefined ||
        registry.runs.get(runId) !== attempt ||
        registry.shutdownSignal.aborted
      ) {
        return Promise.resolve();
      }
      return storeRunDiff(registry.cwd, diff).then((recorded) => {
        if (
          registry.runs.get(runId) !== attempt ||
          registry.shutdownSignal.aborted
        ) {
          return removeRunDiff(registry.cwd, recorded);
        }
        attempt.recordedDiff = recorded;
        registry.publish({ type: "run_diff_updated", runId, timestamp: now() });
        if (registry.flush()) {
          return removeRunDiff(registry.cwd, priorDiff).then(() => {
            priorDiff = recorded;
            return undefined;
          });
        }
        return undefined;
      });
    },
    onAgentStreamEvent: (event: AgentStreamEvent) => {
      streamEvent(registry, runId, event);
    },
  };
};
