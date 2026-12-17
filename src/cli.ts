import { Args, Command, Options } from "@effect/cli";
import { FileSystem } from "@effect/platform";
import { Config, Data, Effect, Option } from "effect";
import * as clack from "@clack/prompts";
import { execFile, execSync } from "node:child_process";
import { join, resolve } from "node:path";
import { styleText } from "node:util";

import { readDashboardBridgeToken } from "./dashboard/dsh-bridge.js";
import { Display } from "./kiln/display/Display.js";
import {
  dockerBuildImage as buildImage,
  dockerRemoveImage as removeImage,
  podmanBuildImage,
  podmanRemoveImage,
  buildImageShellCommand,
  defaultImageName,
} from "./kiln/adapters/imageLifecycle.js";
import type {
  DockerError,
  PodmanError,
} from "./kiln/adapters/imageLifecycle.js";
import {
  listTemplates,
  listAgents,
  getAgent,
  listIssueTrackers,
  getIssueTracker,
  listSandboxProviders,
  listSandboxProviderChoices,
  getSandboxProvider,
  defaultSandboxProvider,
  sandboxProviderPreflightWarning,
} from "./kiln/adapters/projectCatalog.js";
import type {
  AgentEntry,
  IssueTrackerEntry,
  ReviewAgent,
  SandboxProviderEntry,
} from "./kiln/adapters/projectCatalog.js";
import {
  getNextStepsLines,
  detectPackageManager,
  addDependencyCommand,
  hostHasDependency,
  getTemplateDependencies,
  parseBdVersion,
  beadsVersionWarning,
} from "./kiln/adapters/projectDependencies.js";
import type { PackageManager } from "./kiln/adapters/projectDependencies.js";
import {
  scaffold,
  readScaffoldConfig,
  ConfigDirError,
  InitError,
} from "./kiln/adapters/projectSetup.js";
import type { ScaffoldConfig } from "./kiln/adapters/projectSetup.js";

import {
  agentCliWarning,
  detectRepoVcs,
  ensureRepository,
} from "./kiln/adapters/hostEnvironment.js";
import type { Vcs } from "./kiln/adapters/hostEnvironment.js";
import { suspendSignalShutdown } from "./kiln/adapters/lifecycle.js";

import { openBrowser } from "./OrchestrateService.js";
import { runJobWorker } from "./kiln/client/job-worker.js";
import {
  runJobsAction,
  runJobsList,
  runJobsWatch,
} from "./kiln/client/jobs-commands.js";
import { runOrchestrationCommand } from "./kiln/client/jobs-run.js";
import type { OrchestrateFlags } from "./orchestrate/index.js";

import { VERSION } from "./kiln/version.js";
import { startServer } from "./kiln/server/bootstrap.js";
import type { KilnServer } from "./kiln/server/bootstrap.js";

import {
  doctorSandboxChecks,
  doctorSeverity,
  formatDoctorCheck,
  formatDoctorSummary,
  hostChecks,
  resolveDoctorContext,
  summarizeChecks,
} from "./doctor.js";
import type { DoctorCheck } from "./doctor.js";

// --- Shared options ---

const imageNameOption = Options.text("image-name").pipe(
  Options.withDescription("Docker image name"),
  Options.optional,
);

const resolveImageName = (
  cliFlag: Option.Option<string>,
  cwd: string,
): string => (cliFlag._tag === "Some" ? cliFlag.value : defaultImageName(cwd));

/** Exits the process; the returned Effect never succeeds. */
const exitCli = (code: number): Effect.Effect<never> =>
  Effect.sync((): void => {
    process.exit(code);
  }).pipe(Effect.zipRight(Effect.never));

// --- UID build-args ---

/** Build-args that align the image UID/GID to the host (Linux/macOS). No-op on Windows. */
const defaultUidBuildArgs = (): Record<string, string> => {
  const args: Record<string, string> = {};
  const uid = process.getuid?.();
  const gid = process.getgid?.();
  if (uid !== undefined) {
    args.AGENT_UID = String(uid);
  }
  if (gid !== undefined) {
    args.AGENT_GID = String(gid);
  }
  return args;
};

// --- Config directory check ---

const CONFIG_DIR = ".sandcastle";

const requireConfigDir = (
  cwd: string,
): Effect.Effect<void, ConfigDirError, FileSystem.FileSystem> =>
  FileSystem.FileSystem.pipe(
    Effect.flatMap((fs) => fs.exists(join(cwd, CONFIG_DIR))),
    Effect.catchAll(() => Effect.succeed(false)),
    Effect.filterOrFail(
      (exists) => exists,
      () =>
        new ConfigDirError({
          message: "No .sandcastle/ found. Run `kiln init` first.",
        }),
    ),
    Effect.asVoid,
  );

const NATIVE_SANDBOX_HINT =
  "Native sandboxes (bwrap(), seatbelt(), noSandbox()) run without an image, so you only need one for a container sandbox.";

/**
 * Fails with a clear message when none of `candidates` exists, so a missing
 * build file is not reported as the container runtime being down.
 */
const requireBuildFile = (
  candidates: readonly string[],
  message: string,
): Effect.Effect<void, ConfigDirError, FileSystem.FileSystem> =>
  FileSystem.FileSystem.pipe(
    Effect.flatMap((fs) =>
      Effect.all(candidates.map((candidate) => fs.exists(candidate))),
    ),
    Effect.catchAll(() => Effect.succeed([false])),
    Effect.filterOrFail(
      (found) => found.some(Boolean),
      () => new ConfigDirError({ message }),
    ),
    Effect.asVoid,
  );

// --- Init flag resolution ---

const nonInteractiveMessage = (flags: readonly string[]): string =>
  `${flags.join(", ")} ${flags.length === 1 ? "is" : "are"} required in non-interactive mode (no TTY detected).`;

/** Succeeds when `ok`; otherwise fails with an InitError carrying `message`. */
const failInitUnless = (
  ok: boolean,
  message: string,
): Effect.Effect<void, InitError> =>
  ok ? Effect.void : Effect.fail(new InitError({ message }));

/**
 * The registry entry `selectName` resolved. The flags and prompts only offer
 * registry names, so a miss is a bug; fail with an InitError naming it.
 */
const registryEntry = <T>(
  entry: T | undefined,
  what: string,
): Effect.Effect<T, InitError> =>
  entry === undefined
    ? Effect.fail(new InitError({ message: `Unknown ${what}` }))
    : Effect.succeed(entry);

/**
 * The name the user chose: the CLI flag when given, else an interactive
 * select. Without a TTY a missing flag fails fast, naming the flag, unless
 * the caller names a `fallback` to use instead; cancelling the prompt aborts
 * init.
 */
