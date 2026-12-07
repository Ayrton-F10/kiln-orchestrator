/**
 * The one-shot signal an owned server raises when it loses the store lock to
 * another server. The promise is handed to the caller; `report` is idempotent,
 * so a loss observed by both the heartbeat and a concurrent close is recorded
 * once.
 */

import { Deferred, Effect, FiberId } from "effect";
import { serverRuntime } from "./runtime.js";
import type { ServerLost } from "./bootstrap-types.js";

/** A loss signal, settled at most once. */
export interface LossReporter {
  readonly promise: Promise<ServerLost>;
  readonly report: (message: string) => void;
}

export const makeLossReporter = (): LossReporter => {
  const deferred = Deferred.unsafeMake<ServerLost>(FiberId.none);
  let reported = false;
  return {
    promise: serverRuntime.runPromise(Deferred.await(deferred)),
    report: (message) => {
      if (reported) {
        return;
      }
      reported = true;
      Deferred.unsafeDone(deferred, Effect.succeed({ message }));
    },
  };
};
