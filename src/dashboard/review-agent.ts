import { Effect } from "effect";
import { readOrchestrateConfigFile } from "../orchestrate/config.js";
import { prAgentDoctor } from "../orchestrate/pr-agent.js";
import type { OrchestrateFlags } from "../orchestrate/index.js";
import { now } from "./run-factory.js";

/** Preflight results are expensive; refresh at most once a minute. */
const REVIEW_AGENT_CACHE_MS = 60_000;
type ReviewAgentStatus = Awaited<ReturnType<typeof prAgentDoctor>>;

let reviewAgentCache:
  | {
      readonly at: number;
      readonly cwd: string;
      readonly result: ReviewAgentStatus;
    }
  | undefined;

/** Report whether the configured review engine is usable, cached briefly. */
export const getReviewAgentStatus = (
  cwd?: string,
): Promise<ReviewAgentStatus> => {
  const key = cwd ?? process.cwd();
  const current = now().getTime();
  if (
    reviewAgentCache !== undefined &&
    reviewAgentCache.cwd === key &&
    current - reviewAgentCache.at < REVIEW_AGENT_CACHE_MS
  ) {
    return Promise.resolve(reviewAgentCache.result);
  }
  return prAgentDoctor({ cwd: key }).then((result) => {
    reviewAgentCache = { at: current, cwd: key, result };
    return result;
  });
};

/** Reject a launch when its review engine cannot run. */
export const checkReviewEngine = (
  cwd: string,
  reviewAgent?: OrchestrateFlags["reviewAgent"],
) =>
  Effect.gen(function* () {
    let engine = reviewAgent;
    if (engine === undefined) {
      const config = yield* readOrchestrateConfigFile(cwd).pipe(Effect.either);
      if (config._tag === "Left") {
        return { error: config.left.message };
      }
      engine = config.right?.reviewAgent;
    }
    if ((engine ?? "pr-agent") !== "pr-agent") {
      return undefined;
    }
    const status = yield* Effect.promise(() => getReviewAgentStatus(cwd));
    return status.available
      ? undefined
      : {
          error: "PR-Agent is not available",
          detail: status.output,
        };
  });