const selectName = (params: {
  readonly flag: Option.Option<string>;
  readonly flagName: string;
  readonly isInteractive: boolean;
  readonly cancelMessage: string;
  /** The name to use when there is no TTY to ask and no flag. */
  readonly fallback: string | undefined;
  readonly prompt: clack.SelectOptions<string>;
}): Effect.Effect<string, InitError> =>
  Effect.gen(function* () {
    if (params.flag._tag === "Some") {
      return params.flag.value;
    }
    if (!params.isInteractive) {
      if (params.fallback !== undefined) {
        return params.fallback;
      }
      return yield* new InitError({
        message: nonInteractiveMessage([params.flagName]),
      });
    }
    const selected = yield* Effect.promise(() => clack.select(params.prompt));
    if (clack.isCancel(selected)) {
      return yield* new InitError({ message: params.cancelMessage });
    }
    return selected;
  });

// --- Init command ---

const templateOption = Options.text("template").pipe(
  Options.withDescription(
    "Template to scaffold (e.g. blank, simple-loop, parallel-planner)",
  ),
  Options.optional,
);

const agentOption = Options.text("agent").pipe(
  Options.withDescription("Agent to use (e.g. claude-code)"),
  Options.optional,
);

const initModelOption = Options.text("model").pipe(
  Options.withDescription(
    "Model to use for the agent (e.g. claude-sonnet-4-6). Defaults to the agent's default model",
  ),
  Options.optional,
);

const sandboxOption = Options.text("sandbox").pipe(
  Options.withDescription(
    "Sandbox provider to use (bwrap, seatbelt, docker or podman)",
  ),
  Options.optional,
);

const issueTrackerOption = Options.text("issue-tracker").pipe(
  Options.withDescription(
    "Issue tracker to use (e.g. github-issues, linear, beads, custom)",
  ),
  Options.optional,
);

const initVcsOption = Options.choice("vcs", ["git", "jj"]).pipe(
  Options.withDescription(
    "Version control system (default: the folder's repo, or jj when it has none)",
  ),
  Options.optional,
);

const initReviewAgentOption = Options.choice("review-agent", [
  "builtin",
  "pr-agent",
]).pipe(
  Options.withDescription(
    "Review engine for orchestration (default: pr-agent)",
  ),
  Options.optional,
);

// Tri-state booleans (Some(true) / Some(false) / None) so we can tell "user
// chose false" from "user didn't pass the flag at all" — only the latter
// triggers the interactive prompt.
const createLabelOption = Options.choice("create-label", [
  "true",
  "false",
]).pipe(
  Options.withDescription(
    'Whether to create the "Sandcastle" GitHub label (only meaningful with --issue-tracker github-issues)',
  ),
  Options.optional,
);

const buildImageOption = Options.choice("build-image", ["true", "false"]).pipe(
  Options.withDescription(
    "Whether to build the sandbox image now (ignored when --issue-tracker custom is selected)",
  ),
  Options.optional,
);

const installTemplateDepsOption = Options.choice("install-template-deps", [
  "true",
  "false",
]).pipe(
  Options.withDescription(
    "Whether to install the template's host dependencies (e.g. zod for the planner templates)",
  ),
  Options.optional,
);

/**
 * Translate an `Options.choice("flag", ["true", "false"]).optional` value into
 * a tri-state boolean. None when the flag was absent; otherwise the parsed bool.
 */
const choiceToTriBool = (
  opt: Option.Option<"true" | "false">,
): Option.Option<boolean> =>
  opt._tag === "Some" ? Option.some(opt.value === "true") : Option.none();

/** The host's `bd version`, or undefined when bd isn't on the PATH. */
const detectHostBdVersion = (cwd: string): Effect.Effect<string | undefined> =>
  Effect.async((resume) => {
    execFile(
      "bd",
      ["version"],
      { cwd, encoding: "utf8", timeout: 15_000 },
      (_error, stdout, stderr) => {
        resume(Effect.succeed(parseBdVersion(`${stdout}\n${stderr}`)));
      },
    );
  });

/** The `init` flags, as parsed. */
interface InitFlags {
  readonly imageName: Option.Option<string>;
  readonly template: Option.Option<string>;
  readonly agent: Option.Option<string>;
  readonly model: Option.Option<string>;
  readonly sandbox: Option.Option<string>;
  readonly issueTracker: Option.Option<string>;
  readonly createLabel: Option.Option<"true" | "false">;
  readonly buildImage: Option.Option<"true" | "false">;
  readonly installTemplateDeps: Option.Option<"true" | "false">;
  readonly vcs: Option.Option<Vcs>;
  readonly reviewAgent: Option.Option<ReviewAgent>;
}

/** The tri-state confirm flags: Some when the flag was passed. */
interface InitConfirmChoices {
  readonly createLabel: Option.Option<boolean>;
  readonly buildImage: Option.Option<boolean>;
  readonly installTemplateDeps: Option.Option<boolean>;
}

/** Fails when a registry flag names something that doesn't exist. */
const validateRegistryFlags = (
  flags: InitFlags,
): Effect.Effect<void, InitError> =>
  Effect.gen(function* () {
    const { template } = flags;
    if (template._tag === "Some") {
      const templates = listTemplates();
      const names = templates.map((tmpl) => tmpl.name).join(", ");
      yield* failInitUnless(
        templates.some((tmpl) => tmpl.name === template.value),
        `Unknown template "${template.value}". Available: ${names}`,
      );
    }

    if (flags.sandbox._tag === "Some") {
      const names = listSandboxProviders()
        .map((p) => p.name)
        .join(", ");
      yield* failInitUnless(
        getSandboxProvider(flags.sandbox.value) !== undefined,
        `Unknown sandbox provider "${flags.sandbox.value}". Available: ${names}`,
      );
    }

    if (flags.issueTracker._tag === "Some") {
      const names = listIssueTrackers()
        .map((t) => t.name)
        .join(", ");
      yield* failInitUnless(
        getIssueTracker(flags.issueTracker.value) !== undefined,
        `Unknown issue tracker "${flags.issueTracker.value}". Available: ${names}`,
      );
    }

    if (flags.agent._tag === "Some") {
      const names = listAgents()
        .map((a) => a.name)
        .join(", ");
      yield* failInitUnless(
        getAgent(flags.agent.value) !== undefined,
        `Unknown agent "${flags.agent.value}". Available: ${names}`,
      );
    }
  });

/**
 * Tri-state confirm: CLI flag wins; otherwise prompt interactively (or
 * fail fast in non-interactive mode naming the missing flag). Cancelling
 * the prompt is treated as abort — same shape as the select prompts.
 */
const resolveConfirmFlag = (params: {
  choice: Option.Option<boolean>;
  flag: string;
  isInteractive: boolean;
  promptMessage: string;
  cancelMessage: string;
}): Effect.Effect<boolean, InitError> =>
  Effect.gen(function* () {
    if (params.choice._tag === "Some") {
      return params.choice.value;
    }
    if (!params.isInteractive) {
      return yield* new InitError({
        message: nonInteractiveMessage([params.flag]),
      });
    }
    const confirmed = yield* Effect.promise(() =>
      clack.confirm({
        message: params.promptMessage,
        initialValue: true,
      }),
    );
    if (clack.isCancel(confirmed)) {
      return yield* new InitError({ message: params.cancelMessage });
    }
    return confirmed;
  });

