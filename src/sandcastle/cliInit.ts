import { Args, Command, Options } from "@effect/cli";
import { Effect, Option } from "effect";
import { Display } from "../Display.js";
import {
  getAgent,
  getIssueTracker,
  getSandboxProvider,
  initializeWorkspace,
} from "../InitService.js";
import type { InitializeWorkspaceOptions } from "../InitService.js";

import { InitError } from "../errors.js";

const directoryArg = Args.directory({ name: "directory" }).pipe(
  Args.withDescription("Directory to initialize (default: current directory)"),
  Args.optional,
);

const textOption = (name: string, description: string) =>
  Options.text(name).pipe(
    Options.withDescription(description),
    Options.optional,
  );

const initCommand = Command.make(
  "init",
  {
    directory: directoryArg,
    agent: textOption("agent", "Agent to use (e.g. claude-code)"),
    model: textOption("model", "Model to use for the agent"),
    sandbox: textOption(
      "sandbox",
      "Sandbox provider (bwrap, seatbelt, docker, podman)",
    ),
    template: textOption("template", "Template to scaffold"),
    issueTracker: textOption("issue-tracker", "Issue tracker to use"),
    imageName: textOption("image-name", "Image name for an image provider"),
    vcs: Options.choice("vcs", ["git", "jj"]).pipe(
      Options.withDescription(
        "Version control system (default: auto-detected)",
      ),
      Options.optional,
    ),
    reviewAgent: Options.choice("review-agent", ["builtin", "pr-agent"]).pipe(
      Options.withDescription("Review engine for orchestration"),
      Options.optional,
    ),
  },
  (flags) =>
    Effect.gen(function* () {
      const d = yield* Display;
      const cwd = Option.getOrElse(flags.directory, () => process.cwd());
      const options = yield* workspaceOptions(flags);
      const result = yield* initializeWorkspace(cwd, options);
      yield* d.status(`Init complete: ${result.mainFilename}`, "success");
      yield* d.text(`VCS: ${result.vcs}`);
    }),
);

const lookup = <T>(
  name: string | undefined,
  find: (value: string) => T | undefined,
  what: string,
): Effect.Effect<T | undefined, InitError> =>
  Effect.gen(function* () {
    if (name === undefined) {
      return undefined;
    }
    const found = find(name);
    if (found === undefined) {
      return yield* new InitError({ message: `Unknown ${what} "${name}".` });
    }
    return found;
  });

const workspaceOptions = (flags: {
  readonly agent: Option.Option<string>;
  readonly model: Option.Option<string>;
  readonly sandbox: Option.Option<string>;
  readonly template: Option.Option<string>;
  readonly issueTracker: Option.Option<string>;
  readonly imageName: Option.Option<string>;
  readonly vcs: Option.Option<"git" | "jj">;
  readonly reviewAgent: Option.Option<"builtin" | "pr-agent">;
}): Effect.Effect<InitializeWorkspaceOptions, InitError> =>
  Effect.gen(function* () {
    const agent = yield* lookup(
      Option.getOrUndefined(flags.agent),
      getAgent,
      "agent",
    );
    const sandbox = yield* lookup(
      Option.getOrUndefined(flags.sandbox),
      getSandboxProvider,
      "sandbox provider",
    );
    const tracker = yield* lookup(
      Option.getOrUndefined(flags.issueTracker),
      getIssueTracker,
      "issue tracker",
    );
    return {
      ...(agent === undefined ? {} : { agent }),
      ...(Option.isSome(flags.model) ? { model: flags.model.value } : {}),
      ...(sandbox === undefined ? {} : { sandboxProvider: sandbox }),
      ...(Option.isSome(flags.template)
        ? { templateName: flags.template.value }
        : {}),
      ...(tracker === undefined ? {} : { issueTracker: tracker }),
      ...(Option.isSome(flags.imageName)
        ? { imageName: flags.imageName.value }
        : {}),
      ...(Option.isSome(flags.vcs) ? { vcs: flags.vcs.value } : {}),
      ...(Option.isSome(flags.reviewAgent)
        ? { reviewAgent: flags.reviewAgent.value }
        : {}),
    };
  });

export { initCommand };
