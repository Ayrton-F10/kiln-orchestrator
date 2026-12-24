/** The sandbox half of `kiln doctor`: what the agent finds inside a real sandbox. */

import type { FileSystem } from "@effect/platform";
import { Data, Effect } from "effect";

import { shellEscape } from "./kiln/adapters/run.js";
import {
  resolveEnv,
  mergeProviderEnv,
} from "./kiln/adapters/hostEnvironment.js";
import { sandboxProviderTag, startSandbox } from "./kiln/adapters/sandbox.js";
import type {
  ExecResult,
  StartSandboxError,
  StartSandboxResult,
} from "./kiln/adapters/sandbox.js";

import {
  makeAgentProvider,
  makeCascadeSandboxProvider,
} from "./orchestrate/providers.js";
import { piAuthCheck } from "./doctorCatalog.js";
import type { CommandRunner } from "./doctorCatalog.js";
import { provisionSandbox } from "./doctorProvisioner.js";
import { cascadeSandboxCheck, isImageProvider } from "./doctorReport.js";
import type { DoctorCheck, DoctorContext } from "./doctorReport.js";

type ExecInSandbox = (command: string) => Effect.Effect<ExecResult>;

class DoctorSetupError extends Data.TaggedError("DoctorSetupError") {}

/** The cli check: the agent's executable must be on the sandbox's PATH. */
const cliCheck = (
  context: DoctorContext,
  exec: ExecInSandbox,
): Effect.Effect<DoctorCheck> =>
  Effect.gen(function* () {
    const { agent, sandbox } = context.setup;
    const title = `${agent.label} CLI in the sandbox`;
    const result = yield* exec(
      `command -v ${shellEscape(agent.hostCli.command)}`,
    );
    if (result.exitCode === 0) {
      return {
        title,
        status: "ok",
        detail: `\`${agent.hostCli.command}\` is on the sandbox's PATH.`,
      };
    }
    return {
      title,
      status: "fail",
      detail: `\`${agent.hostCli.command}\` isn't on the sandbox's PATH.`,
      hint: isImageProvider(sandbox)
        ? `Rebuild the image with \`kiln ${sandbox} build-image\`.`
        : undefined,
    };
  });

/** The catalog check: pi's private home has no catalog until we copy one. */
const catalogCheck = (
  context: DoctorContext,
  exec: ExecInSandbox,
): Effect.Effect<DoctorCheck | undefined> =>
  Effect.gen(function* () {
    if (context.setup.agent.name !== "pi" || context.catalog === undefined) {
      return undefined;
    }
    const result = yield* exec(`test -f "$HOME/.pi/agent/models.json"`);
    if (result.exitCode === 0) {
      return {
        title: "pi catalog in the sandbox",
        status: "ok",
        detail: "The host's pi catalog is in the sandbox's pi config dir.",
      };
    }
    return {
      title: "pi catalog in the sandbox",
      status: "fail",
      detail: "The host's pi catalog isn't in the sandbox.",
      hint: "A sandbox gets a private home, so pi has no catalog until Sandcastle copies it in.",
    };
  });

/**
 * The credential check: the key reaches the sandbox when any one of the
 * vars that can carry it is set there.
 */
const credentialCheck = (
  context: DoctorContext,
  exec: ExecInSandbox,
): Effect.Effect<DoctorCheck | undefined> =>
  Effect.gen(function* () {
    const { vars } = context.credential;
    if (vars.length === 0) {
      return undefined;
    }
    const reached: string[] = [];
    for (const name of vars) {
      const result = yield* exec(`printenv ${shellEscape(name)}`);
      if (result.exitCode === 0 && result.stdout.trim() !== "") {
        reached.push(name);
      }
    }
    if (reached.length > 0) {
      return {
        title: "agent credential in the sandbox",
        status: "ok",
        detail: `${reached.join(", ")} reached the sandbox.`,
      };
    }
    return {
      title: "agent credential in the sandbox",
      status: "fail",
      detail: `The credential didn't reach the sandbox (checked: ${vars.join(", ")}).`,
      hint: `Declare \`${vars[0]}=\` in \`.sandcastle/.env\` and set it in your environment.`,
    };
  });

/** Pi's own verdict from inside the sandbox. */
const piCheck = (
  context: DoctorContext,
  run: CommandRunner,
): Effect.Effect<DoctorCheck | undefined> =>
  context.setup.agent.name === "pi"
    ? piAuthCheck({ model: context.setup.model, inSandbox: true, run })
    : Effect.void.pipe(Effect.as(undefined));

/** A check that describes a sandbox that couldn't be started. */
const failedSandbox = (detail: string, hint: string): DoctorCheck => ({
  title: "sandbox",
  status: "fail",
  detail,
  hint,
});

/** A check that describes a sandbox the doctor intentionally didn't start. */
const skippedSandbox = (detail: string): DoctorCheck => ({
  title: "sandbox",
  status: "skip",
  detail,
});