/**
 * Whether the template needs a host dependency (zod) the host lacks, so
 * init would ask about --install-template-deps.
 */
const asksToInstallTemplateDeps = (
  template: Option.Option<string>,
  choice: Option.Option<boolean>,
  cwd: string,
): Effect.Effect<boolean, never, FileSystem.FileSystem> =>
  template._tag === "Some" &&
  choice._tag === "None" &&
  getTemplateDependencies(template.value).includes("zod")
    ? Effect.map(hostHasDependency(cwd, "zod"), (has) => !has)
    : Effect.succeed(false);

/** The flags a non-interactive init is missing for the prompts it would show. */
const missingInitFlags = (
  flags: InitFlags,
  choices: InitConfirmChoices,
  cwd: string,
): Effect.Effect<string[], never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const tracker = Option.getOrUndefined(flags.issueTracker);
    const { template } = flags;
    const missing: string[] = [];
    if (flags.agent._tag === "None") {
      missing.push("--agent");
    }
    if (tracker === undefined) {
      missing.push("--issue-tracker");
    }
    if (template._tag === "None") {
      missing.push("--template");
    }
    if (tracker === "github-issues" && choices.createLabel._tag === "None") {
      missing.push("--create-label");
    }
    if (
      yield* asksToInstallTemplateDeps(
        template,
        choices.installTemplateDeps,
        cwd,
      )
    ) {
      missing.push("--install-template-deps");
    }
    // --build-image only applies to a provider with an image. Without
    // --sandbox the provider is the host's default, which has an image only
    // where the host has no native provider.
    const sandboxName =
      Option.getOrUndefined(flags.sandbox) ?? defaultSandboxProvider();
    const providerHasImage =
      getSandboxProvider(sandboxName)?.image !== undefined;
    if (
      tracker !== "custom" &&
      providerHasImage &&
      choices.buildImage._tag === "None"
    ) {
      missing.push("--build-image");
    }
    return missing;
  });

/** What the user chose, by flag or prompt. */
interface InitSelection {
  readonly agent: AgentEntry;
  readonly model: string;
  readonly sandboxProvider: SandboxProviderEntry;
  readonly issueTracker: IssueTrackerEntry;
  readonly template: string;
  readonly vcs: Vcs;
  readonly reviewAgent: ReviewAgent;
}

const selectAgent = (
  flag: Option.Option<string>,
  isInteractive: boolean,
): Effect.Effect<AgentEntry, InitError> =>
  selectName({
    flag,
    flagName: "--agent",
    isInteractive,
    cancelMessage: "Agent selection cancelled.",
    fallback: undefined,
    prompt: {
      message: "Select an agent:",
      initialValue: "claude-code",
      options: listAgents().map((a) => ({
        value: a.name,
        label: a.label,
        hint: `Default model: ${a.defaultModel}`,
      })),
    },
  }).pipe(
    Effect.flatMap((name) => registryEntry(getAgent(name), `agent "${name}"`)),
  );

/**
 * The sandbox provider: the `--sandbox` flag when given, else the host's own
 * provider (its native one, or Docker) when there is no TTY to ask. The
 * interactive prompt lists the host's native provider first, preselected and
 * marked "(recommended)".
 */
const selectSandboxProvider = (
  flag: Option.Option<string>,
  isInteractive: boolean,
): Effect.Effect<SandboxProviderEntry, InitError> => {
  const sandboxChoices = listSandboxProviderChoices(process.platform);
  const recommendedSandbox = sandboxChoices.find((c) => c.recommended);
  return selectName({
    flag,
    flagName: "--sandbox",
    isInteractive,
    cancelMessage: "Sandbox provider selection cancelled.",
    fallback: defaultSandboxProvider(),
    prompt: {
      message: "Select a sandbox provider:",
      ...(recommendedSandbox === undefined
        ? {}
        : { initialValue: recommendedSandbox.entry.name }),
      options: sandboxChoices.map(({ entry, recommended }) => ({
        value: entry.name,
        label: recommended ? `${entry.label} (recommended)` : entry.label,
      })),
    },
  }).pipe(
    Effect.flatMap((name) =>
      registryEntry(getSandboxProvider(name), `sandbox provider "${name}"`),
    ),
  );
};

const selectIssueTracker = (
  flag: Option.Option<string>,
  isInteractive: boolean,
): Effect.Effect<IssueTrackerEntry, InitError> =>
  selectName({
    flag,
    flagName: "--issue-tracker",
    isInteractive,
    cancelMessage: "Issue tracker selection cancelled.",
    fallback: undefined,
    prompt: {
      message: "Select an issue tracker:",
      initialValue: "github-issues",
      options: listIssueTrackers().map((b) => ({
        value: b.name,
        label: b.label,
      })),
    },
  }).pipe(
    Effect.flatMap((name) =>
      registryEntry(getIssueTracker(name), `issue tracker "${name}"`),
    ),
  );

const selectTemplate = (
  flag: Option.Option<string>,
  isInteractive: boolean,
): Effect.Effect<string, InitError> =>
  selectName({
    flag,
    flagName: "--template",
    isInteractive,
    cancelMessage: "Template selection cancelled.",
    fallback: undefined,
    prompt: {
      message: "Select a template:",
      initialValue: "blank",
      options: listTemplates().map((tmpl) => ({
        value: tmpl.name,
        label: tmpl.name,
        hint: tmpl.description,
      })),
    },
  });

/** Each choice: CLI flag (already validated) > interactive select. */
const selectInitChoices = (
  flags: InitFlags,
  isInteractive: boolean,
  cwd: string,
): Effect.Effect<InitSelection, InitError> =>
  Effect.gen(function* () {
    const agent = yield* selectAgent(flags.agent, isInteractive);
    // Resolve model: CLI flag (or existing config) > agent default
    const model =
      flags.model._tag === "Some" ? flags.model.value : agent.defaultModel;
    const sandboxProvider = yield* selectSandboxProvider(
      flags.sandbox,
      isInteractive,
    );
    const issueTracker = yield* selectIssueTracker(
      flags.issueTracker,
      isInteractive,
    );
    const template = yield* selectTemplate(flags.template, isInteractive);
    const vcs =
      flags.vcs._tag === "Some"
        ? flags.vcs.value
        : ((yield* detectRepoVcs(cwd)) ?? "jj");
    const reviewAgent =
      flags.reviewAgent._tag === "Some" ? flags.reviewAgent.value : "pr-agent";
    return {
      agent,
      model,
      sandboxProvider,
      issueTracker,
      template,
      vcs,
      reviewAgent,
    };
  });

/**
 * Offer to create the "Sandcastle" label on the repo (skip for non-GitHub
 * issue trackers). CLI flag > interactive confirm. The flag is only
 * meaningful for the github-issues tracker. Returns whether it was chosen.
 */
