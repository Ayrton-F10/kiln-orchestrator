import { Effect } from "effect";
import type { AgentProvider } from "../../AgentProvider.js";
import type { OrchestrateError } from "../config.js";
import type { CascadeRole } from "./config.js";
import type { CascadeGateway } from "./gateway.js";
import {
  cascadeLabel,
  cascadeSessionId,
  withCascadeRunKey,
} from "./run-key.js";

/**
 * Run a use site with the direct agent or with a run-scoped Cascade provider.
 * The invocation is created inside the effect, so a retry gets a new key.
 */
export const withCascadeAgent = <A, E>(params: {
  readonly gateway: CascadeGateway | undefined;
  readonly baseAgent: AgentProvider;
  readonly role: CascadeRole;
  readonly orchestrationId: string;
  readonly taskKey?: string;
  readonly use: (agent: AgentProvider) => Effect.Effect<A, E>;
}): Effect.Effect<A, E | OrchestrateError> => {
  const { gateway, baseAgent, role, orchestrationId, taskKey, use } = params;
  if (gateway === undefined) {
    return use(baseAgent);
  }
  const ids = {
    orchestrationId,
    role,
    ...(taskKey === undefined ? {} : { taskKey }),
  };
  return Effect.suspend(() =>
    withCascadeRunKey(
      gateway,
      {
        role,
        sessionId: cascadeSessionId(ids),
        label: cascadeLabel(ids),
      },
      (runKey) => use(gateway.openCodeProvider(baseAgent.name, role, runKey)),
    ),
  );
};