/** The provider the run would use, or a finding when the host can't run it. */
const providerFor = (name: string, cascadeEnabled: boolean) =>
  Effect.gen(function* () {
    const provider = yield* Effect.try({
      try: () => makeCascadeSandboxProvider(name, cascadeEnabled),
      catch: () => new DoctorSetupError(),
    }).pipe(Effect.orElseSucceed(() => undefined));
    if (provider === undefined) {
      return yield* Effect.fail(
        failedSandbox(
          `This host can't run ${name}().`,
          "Fix the host, or pick another sandbox provider.",
        ),
      );
    }
    if (sandboxProviderTag(provider) === "isolated") {
      return yield* Effect.fail(
        skippedSandbox("The doctor doesn't start remote sandboxes."),
      );
    }
    return provider;
  });

/** Start the sandbox the run would use, on the project directory. */
const startDoctorSandbox = (
  context: DoctorContext,
  agent: ReturnType<typeof makeAgentProvider>,
): Effect.Effect<StartSandboxResult, DoctorCheck, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const { setup } = context;
    const { cwd } = setup;
    const provider = yield* providerFor(setup.sandbox, context.cascade.enabled);
    const resolvedEnv = yield* resolveEnv(cwd);
    const env = mergeProviderEnv({
      resolvedEnv,
      agentProviderEnv: agent.env,
      sandboxProviderEnv: provider.env,
    });
    const startEffect: Effect.Effect<StartSandboxResult, StartSandboxError> =
      sandboxProviderTag(provider) === "none"
        ? startSandbox({
            provider,
            hostRepoDir: cwd,
            env,
            worktreeOrRepoPath: cwd,
          })
        : startSandbox({
            provider,
            hostRepoDir: cwd,
            env,
            worktreeOrRepoPath: cwd,
            // The doctor only reads inside the sandbox, so the git control
            // files need no protection.
            gitMounts: [],
            protectGit: false,
            repoDir: "/home/agent/workspace",
          });
    const started = yield* Effect.either(startEffect);
    if (started._tag === "Left") {
      return yield* Effect.fail(
        failedSandbox(
          `The ${setup.sandbox} sandbox didn't start: ${started.left.message}`,
          "Check the runtime and its image, then run the doctor again.",
        ),
      );
    }
    return started.right;
  });

/** The checks inside a started sandbox, closed again afterwards. */
const runChecksInSandbox = (
  context: DoctorContext,
  agent: ReturnType<typeof makeAgentProvider>,
  started: StartSandboxResult,
): Effect.Effect<DoctorCheck[]> => {
  const { handle, sandbox: service } = started;
  // A command that can't run at all is a result like any other: a failed
  // check, not a crashed doctor.
  const exec: ExecInSandbox = (command) =>
    service
      .exec(command)
      .pipe(
        Effect.catchAll((error) =>
          Effect.succeed({ stdout: "", stderr: error.message, exitCode: 1 }),
        ),
      );
  // Pi's own credential check runs here, in the sandbox, not on the host.
  const runInSandbox: CommandRunner = (command, args) =>
    exec([command, ...args.map((arg) => shellEscape(arg))].join(" "));
  return Effect.gen(function* () {
    try {
      // Prepare the sandbox exactly as a run does: the host's pi catalog is
      // copied into the sandbox's pi config dir. A failure is swallowed, but
      // surfaced first, so a later catalog failure isn't blamed on a missing
      // credential.
      const provisioning = yield* provisionSandbox({
        sandbox: service,
        agent,
        sandboxHomedir:
          "sandboxHomedir" in handle ? handle.sandboxHomedir : undefined,
      });
      return [
        ...(provisioning === undefined ? [] : [provisioning]),
        yield* cliCheck(context, exec),
        ...(yield* collectOptional([
          catalogCheck(context, exec),
          credentialCheck(context, exec),
          piCheck(context, runInSandbox),
        ])),
        ...(yield* cascadeSandboxCheck(context.cascade, exec)),
      ];
    } finally {
      yield* Effect.promise(() => handle.close()).pipe(
        Effect.orElseSucceed(() => undefined),
      );
    }
  });
};

/**
 * Run the agent's own commands inside a real sandbox on the project
 * directory, and report what they say.
 */
export const sandboxChecks = (
  context: DoctorContext,
): Effect.Effect<DoctorCheck[], never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const { setup } = context;
    const agent = yield* Effect.try({
      try: () => makeAgentProvider(setup.agent.name, setup.model),
      catch: () => new DoctorSetupError(),
    }).pipe(Effect.orElseSucceed(() => undefined));
    if (agent === undefined) {
      return [
        skippedSandbox(
          `The doctor doesn't know how to start the ${setup.agent.label} agent.`,
        ),
      ];
    }

    const started = yield* Effect.either(startDoctorSandbox(context, agent));
    if (started._tag === "Left") {
      return [started.left];
    }
    return yield* runChecksInSandbox(context, agent, started.right);
  });

/** Run the checks that don't apply to every agent, dropping the Nones. */
const collectOptional = (
  effects: readonly Effect.Effect<DoctorCheck | undefined>[],
): Effect.Effect<DoctorCheck[]> =>
  Effect.all(effects).pipe(
    Effect.map((checks) =>
      checks.filter((check): check is DoctorCheck => check !== undefined),
    ),
  );