const offerSandcastleLabel = (
  selection: InitSelection,
  choice: Option.Option<boolean>,
  context: { readonly cwd: string; readonly isInteractive: boolean },
): Effect.Effect<boolean, InitError> =>
  Effect.gen(function* () {
    if (selection.issueTracker.name !== "github-issues") {
      return false;
    }
    const shouldCreateLabel = yield* resolveConfirmFlag({
      choice,
      flag: "--create-label",
      isInteractive: context.isInteractive,
      promptMessage:
        'Create a "Sandcastle" GitHub label? (Templates filter issues by this label)',
      cancelMessage: "Label selection cancelled.",
    });

    if (shouldCreateLabel) {
      yield* Effect.try({
        try: () =>
          execSync(
            'gh label create "Sandcastle" --description "Issues for Sandcastle to work on" --color "F9A825"',
            { cwd: context.cwd, stdio: "ignore" },
          ),
        catch: () => undefined,
      }).pipe(Effect.ignore);
    }
    return shouldCreateLabel;
  });

/**
 * Warns about host tools the chosen setup needs but doesn't find: the native
 * sandbox tool and agent CLI, and a beads `bd` that disagrees with the image.
 */
const warnHostPrerequisites = (
  selection: InitSelection,
  cwd: string,
): Effect.Effect<void, never, Display | FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const d = yield* Display;
    const { sandboxProvider } = selection;
    // A native provider runs on the host's own sandbox tool. Check it works
    // now, so a missing tool shows up at init, not on the first run.
    const preflightWarning = sandboxProviderPreflightWarning(sandboxProvider);
    if (preflightWarning !== undefined) {
      yield* d.status(preflightWarning, "warn");
    }
    // ...and the agent CLI it runs is installed on the host.
    if (sandboxProvider.image === undefined) {
      const agentWarning = yield* agentCliWarning(
        selection.agent,
        sandboxProvider,
      );
      if (agentWarning !== undefined) {
        yield* d.status(agentWarning, "warn");
      }
    }

    // Beads sandboxes open the host's .beads/ with the image's bd, so a
    // different host bd breaks one side or the other (see beadsVersionWarning).
    // Only an image-based provider has an image bd to disagree with.
    if (
      selection.issueTracker.name === "beads" &&
      sandboxProvider.image !== undefined
    ) {
      const warning = beadsVersionWarning(yield* detectHostBdVersion(cwd));
      if (warning !== undefined) {
        yield* d.status(warning, "warn");
      }
    }
  });

/** Runs `installCmd`; whether it succeeded. */
const tryInstall = (installCmd: string, cwd: string): Effect.Effect<boolean> =>
  Effect.sync(() => {
    try {
      execSync(installCmd, { cwd, stdio: "ignore" });
      return true;
    } catch {
      return false;
    }
  });

/**
 * If the chosen template imports zod on the host (the planner templates
 * build their <plan> output schema with it) and the host doesn't already
 * declare it, offer to install it. Without this, the very first
 * `npx tsx .sandcastle/main.ts` crashes with ERR_MODULE_NOT_FOUND.
 * Returns the template dependencies the host now has.
 */
const offerTemplateDeps = (
  template: string,
  choice: Option.Option<boolean>,
  context: {
    readonly cwd: string;
    readonly isInteractive: boolean;
    readonly packageManager: PackageManager;
  },
): Effect.Effect<string[], InitError, Display | FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const { cwd, packageManager } = context;
    if (!getTemplateDependencies(template).includes("zod")) {
      return [];
    }
    if (yield* hostHasDependency(cwd, "zod")) {
      return ["zod"];
    }
    const installCmd = addDependencyCommand(packageManager, "zod");
    const shouldInstall = yield* resolveConfirmFlag({
      choice,
      flag: "--install-template-deps",
      isInteractive: context.isInteractive,
      promptMessage: `The ${template} template needs a schema validator. Install zod now (\`${installCmd}\`)?`,
      cancelMessage: "Install-template-deps selection cancelled.",
    });
    if (!shouldInstall) {
      return [];
    }
    const d = yield* Display;
    const installed = yield* tryInstall(installCmd, cwd);
    yield* installed
      ? d.status(`Installed zod with ${packageManager}.`, "success")
      : d.status(
          `Couldn't install zod automatically. Run \`${installCmd}\` before running the agent.`,
          "warn",
        );
    return installed ? ["zod"] : [];
  });

/** Builds the scaffolded image with the provider's engine. */
const buildDefaultImage = (
  sandboxProvider: SandboxProviderEntry,
  imageName: string,
  cwd: string,
): Effect.Effect<void, DockerError | PodmanError> => {
  const containerfileDir = join(cwd, CONFIG_DIR);
  return sandboxProvider.name === "podman"
    ? podmanBuildImage(imageName, containerfileDir)
    : buildImage(imageName, containerfileDir, {
        buildArgs: defaultUidBuildArgs(),
      });
};

/**
 * Prompt user before building image. The custom issue tracker scaffolds
 * an intentionally unfinished Dockerfile (the install block is a TODO),
 * so there is nothing valid to build yet — skip the build prompt entirely
 * (and silently ignore --build-image) and let the next steps point the
 * user at the setup doc.
 * A provider with no image has nothing to build, so init skips the
 * build-image prompt (and ignores --build-image) for it.
 */
const finishInit = (
  selection: InitSelection,
  choice: Option.Option<boolean>,
  context: {
    readonly cwd: string;
    readonly isInteractive: boolean;
    readonly imageName: string;
    readonly customImageName: string | undefined;
  },
): Effect.Effect<void, InitError | DockerError | PodmanError, Display> =>
  Effect.gen(function* () {
    const d = yield* Display;
    const { sandboxProvider, issueTracker } = selection;
    const { imageName } = context;
    const providerLabel = sandboxProvider.label;
    const providerImage = sandboxProvider.image;
    if (providerImage === undefined) {
      return yield* d.status(
        issueTracker.name === "custom"
          ? "Init complete! Your custom issue tracker isn't configured yet — see the steps below."
          : "Init complete!",
        "success",
      );
    }
    if (issueTracker.name === "custom") {
      return yield* d.status(
        "Init complete! Your custom issue tracker isn't configured yet — see the steps below before building.",
        "success",
      );
    }
    const shouldBuild = yield* resolveConfirmFlag({
      choice,
      flag: "--build-image",
      isInteractive: context.isInteractive,
      promptMessage: `Build the default ${providerLabel} image now?`,
      cancelMessage: "Build-image selection cancelled.",
    });

    if (!shouldBuild) {
      return yield* d.status(
        `Init complete! Run \`${buildImageShellCommand(providerImage, context.customImageName)}\` to build the ${providerLabel} image later.`,
        "success",
      );
    }
    yield* d.spinner(
      `Building ${providerLabel} image '${imageName}'...`,
      buildDefaultImage(sandboxProvider, imageName, context.cwd),
    );
    yield* d.status("Init complete! Image built successfully.", "success");
  });

