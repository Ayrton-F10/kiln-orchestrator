import { randomUUID } from "node:crypto";
import { Effect } from "effect";
import { OrchestrateError } from "../config.js";
import { describeCascadeError } from "./config.js";
import type { CascadeRole } from "./config.js";
import type { CascadeGateway } from "./gateway.js";

export interface CascadeInvocation {
  readonly role: CascadeRole;
  readonly sessionId: string;
  readonly label: string;
  /** Cap this key's TTL below the configured role TTL. */
  readonly ttlSeconds?: number;
}

export interface MintedRunKey {
  readonly id: string;
  readonly secret: string;
  readonly profile: string;
  readonly sessionId: string;
  readonly expiresAt?: string;
}

const safeToken = (value: string): string =>
  value.replaceAll(/[^A-Za-z0-9._:]+/gu, "-");

/** Build a stable session ID for one agent invocation. */
export const cascadeSessionId = (params: {
  readonly orchestrationId: string;
  readonly taskKey?: string;
  readonly role: CascadeRole;
}): string =>
  [
    "kiln",
    safeToken(params.orchestrationId),
    safeToken(params.taskKey ?? params.role),
    params.role,
    randomUUID(),
  ].join(":");

export const cascadeLabel = (params: {
  readonly orchestrationId: string;
  readonly taskKey?: string;
  readonly role: CascadeRole;
}): string =>
  `kiln:${params.orchestrationId}:${params.taskKey ?? "workflow"}:${params.role}`;

/** Mint a run key, run the effect, and revoke it even on failure or abort. */
export const withCascadeRunKey = <A, E>(
  gateway: CascadeGateway,
  invocation: CascadeInvocation,
  use: (runKey: MintedRunKey) => Effect.Effect<A, E>,
): Effect.Effect<A, E | OrchestrateError> =>
  Effect.acquireUseRelease(
    gateway.mint(invocation).pipe(
      Effect.mapError(
        (error) =>
          new OrchestrateError({
            message: `Cascade run-key request failed: ${describeCascadeError(error)}`,
          }),
      ),
    ),
    use,
    (runKey) =>
      gateway.revoke(runKey.id).pipe(
        Effect.catchAll((error) =>
          Effect.logWarning(
            `Cascade run key ${runKey.id} was not revoked: ${describeCascadeError(error)}`,
          ),
        ),
        Effect.asVoid,
      ),
  );
