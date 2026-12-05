/**
 * Running the supervisor's model inside the task's sandbox.
 *
 * The supervisor is a judgement call, not an agent with work to do: it gets the
 * prompt and a private `/tmp`, and the task's repository is beside it but never
 * its subject. Keeping the call in the sandbox means it inherits the run's own
 * provider configuration and leaves nothing on the host.
 */

import { stripVTControlCharacters } from "node:util";
import { Effect } from "effect";
import { SupervisionError } from "./kiln/supervision/errors.js";
import {
  defaultSupervisorModel,
  parseModel,
} from "./kiln/supervision/model.js";
import type { SupervisorModel } from "./kiln/supervision/model.js";
import { describeError, makeAgentProvider } from "./orchestrate/index.js";
import type { SandboxHandle } from "./OrchestrateServiceSandbox.js";

/** The supervisor must not wedge the run it is diagnosing. */
const SUPERVISOR_TIMEOUT_SECONDS = 300;

const modelId = (model: SupervisorModel): string =>
  model.variant === undefined ? model.model : `${model.model}#${model.variant}`;

const resolveModel = (params: {
  readonly supervisorModel: string;
  readonly workerModel: string;
}): SupervisorModel =>
  params.supervisorModel === ""
    ? defaultSupervisorModel(params.workerModel)
    : parseModel(params.supervisorModel);

const textOf = (
  provider: ReturnType<typeof makeAgentProvider>,
  stdout: string,
): string => {
  const parsed = stdout.split("\n").flatMap((line) => {
    try {
      return provider.parseStreamLine(line);
    } catch {
      return [];
    }
  });
  const text = parsed
    .flatMap((event) => (event.type === "text" ? [event.text] : []))
    .join("\n")
    .trim();
  return text === "" ? stripVTControlCharacters(stdout).trim() : text;
};

/** A model call that runs in the task's sandbox, with no repository work to do. */
export const runSupervisorInSandbox =
  (params: {
    readonly sandbox: SandboxHandle;
    readonly agentName: string;
    readonly supervisorModel: string;
    readonly workerModel: string;
  }) =>
  (prompt: string): Effect.Effect<string, SupervisionError> =>
    Effect.gen(function* () {
      const model = yield* Effect.try({
        try: () => resolveModel(params),
        catch: (cause) =>
          new SupervisionError({ message: describeError(cause) }),
      });
      const provider = yield* Effect.try({
        try: () => makeAgentProvider(params.agentName, modelId(model)),
        catch: (cause) =>
          new SupervisionError({ message: describeError(cause) }),
      });
      const command = provider.buildPrintCommand({
        prompt,
        dangerouslySkipPermissions: true,
      });
      // `timeout` is the bound the supervisor itself lacks: a model CLI that
      // never returns must fail the supervision, not the deliverable.
      const bounded = `timeout ${SUPERVISOR_TIMEOUT_SECONDS}s ${command.command}`;
      const result = yield* Effect.tryPromise({
        try: () =>
          params.sandbox.exec(bounded, {
            cwd: "/tmp",
            ...(command.stdin === undefined ? {} : { stdin: command.stdin }),
          }),
        catch: (cause) =>
          new SupervisionError({
            message: `The supervisor could not start: ${describeError(cause)}`,
          }),
      });
      if (result.exitCode !== 0) {
        return yield* new SupervisionError({
          message: `The supervisor model exited with ${result.exitCode}: ${(result.stderr || result.stdout).slice(-800)}`,
        });
      }
      return textOf(provider, result.stdout);
    });