/** Uses the flag when given; otherwise an existing config value when valid. */
const someOrExisting = <T>(
  flag: Option.Option<T>,
  value: T | undefined,
): Option.Option<T> =>
  flag._tag === "Some" || value === undefined ? flag : Option.some(value);

/** An existing config value, kept only when its registry still knows it. */
const keepExisting = (
  value: string | undefined,
  isKnown: (candidate: string) => boolean,
): string | undefined =>
  value !== undefined && isKnown(value) ? value : undefined;

/**
 * Re-running init on an existing config treats its values as the defaults, so
 * the update only fills gaps instead of asking (or requiring) every flag
 * again. An explicit flag still wins.
 */
const withExistingConfig = (
  flags: InitFlags,
  existing: ScaffoldConfig | undefined,
): InitFlags => {
  if (existing === undefined) {
    return flags;
  }
  const agent = keepExisting(
    existing.agent,
    (name) => getAgent(name) !== undefined,
  );
  const sandbox = keepExisting(
    existing.sandboxProvider,
    (name) => getSandboxProvider(name) !== undefined,
  );
  const tracker = keepExisting(
    existing.issueTracker,
    (name) => getIssueTracker(name) !== undefined,
  );
  const template = keepExisting(existing.template, (name) =>
    listTemplates().some((entry) => entry.name === name),
  );
  const vcs: Vcs | undefined =
    existing.vcs === "git" || existing.vcs === "jj" ? existing.vcs : undefined;
  const reviewAgent: ReviewAgent | undefined =
    existing.reviewAgent === "builtin" || existing.reviewAgent === "pr-agent"
      ? existing.reviewAgent
      : undefined;
  return {
    ...flags,
    agent: someOrExisting(flags.agent, agent),
    model: someOrExisting(
      flags.model,
      typeof existing.model === "string" ? existing.model : undefined,
    ),
    sandbox: someOrExisting(flags.sandbox, sandbox),
    issueTracker: someOrExisting(flags.issueTracker, tracker),
    template: someOrExisting(flags.template, template),
    vcs: someOrExisting(flags.vcs, vcs),
    reviewAgent: someOrExisting(flags.reviewAgent, reviewAgent),
    // An update must not create a label, install dependencies or build an
    // image unless the user explicitly asks again.
    createLabel: someOrExisting(flags.createLabel, "false" as const),
    buildImage: someOrExisting(flags.buildImage, "false" as const),
    installTemplateDeps: someOrExisting(
      flags.installTemplateDeps,
      "false" as const,
    ),
  };
};

/**
 * Validates the flags and settles every choice, by flag or prompt, before
 * anything is written.
 */
const decideInit = (
  flags: InitFlags,
  cwd: string,
): Effect.Effect<
  {
    cwd: string;
    isInteractive: boolean;
    choices: InitConfirmChoices;
    selection: InitSelection;
  },
  InitError,
  FileSystem.FileSystem
> =>
  Effect.gen(function* () {
    // Early validation of CLI flags before interactive prompts
    yield* validateRegistryFlags(flags);
    const existing = yield* readScaffoldConfig(cwd);
    const effectiveFlags = withExistingConfig(flags, existing);

    const choices: InitConfirmChoices = {
      createLabel: choiceToTriBool(effectiveFlags.createLabel),
      buildImage: choiceToTriBool(effectiveFlags.buildImage),
      installTemplateDeps: choiceToTriBool(effectiveFlags.installTemplateDeps),
    };

    const isInteractive = process.stdin.isTTY === true;

    // Without a TTY, every prompt init would show must be answered by a flag
    // or an existing config. Check them all here, before anything is written
    // (the label, .sandcastle/, zod), and name every missing flag at once, so
    // a scripted init never stops halfway with a partial scaffold behind it.
    if (!isInteractive) {
      const missing = yield* missingInitFlags(effectiveFlags, choices, cwd);
      yield* failInitUnless(
        missing.length === 0,
        nonInteractiveMessage(missing),
      );
    }

    const selection = yield* selectInitChoices(
      effectiveFlags,
      isInteractive,
      cwd,
    );
    return { cwd, isInteractive, choices, selection };
  });

/** Scaffolds `.sandcastle/` for what the user chose. */
const scaffoldSelection = (
  selection: InitSelection,
  options: {
    readonly cwd: string;
    readonly createLabel: boolean;
    readonly customImageName: string | undefined;
  },
): Effect.Effect<{ mainFilename: string }, InitError, FileSystem.FileSystem> =>
  scaffold(options.cwd, {
    agent: selection.agent,
    model: selection.model,
    templateName: selection.template,
    createLabel: options.createLabel,
    issueTracker: selection.issueTracker,
    sandboxProvider: selection.sandboxProvider,
    vcs: selection.vcs,
    reviewAgent: selection.reviewAgent,
    imageName:
      selection.sandboxProvider.image === undefined
        ? undefined
        : options.customImageName,
  }).pipe(
    Effect.mapError(
      (e) =>
        new InitError({
          message: e instanceof Error ? e.message : e,
        }),
    ),
  );

/** Prints the first line plain and the rest dimmed. */
const printLines = (
  lines: readonly string[],
): Effect.Effect<void, never, Display> =>
  Effect.gen(function* () {
    const d = yield* Display;
    for (const [i, line] of lines.entries()) {
      yield* d.text(i === 0 ? line : styleText("dim", line));
    }
  });

/**
 * After scaffolding: offer the template's host dependencies and the image
 * build, then print the next steps.
 */
const completeInit = (
  selection: InitSelection,
  choices: InitConfirmChoices,
  context: {
    readonly cwd: string;
    readonly isInteractive: boolean;
    readonly flags: InitFlags;
    readonly mainFilename: string;
  },
): Effect.Effect<
  void,
  InitError | DockerError | PodmanError,
  Display | FileSystem.FileSystem
> =>
  Effect.gen(function* () {
    const { cwd, flags } = context;
    // Detect the host package manager so the zod offer below and the next
    // steps below both use the right install command.
    const packageManager = yield* detectPackageManager(cwd);
    const installedDependencies = yield* offerTemplateDeps(
      selection.template,
      choices.installTemplateDeps,
      { ...context, packageManager },
    );

    yield* finishInit(selection, choices.buildImage, {
      ...context,
      imageName: resolveImageName(flags.imageName, cwd),
      customImageName: Option.getOrUndefined(flags.imageName),
    });

    // Show template-specific next steps
    yield* printLines(
      getNextStepsLines(
        selection.template,
        context.mainFilename,
        selection.issueTracker,
        selection.agent,
        packageManager,
        installedDependencies,
        selection.sandboxProvider,
      ),
    );
  });

