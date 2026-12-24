import type { Effect } from "effect";
import type { OrchestrateError } from "../config.js";
import type { PrAgentReviewRequest } from "../pr-agent-paths.js";
import { runPrAgentReview } from "../pr-agent-review.js";
import type { PrAgentReviewResult } from "../pr-agent-review.js";
import type { CascadeGateway } from "./gateway.js";
import { blockedCascadeEnvNames } from "./sandbox.js";
import {
  cascadeLabel,
  cascadeSessionId,
  withCascadeRunKey,
} from "./run-key.js";

/** Run one PR-Agent review with a Cascade run key pinned to the review role. */
export const runPrAgentReviewWithCascade = (params: {
  readonly gateway: CascadeGateway;
  readonly orchestrationId: string;
  readonly taskKey: string;
  readonly request: PrAgentReviewRequest;
}): Effect.Effect<PrAgentReviewResult, OrchestrateError> => {
  const ids = {
    orchestrationId: params.orchestrationId,
    taskKey: params.taskKey,
    role: "review" as const,
  };
  return withCascadeRunKey(
    params.gateway,
    {
      role: "review",
      sessionId: cascadeSessionId(ids),
      label: cascadeLabel(ids),
    },
    (runKey) =>
      runPrAgentReview(params.request, {
        env: params.gateway.prAgentEnv("review", runKey),
        omitEnvNames: blockedCascadeEnvNames,
      }),
  );
};
