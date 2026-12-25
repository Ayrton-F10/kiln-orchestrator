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
import * as Kiln from "@f10-io/kiln-supervision";
import {
  cascadeLabel,
  cascadeSessionId,
  describeError,
  makeAgentProvider,
  withCascadeRunKey,
} from "./orchestrate/index.js";
import type { CascadeGateway } from "./orchestrate/index.js";
import { shellEscape } from "./AgentProvider.js";
import type { AgentProvider } from "./AgentProvider.js";
import type { SandboxHandle } from "./OrchestrateServiceSandbox.js";

/** The supervisor must not wedge the run it is diagnosing. */
const SUPERVISOR_TIMEOUT_SECONDS = 300;

const modelId = (model: Kiln.SupervisorModel): string =>
  model.variant === undefined ? model.model : `${model.model}#${model.variant}`;

const resolveModel = (params: SupervisorParams): Kiln.SupervisorModel =>
  params.supervisorModel === ""
    ? Kiln.defaultSupervisorModel(params.workerModel)
    : Kiln.parseModel(params.supervisorModel);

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

const runSupervisorCommand = (
  sandbox: SandboxHandle,
  provider: AgentProvider,
  prompt: string,
): Effect.Effect<string, Kiln.SupervisionError> =>
  Effect.gen(function* () {
    const command = provider.buildPrintCommand({
      prompt,
      dangerouslySkipPermissions: true,
    });
    // The bound must work in every sandbox: macOS has no `timeout` command.
    // Poll the supervisor process and kill it when the bound expires.
    const timeoutScript = `
t=$1; shift
"$@" <&0 &
p=$!
n=0
while kill -0 "$p" 2>/dev/null; do
  if [ "$n" -ge $((t * 5)) ]; then
    kill -TERM "$p" 2>/dev/null
    wait "$p" 2>/dev/null
    exit 124
  fi
  sleep 0.2
  n=$((n + 1))
done
wait "$p"
exit $?
`;
    const bounded = `sh -c ${shellEscape(timeoutScript)} sh ${SUPERVISOR_TIMEOUT_SECONDS} ${command.command}`;
    const result = yield* Effect.tryPromise({
      try: () =>
        sandbox.exec(bounded, {
          cwd: "/tmp",
          ...(command.stdin === undefined ? {} : { stdin: command.stdin }),
        }),
      catch: (cause) =>
        new Kiln.SupervisionError({
          message: `The supervisor could not start: ${describeError(cause)}`,
        }),
    });
    if (result.exitCode !== 0) {
      return yield* new Kiln.SupervisionError({
        message: `The supervisor model exited with ${result.exitCode}: ${(result.stderr || result.stdout).slice(-800)}`,
      });
    }
    return textOf(provider, result.stdout);
  });

interface SupervisorParams {
  readonly sandbox: SandboxHandle;
  readonly agentName: string;
  readonly supervisorModel: string;
  readonly workerModel: string;
  readonly cascade: CascadeGateway | undefined;
  readonly orchestrationId: string;
  readonly taskKey: string;
}

const runDirectSupervisor = (
  params: SupervisorParams,
  prompt: string,
): Effect.Effect<string, Kiln.SupervisionError> =>
  Effect.gen(function* () {
    const provider = yield* Effect.try({
      try: () =>
        makeAgentProvider(params.agentName, modelId(resolveModel(params))),
      catch: (cause) =>
        new Kiln.SupervisionError({ message: describeError(cause) }),
    });
    return yield* runSupervisorCommand(params.sandbox, provider, prompt);
  });

const runCascadeSupervisor = (
  gateway: CascadeGateway,
  params: SupervisorParams,
  prompt: string,
): Effect.Effect<string, Kiln.SupervisionError> => {
  const ids = {
    orchestrationId: params.orchestrationId,
    taskKey: params.taskKey,
    role: "supervisor" as const,
  };
  return withCascadeRunKey(
    gateway,
    {
      role: "supervisor",
      sessionId: cascadeSessionId(ids),
      label: cascadeLabel(ids),
    },
    (runKey) =>
      runSupervisorCommand(
        params.sandbox,
        gateway.openCodeProvider(params.agentName, "supervisor", runKey),
        prompt,
      ),
  ).pipe(
    Effect.mapError(
      (error) => new Kiln.SupervisionError({ message: describeError(error) }),
    ),
  );
};

/** A model call that runs in the task's sandbox, with no repository work to do. */
export const runSupervisorInSandbox =
  (params: SupervisorParams) =>
  (prompt: string): Effect.Effect<string, Kiln.SupervisionError> =>
    params.cascade === undefined
      ? runDirectSupervisor(params, prompt)
      : runCascadeSupervisor(params.cascade, params, prompt);