const initCommand = Command.make(
  "init",
  {
    directory: Args.directory({ name: "directory" }).pipe(
      Args.withDescription(
        "Directory to initialize (default: current directory)",
      ),
      Args.optional,
    ),
    imageName: imageNameOption,
    template: templateOption,
    agent: agentOption,
    model: initModelOption,
    sandbox: sandboxOption,
    issueTracker: issueTrackerOption,
    createLabel: createLabelOption,
    buildImage: buildImageOption,
    installTemplateDeps: installTemplateDepsOption,
    vcs: initVcsOption,
    reviewAgent: initReviewAgentOption,
  },
  ({ directory, ...flags }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const d = yield* Display;
      const cwd = resolve(Option.getOrElse(directory, () => process.cwd()));
      const info = yield* fs
        .stat(cwd)
        .pipe(Effect.orElseSucceed(() => undefined));
      if (info?.type !== "Directory") {
        return yield* new InitError({
          message: `Not a directory: ${cwd}`,
        });
      }

      const { isInteractive, choices, selection } = yield* decideInit(
        flags,
        cwd,
      );
      // Initialise the repository before anything reads it. A folder with no
      // repo becomes a colocated jj repo by default, so orchestration works
      // immediately after init.
      yield* ensureRepository(cwd, selection.vcs);

      const context = { cwd, isInteractive };
      const shouldCreateLabel = yield* offerSandcastleLabel(
        selection,
        choices.createLabel,
        context,
      );

      const scaffoldResult = yield* d.spinner(
        "Preparing .sandcastle/ config directory...",
        scaffoldSelection(selection, {
          cwd,
          createLabel: shouldCreateLabel,
          // Only an explicit --image-name is written into the scaffold;
          // without it the sandbox factory's own default resolves to the
          // same name as resolveImageName.
          customImageName: Option.getOrUndefined(flags.imageName),
        }),
      );

      yield* warnHostPrerequisites(selection, cwd);

      yield* completeInit(selection, choices, {
        ...context,
        flags,
        mainFilename: scaffoldResult.mainFilename,
      });
    }),
);

// --- Build-image command ---

const dockerfileOption = Options.file("dockerfile").pipe(
  Options.withDescription(
    "Path to a custom Dockerfile (build context will be the current working directory)",
  ),
  Options.optional,
);

const buildImageCommand = Command.make(
  "build-image",
  {
    imageName: imageNameOption,
    dockerfile: dockerfileOption,
  },
  ({ imageName: imageNameFlag, dockerfile }) =>
    Effect.gen(function* () {
      const d = yield* Display;
      const cwd = process.cwd();
      yield* requireConfigDir(cwd);

      const imageName = resolveImageName(imageNameFlag, cwd);

      const dockerfileDir = join(cwd, CONFIG_DIR);
      const dockerfilePath =
        dockerfile._tag === "Some" ? dockerfile.value : undefined;
      yield* dockerfilePath === undefined
        ? requireBuildFile(
            [join(dockerfileDir, "Dockerfile")],
            `No Dockerfile found at ${CONFIG_DIR}/Dockerfile. ${NATIVE_SANDBOX_HINT} To build one, add ${CONFIG_DIR}/Dockerfile or pass --dockerfile <path>.`,
          )
        : requireBuildFile(
            [resolve(dockerfilePath)],
            `Dockerfile not found: ${dockerfilePath}`,
          );

      yield* d.spinner(
        `Building Docker image '${imageName}'...`,
        buildImage(imageName, dockerfileDir, {
          dockerfile: dockerfilePath,
          buildArgs: defaultUidBuildArgs(),
        }),
      );

      yield* d.status("Build complete!", "success");
    }),
);

// --- Remove-image command ---

const removeImageCommand = Command.make(
  "remove-image",
  {
    imageName: imageNameOption,
  },
  ({ imageName: imageNameFlag }) =>
    Effect.gen(function* () {
      const d = yield* Display;
      const cwd = process.cwd();

      const imageName = resolveImageName(imageNameFlag, cwd);

      yield* d.spinner(
        `Removing Docker image '${imageName}'...`,
        removeImage(imageName),
      );
      yield* d.status("Image removed.", "success");
    }),
);

// --- Docker namespace command ---

const dockerCommand = Command.make("docker", {}, () =>
  Effect.gen(function* () {
    const d = yield* Display;
    yield* d.status(
      "Docker sandbox commands. Use --help to see available subcommands.",
      "info",
    );
  }),
).pipe(Command.withSubcommands([buildImageCommand, removeImageCommand]));

// --- Podman build-image command ---

const containerfileOption = Options.file("containerfile").pipe(
  Options.withDescription(
    "Path to a custom Containerfile (build context will be the current working directory)",
  ),
  Options.optional,
);

const podmanBuildImageCommand = Command.make(
  "build-image",
  {
    imageName: imageNameOption,
    containerfile: containerfileOption,
  },
  ({ imageName: imageNameFlag, containerfile }) =>
    Effect.gen(function* () {
      const d = yield* Display;
      const cwd = process.cwd();
      yield* requireConfigDir(cwd);

      const imageName = resolveImageName(imageNameFlag, cwd);

      const containerfileDir = join(cwd, CONFIG_DIR);
      const containerfilePath =
        containerfile._tag === "Some" ? containerfile.value : undefined;
      yield* containerfilePath === undefined
        ? requireBuildFile(
            [
              join(containerfileDir, "Containerfile"),
              join(containerfileDir, "Dockerfile"),
            ],
            `No Containerfile or Dockerfile found in ${CONFIG_DIR}/. ${NATIVE_SANDBOX_HINT} To build one, add ${CONFIG_DIR}/Containerfile or pass --containerfile <path>.`,
          )
        : requireBuildFile(
            [resolve(containerfilePath)],
            `Containerfile not found: ${containerfilePath}`,
          );
      yield* d.spinner(
        `Building Podman image '${imageName}'...`,
        podmanBuildImage(imageName, containerfileDir, {
          containerfile: containerfilePath,
        }),
      );

      yield* d.status("Build complete!", "success");
    }),
);

// --- Podman remove-image command ---

const podmanRemoveImageCommand = Command.make(
  "remove-image",
  {
    imageName: imageNameOption,
  },
  ({ imageName: imageNameFlag }) =>
    Effect.gen(function* () {
      const d = yield* Display;
      const cwd = process.cwd();

      const imageName = resolveImageName(imageNameFlag, cwd);

      yield* d.spinner(
        `Removing Podman image '${imageName}'...`,
        podmanRemoveImage(imageName),
      );
      yield* d.status("Image removed.", "success");
    }),
);

// --- Podman namespace command ---

const podmanCommand = Command.make("podman", {}, () =>
  Effect.gen(function* () {
    const d = yield* Display;
    yield* d.status(
      "Podman sandbox commands. Use --help to see available subcommands.",
      "info",
    );
  }),
).pipe(
  Command.withSubcommands([podmanBuildImageCommand, podmanRemoveImageCommand]),
);

// --- Orchestrate command ---

