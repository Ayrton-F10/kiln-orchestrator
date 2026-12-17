/**
 * The doctor's sandbox preparation.
 *
 * The doctor must prepare a sandbox the same way a run does: the host's pi
 * catalog is copied into the sandbox's pi config dir before the checks look
 * for it. A failed preparation becomes a warning finding instead of a silent
 * gap — the config checks that follow should not be read as the cause of a
 * catalog that never arrived.
 */

import { Effect, Option, Ref } from "effect";
import type { AgentProvider } from "./kiln/adapters/run.js";
import type { SandboxService } from "./kiln/adapters/sandbox.js";

import type { DoctorCheck } from "./doctorReport.js";
import { prepareAgentConfigInSandbox } from "./kiln/provision/pi/agentSandboxConfig.js";

/** A caught failure, as one line the doctor can show. */
const describeFailure = (cause: unknown): string => {
  if (cause instanceof Error) {
    return cause.message;
  }
  if (typeof cause === "string") {
    return cause;
  }
  if (typeof cause === "object" && cause !== null) {
    const message: unknown = Reflect.get(cause, "message");
    if (typeof message === "string") {
      return message;
    }
  }
  return String(cause);
};

/** Prepare the sandbox as a run does, and report a failure as a warning. */
export const provisionSandbox = (params: {
  readonly sandbox: SandboxService;
  readonly agent: AgentProvider;
  readonly sandboxHomedir: string | undefined;
}): Effect.Effect<DoctorCheck | undefined> =>
  Effect.gen(function* () {
    const failure = yield* Ref.make(Option.none<unknown>());
    // A run treats a preparation failure as a warning and keeps going; the
    // catalog check below still verifies whether the catalog arrived.
    yield* prepareAgentConfigInSandbox({
      agent: params.agent,
      sandbox: params.sandbox,
      handle:
        params.sandboxHomedir === undefined
          ? undefined
          : { sandboxHomedir: params.sandboxHomedir },
    }).pipe(
      Effect.tapError((cause) => Ref.set(failure, Option.some(cause))),
      Effect.orElseSucceed(() => undefined),
    );
    const cause = yield* Ref.get(failure);
    if (Option.isNone(cause)) {
      return undefined;
    }
    return {
      title: "sandbox provisioning",
      status: "warn",
      detail: `The pi catalog could not be prepared: ${describeFailure(cause.value)}.`,
      hint: "The checks below may fail because the sandbox wasn't prepared.",
    };
  });
