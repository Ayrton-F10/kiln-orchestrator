/**
 * The host half of `kiln doctor`: what the project declares, what the agent
 * needs, and what the host can run. These checks are cheap, so they run even
 * when the sandbox can't start.
 */

import { FileSystem } from "@effect/platform";
import { Effect } from "effect";
import { join } from "node:path";

import { getSandboxProvider } from "./kiln/adapters/projectCatalog.js";
import type { AgentEntry } from "./kiln/adapters/projectCatalog.js";

import { isOnHostPath } from "./kiln/adapters/hostEnvironment.js";
import { defaultImageName } from "./kiln/adapters/imageLifecycle.js";

import {
  piAuthCheck,
  piCatalogCheck,
  runHostCommand,
} from "./doctorCatalog.js";
import { isImageProvider } from "./doctorReport.js";
import type { DoctorCheck, DoctorContext } from "./doctorReport.js";
import { credentialCheck, declaredEnvCheck } from "./doctorEnv.js";
import { cascadeHostCheck } from "./orchestrate/cascade/doctor.js";

/** The project's `.sandcastle/` directory, and what it says. */
const projectCheck = (params: {
  readonly cwd: string;
  readonly setup: DoctorContext["setup"];
}): Effect.Effect<DoctorCheck, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const exists = yield* fs
      .exists(join(params.cwd, ".sandcastle"))
      .pipe(Effect.orElseSucceed(() => false));
    if (!exists) {
      return {
        title: "project",
        status: "fail" as const,
        detail: `No .sandcastle/ directory in ${params.cwd}.`,
        hint: "Run `kiln init` in this directory first.",
      };
    }
    const { agent, model, sandbox } = params.setup;
    return {
      title: "project",
      status: "ok" as const,
      detail: `${agent.label} · ${model} · ${sandbox} sandbox`,
    };
  });

/**
 * The agent's CLI on the host. A native provider runs the host's own CLI, so
 * a missing one fails the first run; an image-based provider brings its own.
 */
const agentCliCheck = (params: {
  readonly agent: AgentEntry;
  readonly sandbox: string;
}): Effect.Effect<DoctorCheck, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const { agent, sandbox } = params;
    const title = `${agent.label} CLI`;
    if (isImageProvider(sandbox)) {
      return {
        title,
        status: "skip" as const,
        detail: "The sandbox image provides it.",
      };
    }
    if (sandbox === "no-sandbox") {
      return {
        title,
        status: "skip" as const,
        detail: "no-sandbox runs the agent on the host.",
      };
    }
    const found = yield* isOnHostPath(agent.hostCli.command);
    if (found) {
      return {
        title,
        status: "ok" as const,
        detail: `\`${agent.hostCli.command}\` is on your PATH.`,
      };
    }
    return {
      title,
      status: "fail" as const,
      detail: `\`${agent.hostCli.command}\` isn't on your PATH, and ${sandbox}() runs the host's own ${agent.label} CLI.`,
      hint:
        agent.hostCli.install === ""
          ? undefined
          : `Install it with: ${agent.hostCli.install}`,
    };
  });

/** The native provider's construction check, or the missing reason. */
const nativeRuntime = (name: string): DoctorCheck | undefined => {
  const preflight = getSandboxProvider(name)?.preflight;
  if (preflight === undefined) {
    return undefined;
  }
  try {
    preflight();
    return {
      title: `${name} sandbox`,
      status: "ok",
      detail: `${name === "bwrap" ? "Bubblewrap" : "Seatbelt"} is usable on this host.`,
    };
  } catch (error) {
    return {
      title: `${name} sandbox`,
      status: "fail",
      detail: error instanceof Error ? error.message : String(error),
    };
  }
};

/** The image provider's runtime: the CLI, and the image it starts. */
const imageRuntime = (
  name: string,
  cwd: string,
): Effect.Effect<DoctorCheck, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const title = `${name} sandbox`;
    const found = yield* isOnHostPath(name);
    if (!found) {
      return {
        title,
        status: "fail" as const,
        detail: `\`${name}\` isn't on your PATH.`,
        hint: `Install ${name}, or pick another sandbox provider.`,
      };
    }
    const imageName = defaultImageName(cwd);
    const inspected = yield* runHostCommand(name, [
      "image",
      "inspect",
      imageName,
    ]);
    if (inspected.exitCode !== 0) {
      return {
        title,
        status: "fail" as const,
        detail: `The image \`${imageName}\` isn't built.`,
        hint: `Build it with \`kiln ${name} build-image\`.`,
      };
    }
    return {
      title,
      status: "ok" as const,
      detail: `\`${name}\` is on your PATH and the image \`${imageName}\` is built.`,
    };
  });

/** The sandbox runtime: a native tool, an image provider, or nothing. */
const sandboxRuntimeCheck = (params: {
  readonly cwd: string;
  readonly sandbox: string;
}): Effect.Effect<DoctorCheck, never, FileSystem.FileSystem> => {
  const { cwd, sandbox } = params;
  if (sandbox === "no-sandbox") {
    return Effect.succeed({
      title: `${sandbox} sandbox`,
      status: "skip" as const,
      detail: "no-sandbox runs the agent on the host, with no isolation.",
    });
  }
  const native = nativeRuntime(sandbox);
  if (native !== undefined) {
    return Effect.succeed(native);
  }
  if (isImageProvider(sandbox)) {
    return imageRuntime(sandbox, cwd);
  }
  return Effect.succeed({
    title: `${sandbox} sandbox`,
    status: "fail" as const,
    detail: `Unknown sandbox provider "${sandbox}".`,
  });
};

/**
 * The host checks, in order: the project, the tools it needs, the credentials
 * it declares, and pi's own view of the model.
 */
export const hostChecks = (
  context: DoctorContext,
): Effect.Effect<DoctorCheck[], never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const { setup, declared, catalog, credential } = context;
    return [
      yield* projectCheck({ cwd: setup.cwd, setup }),
      yield* agentCliCheck({ agent: setup.agent, sandbox: setup.sandbox }),
      yield* sandboxRuntimeCheck({ cwd: setup.cwd, sandbox: setup.sandbox }),
      declaredEnvCheck({
        declared,
        gatewayEnabled: context.cascade.enabled,
      }),
      credentialCheck({ required: credential, declared }),
      piCatalogCheck({ agent: setup.agent, model: setup.model, catalog }),
      ...(yield* piHostChecks(context)),
      ...(yield* cascadeHostCheck(context.cascade)),
    ];
  });

/** Pi's own credential check on the host, when pi is installed. */
const piHostChecks = (
  context: DoctorContext,
): Effect.Effect<DoctorCheck[], never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const { setup } = context;
    if (setup.agent.name !== "pi" || setup.model === "") {
      return [];
    }
    const piOnPath = yield* isOnHostPath("pi");
    return piOnPath
      ? [
          yield* piAuthCheck({
            model: setup.model,
            inSandbox: false,
            run: runHostCommand,
          }),
        ]
      : [];
  });