const reviewAgentOption = Options.choice("review-agent", [
  "builtin",
  "pr-agent",
]).pipe(
  Options.withDescription(
    "Review engine for orchestration (default: pr-agent)",
  ),
  Options.optional,
);

const orchestrateCommand = Command.make(
  "orchestrate",
  {
    taskFile: Args.file({ name: "task-file", exists: "yes" }).pipe(
      Args.withDescription(
        "Task Markdown document, or a JSON deliverable with --direct",
      ),
    ),
    agents: Options.integer("agents").pipe(
      Options.withDescription(
        "Maximum number of concurrent agents (default: 4)",
      ),
      Options.optional,
    ),
    agent: agentOption,
    model: initModelOption,
    sandbox: sandboxOption,
    vcs: Options.choice("vcs", ["git", "jj"]).pipe(
      Options.withDescription(
        "Version control system (default: auto-detected)",
      ),
      Options.optional,
    ),
    port: Options.integer("port").pipe(
      Options.withDescription("Dashboard port (default: next free port)"),
      Options.optional,
    ),
    maxIterations: Options.integer("max-iterations").pipe(
      Options.withDescription("Agent iterations per deliverable (default: 10)"),
      Options.optional,
    ),
    reviewAgent: reviewAgentOption,
    direct: Options.boolean("direct").pipe(
      Options.withDescription("Read one JSON deliverable and skip planning"),
    ),
    bookmark: Options.text("bookmark").pipe(
      Options.withDescription(
        "Bookmark for a single approved Jujutsu deliverable",
      ),
      Options.optional,
    ),
    issue: Options.text("issue").pipe(
      Options.withDescription(
        "Issue reference this orchestration implements (e.g. owner/repo#123)",
      ),
      Options.optional,
    ),
    supervisorModel: Options.text("supervisor-model").pipe(
      Options.withDescription(
        "Model for failure supervision (default: derived from --model)",
      ),
      Options.optional,
    ),
    noSupervisor: Options.boolean("no-supervisor").pipe(
      Options.withDescription("Do not supervise failed deliverables"),
    ),
    local: Options.boolean("local").pipe(
      Options.withDescription(
        "Use the embedded dashboard instead of the local server (or KILN_LOCAL=1)",
      ),
    ),
  },
  ({
    taskFile,
    agents,
    agent,
    model,
    sandbox,
    vcs,
    port,
    maxIterations,
    reviewAgent,
    direct,
    bookmark,
    issue,
    supervisorModel,
    noSupervisor,
    local,
  }) => {
    const flags: OrchestrateFlags = {
      ...(direct ? { direct } : {}),
      ...(bookmark._tag === "Some" ? { bookmark: bookmark.value } : {}),
      ...(issue._tag === "Some" ? { issue: issue.value } : {}),
      ...(agents._tag === "Some" ? { agents: agents.value } : {}),
      ...(agent._tag === "Some" ? { agent: agent.value } : {}),
      ...(model._tag === "Some" ? { model: model.value } : {}),
      ...(sandbox._tag === "Some" ? { sandbox: sandbox.value } : {}),
      ...(vcs._tag === "Some" ? { vcs: vcs.value } : {}),
      ...(port._tag === "Some" ? { port: port.value } : {}),
      ...(maxIterations._tag === "Some"
        ? { maxIterations: maxIterations.value }
        : {}),
      ...(reviewAgent._tag === "Some"
        ? { reviewAgent: reviewAgent.value }
        : {}),
      ...(supervisorModel._tag === "Some"
        ? { supervisorModel: supervisorModel.value }
        : {}),
      ...(noSupervisor ? { supervisor: false } : {}),
    };
    return Effect.gen(function* () {
      // `--local` or `KILN_LOCAL=1` keeps the embedded dashboard.
      const envLocal = yield* Config.option(Config.string("KILN_LOCAL"));
      const localMode =
        local || (Option.isSome(envLocal) && envLocal.value === "1");
      return yield* runOrchestrationCommand({
        taskFile,
        flags,
        local: localMode,
      });
    });
  },
);

// --- Jobs command ---

const jobsWorkCommand = Command.make(
  "work",
  {
    id: Options.text("id").pipe(
      Options.withDescription("Job id to run (started by the local server)"),
    ),
  },
  ({ id }) => runJobWorker(id),
);

const jobsListCommand = Command.make(
  "list",
  {
    limit: Options.integer("limit").pipe(
      Options.withDescription("How many jobs to show (default: 20)"),
      Options.optional,
    ),
    json: Options.boolean("json").pipe(
      Options.withDescription("Print the jobs as JSON"),
    ),
  },
  ({ limit, json }) =>
    runJobsList({
      limit: Option.getOrElse(limit, () => 20),
      json,
    }),
);

const jobsWatchCommand = Command.make(
  "watch",
  {
    id: Args.text({ name: "id" }).pipe(
      Args.withDescription("Job id (default: the newest job still running)"),
      Args.optional,
    ),
  },
  ({ id }) => runJobsWatch({ id: Option.getOrUndefined(id) }),
);

const jobsAbortCommand = Command.make(
  "abort",
  {
    id: Args.text({ name: "id" }).pipe(Args.withDescription("Job id")),
  },
  ({ id }) => runJobsAction({ action: "abort", id }),
);

const jobsRerunCommand = Command.make(
  "rerun",
  {
    id: Args.text({ name: "id" }).pipe(Args.withDescription("Job id")),
  },
  ({ id }) => runJobsAction({ action: "rerun", id }),
);

const jobsRetryCommand = Command.make(
  "retry",
  {
    id: Args.text({ name: "id" }).pipe(Args.withDescription("Job id")),
  },
  ({ id }) => runJobsAction({ action: "retry", id }),
);

const jobsCommand = Command.make("jobs", {}, () => Effect.void).pipe(
  Command.withDescription("Manage orchestration jobs on the local server"),
  Command.withSubcommands([
    jobsListCommand,
    jobsWatchCommand,
    jobsAbortCommand,
    jobsRerunCommand,
    jobsRetryCommand,
    jobsWorkCommand,
  ]),
);

// --- Server commands ---

const serverPortOption = Options.integer("port").pipe(
  Options.withDescription(
    "Server port (default: reuse the live server, else next free port)",
  ),
  Options.optional,
);

const serverVcsOption = Options.choice("vcs", ["git", "jj"]).pipe(
  Options.withDescription("Version control system (default: auto-detected)"),
  Options.optional,
);

const openOption = Options.boolean("open").pipe(
  Options.withDescription("Open the dashboard in your browser"),
);

/** The server couldn't start: its bridge token is unreadable, or it failed. */
class ServerStartError extends Data.TaggedError("ServerStartError")<{
  readonly message: string;
}> {}

