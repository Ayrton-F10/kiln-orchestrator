import { Effect } from "effect";
import { ownerStopped } from "./orchestration-recovery.js";
import { loadState } from "./registry-state.js";
import type { DashboardStatePersistence } from "./state-persistence.js";

/** Load the persisted state and decide which orchestrations are gone. */
export const loadForRecovery = (
  cwd: string,
  persistence: DashboardStatePersistence,
) => {
  const inspect = () =>
    Effect.gen(function* () {
      const state = loadState(cwd, persistence);
      const revision = state.stateRevision;
      const stopped = new Set<string>();
      const probed = new Map<string, boolean>();
      for (const [id, owner] of state.activeOrchestrations) {
        let isStopped = probed.get(owner.sessionId);
        if (isStopped === undefined) {
          isStopped = yield* ownerStopped(owner);
          probed.set(owner.sessionId, isStopped);
        }
        if (isStopped) {
          stopped.add(id);
        }
      }
      for (const run of state.runs) {
        const id = run.meta?.orchestrationId;
        if (
          id !== undefined &&
          run.status === "running" &&
          !state.activeOrchestrations.has(id)
        ) {
          stopped.add(id);
        }
      }
      return { state, stopped, revision };
    });
  return Effect.gen(function* () {
    let result = yield* inspect();
    // A live owner can flush its terminal state while its listener is closing.
    if (
      result.stopped.size > 0 &&
      result.revision !== persistence.revision(cwd)
    ) {
      result = yield* inspect();
      if (result.revision !== persistence.revision(cwd)) {
        return {
          state: loadState(cwd, persistence),
          stopped: new Set<string>(),
        };
      }
    }
    return result;
  });
};
