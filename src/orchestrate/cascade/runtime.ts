import { Effect } from "effect";
import type { SandboxProvider } from "../../SandboxProvider.js";
import { OrchestrateError } from "../config.js";
import type { OrchestrateConfig } from "../config.js";
import { makeSandboxProvider } from "../providers.js";
import { describeCascadeError } from "./config.js";
import { createCascadeGateway } from "./gateway.js";
import type { CascadeGateway } from "./gateway.js";
import { filterCascadeSandboxEnv } from "./sandbox.js";

/** Build the Cascade gateway and run its preflight before any sandbox starts. */
export const openCascadeGateway = (
  config: OrchestrateConfig,
): Effect.Effect<CascadeGateway | undefined, OrchestrateError> => {
  const { cascade } = config;
  if (cascade === undefined) {
    return Effect.as(Effect.void, undefined);
  }
  return Effect.try({
    try: () =>
      createCascadeGateway({
        config: cascade,
        agent: config.agent,
        sandbox: config.sandbox,
      }),
    catch: (error) =>
      new OrchestrateError({ message: describeCascadeError(error) }),
  }).pipe(
    Effect.flatMap((gateway) =>
      gateway.preflight().pipe(
        Effect.as(gateway),
        Effect.mapError(
          (error) =>
            new OrchestrateError({ message: describeCascadeError(error) }),
        ),
      ),
    ),
  );
};

/** Build the configured sandbox provider, filtering provider keys in gateway mode. */
export const makeOrchestrationSandboxProvider = (
  config: OrchestrateConfig,
): SandboxProvider => {
  const cascadeEnabled = config.cascade !== undefined;
  const provider = makeSandboxProvider(config.sandbox, {
    packageCaches: config.packageCaches,
    cascade: cascadeEnabled,
  });
  return cascadeEnabled ? filterCascadeSandboxEnv(provider) : provider;
};