/** Starts or reuses the local server, reading the bridge token file if set. */
const startServerFromCli = (params: {
  readonly cwd: string;
  readonly tokenFile: string | undefined;
  readonly port: number | undefined;
  readonly vcs: Vcs | undefined;
}): Promise<KilnServer> =>
  (params.tokenFile === undefined
    ? Promise.resolve(undefined)
    : readDashboardBridgeToken(params.tokenFile)
  ).then((dshBridgeToken) =>
    startServer({
      cwd: params.cwd,
      ...(dshBridgeToken === undefined ? {} : { dshBridgeToken }),
      ...(params.port === undefined ? {} : { port: params.port }),
      ...(params.vcs === undefined ? {} : { vcs: params.vcs }),
    }),
  );

/**
 * Start or reuse the server for this workspace, then either return (a live
 * server already owns it) or hold it in the foreground until Ctrl+C. A server
 * that loses the store to a successor reports it and exits non-zero.
 */
/** Start or reuse the server, or print the failure and exit non-zero. */
const startServerOrExit = (params: {
  readonly port: Option.Option<number>;
  readonly vcs: Option.Option<Vcs>;
}) =>
  Effect.gen(function* () {
    const d = yield* Display;
    const tokenFile = Option.getOrUndefined(
      yield* Config.option(Config.string("KILN_DSH_TOKEN_FILE")),
    );
    return yield* Effect.tryPromise({
      try: () =>
        startServerFromCli({
          cwd: process.cwd(),
          tokenFile,
          port: Option.getOrUndefined(params.port),
          vcs: Option.getOrUndefined(params.vcs),
        }),
      catch: (cause) =>
        new ServerStartError({
          message: cause instanceof Error ? cause.message : String(cause),
        }),
    }).pipe(
      Effect.catchAll((error) =>
        Effect.gen(function* () {
          yield* d.status(
            `Could not start the server: ${error.message}`,
            "error",
          );
          return yield* exitCli(1);
        }),
      ),
    );
  });

const runServerCommand = (params: {
  readonly label: string;
  readonly foregroundMessage: string;
  readonly open: boolean;
  readonly port: Option.Option<number>;
  readonly vcs: Option.Option<Vcs>;
}) =>
  Effect.gen(function* () {
    const d = yield* Display;
    const restoreSignalShutdown = suspendSignalShutdown();
    const server = yield* startServerOrExit({
      port: params.port,
      vcs: params.vcs,
    });
    yield* d.status(`${params.label}: ${server.url}`, "info");
    if (params.open) {
      yield* openBrowser(server.url);
    }
    if (server.reused) {
      yield* d.status(
        "Reusing the server already running for this workspace.",
        "info",
      );
      yield* Effect.sync(restoreSignalShutdown);
      return yield* exitCli(0);
    }
    yield* d.status(params.foregroundMessage, "info");
    return yield* holdOwnedServer(server, restoreSignalShutdown);
  });

/** Hold an owned server until Ctrl+C or a lost lock, then close it. */
const holdOwnedServer = (
  server: KilnServer,
  restoreSignalShutdown: () => void,
) =>
  Effect.gen(function* () {
    const d = yield* Display;
    const lost = yield* Effect.raceFirst(
      Effect.never,
      Effect.promise(() => server.lost),
    );
    yield* d.status(`The server lost the store: ${lost.message}`, "error");
    return yield* exitCli(1);
  }).pipe(
    Effect.ensuring(
      Effect.gen(function* () {
        yield* Effect.tryPromise({
          try: () => server.close(),
          catch: () => undefined,
        }).pipe(Effect.ignore);
        yield* Effect.sync(restoreSignalShutdown);
      }),
    ),
  );

const serveCommand = Command.make(
  "serve",
  {
    port: serverPortOption,
    vcs: serverVcsOption,
    open: openOption,
  },
  ({ port, vcs, open }) =>
    runServerCommand({
      label: "Kiln server",
      foregroundMessage: "Press Ctrl+C to stop the server.",
      open,
      port,
      vcs,
    }),
);

const dashboardCommand = Command.make(
  "dashboard",
  {
    port: serverPortOption,
    vcs: serverVcsOption,
    open: openOption,
  },
  ({ port, vcs, open }) =>
    runServerCommand({
      label: "Dashboard",
      foregroundMessage: "Press Ctrl+C to close the dashboard.",
      open,
      port,
      vcs,
    }),
);

// --- Doctor command ---

const doctorHostOnlyOption = Options.boolean("host-only").pipe(
  Options.withDescription(
    "Only check the host; don't start a sandbox to check the agent in",
  ),
);

/**
 * `kiln doctor` — check that the agent can reach its model, on the host and
 * in a sandbox. The sandbox half starts a real sandbox on the project
 * directory, so it is slower than the host half.
 */
const doctorCommand = Command.make(
  "doctor",
  {
    directory: Args.directory({ name: "directory" }).pipe(
      Args.withDescription("Directory to check (default: current directory)"),
      Args.optional,
    ),
    agent: agentOption,
    model: initModelOption,
    sandbox: sandboxOption,
    hostOnly: doctorHostOnlyOption,
  },
  ({ directory, agent, model, sandbox, hostOnly }) =>
    Effect.gen(function* () {
      const d = yield* Display;
      const cwd = resolve(Option.getOrElse(directory, () => process.cwd()));
      const config = yield* readScaffoldConfig(cwd).pipe(
        Effect.orElseSucceed(() => undefined),
      );
      const context = yield* resolveDoctorContext({
        cwd,
        config,
        overrides: {
          ...(agent._tag === "Some" ? { agent: agent.value } : {}),
          ...(model._tag === "Some" ? { model: model.value } : {}),
          ...(sandbox._tag === "Some" ? { sandbox: sandbox.value } : {}),
        },
      });

      const print = (checks: readonly DoctorCheck[]) =>
        Effect.forEach(
          checks,
          (check) =>
            d.status(formatDoctorCheck(check), doctorSeverity(check.status)),
          { concurrency: 1 },
        );

      const hostFindings = yield* hostChecks(context);
      yield* print(hostFindings);
      const sandboxFindings = hostOnly
        ? []
        : yield* d.spinner(
            "Checking the sandbox...",
            doctorSandboxChecks(context),
          );
      yield* print(sandboxFindings);

      const report = summarizeChecks([...hostFindings, ...sandboxFindings]);
      yield* d.status(
        formatDoctorSummary(report),
        report.failures > 0 ? "error" : "success",
      );
      if (report.failures > 0) {
        return yield* exitCli(1);
      }
    }),
);

// --- Root command ---

const rootCommand = Command.make("kiln", {}, () =>
  Effect.gen(function* () {
    const d = yield* Display;
    yield* d.status(`Kiln v${VERSION}`, "info");
    yield* d.status("Use --help to see available commands.", "info");
  }),
);

export const kiln = rootCommand.pipe(
  Command.withSubcommands([
    initCommand,
    orchestrateCommand,
    jobsCommand,
    serveCommand,
    dashboardCommand,
    doctorCommand,
    dockerCommand,
    podmanCommand,
  ]),
);

export const cli = Command.run(kiln, {
  name: "kiln",
  version: VERSION,
});
