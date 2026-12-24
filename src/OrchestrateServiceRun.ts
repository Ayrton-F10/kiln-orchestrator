import type { FileSystem } from "@effect/platform";
import { Cause, Effect, Exit } from "effect";
import type { SandcastleDashboard } from "./dashboard/types.js";
import { Display } from "./kiln/display/Display.js";
import type { DisplayService } from "./kiln/display/Display.js";
import { canonicalIssueRef } from "./kiln/adapters/issueReferences.js";
import {
  openDashboard,
  installInterrupts,
} from "./OrchestrateServiceDashboard.js";
import type { InterruptHooks } from "./OrchestrateServiceDashboard.js";
import {
  describeError,
  hostGit,
  makeAgentProvider,
  makeOrchestrationSandboxProvider,
  openCascadeGateway,
  OrchestrateError,
} from "./orchestrate/index.js";
import type {
  CascadeGateway,
  makeSandboxProvider,
  OrchestrateConfig,
  OrchestrateTask,
} from "./orchestrate/index.js";

import { prepareOrchestration } from "./OrchestrateServicePrepare.js";
import type {
  OrchestrateRepoOptions,
  PreparedOrchestration,
} from "./OrchestrateServicePrepare.js";

import { runOrchestrationPhases } from "./OrchestrateServicePhases.js";
import {
  finishOrchestration,
  printSummary,
} from "./OrchestrateServiceShared.js";
import type { OrchestrationState } from "./OrchestrateServiceShared.js";

type Agent = ReturnType<typeof makeAgentProvider>;
type SandboxProviderFactory = ReturnType<typeof makeSandboxProvider>;
type MakeSandbox = () => Effect.Effect<
  SandboxProviderFactory,
  OrchestrateError
>;

interface Runtime {
  readonly orchestrationId: string;
  readonly orchestrationName: string;
  readonly baseRef: string;
  readonly agent: Agent;
  readonly cascade: CascadeGateway | undefined;
  readonly makeSandbox: MakeSandbox;
  readonly controller: AbortController;
  readonly signal: AbortSignal;
}

const orchestrationNameFor = (
  options: OrchestrateRepoOptions,
  directTask: OrchestrateTask | undefined,
): string => {
  if (options.name !== undefined && options.name.trim() !== "") {
    return options.name;
  }
  const fileName = options.taskFile.split(/[\\/]/u).at(-1) ?? "";
  return directTask?.title ?? fileName.replace(/\.md$/u, "");
};

const resolveBaseRef = (
  options: OrchestrateRepoOptions,
  config: OrchestrateConfig,
): Effect.Effect<string, OrchestrateError> => {
  const checkpointBase = options.retryRun?.checkpoint?.baseRef;
  if (checkpointBase !== undefined) {
    return Effect.succeed(checkpointBase);
  }
  if (config.vcs !== "git") {
    return Effect.succeed("");
  }
  return hostGit(["rev-parse", "HEAD"], options.cwd).pipe(
    Effect.map((sha) => sha.trim()),
    Effect.mapError(
      (error) =>
        new OrchestrateError({
          message: `Could not read HEAD: ${describeError(error)}`,
        }),
    ),
  );
};

const makeSandboxFactory =
  (config: OrchestrateConfig): MakeSandbox =>
  () =>
    Effect.try({
      try: () => makeOrchestrationSandboxProvider(config),
      catch: (error) => new OrchestrateError({ message: describeError(error) }),
    });

const createRuntime = (
  options: OrchestrateRepoOptions,
  prepared: PreparedOrchestration,
): Effect.Effect<Runtime, OrchestrateError> =>
  Effect.gen(function* () {
    const orchestrationId = options.orchestrationId ?? crypto.randomUUID();
    const orchestrationName = orchestrationNameFor(
      options,
      prepared.directTask,
    );
    const baseRef = yield* resolveBaseRef(options, prepared.config);
    const cascade = yield* openCascadeGateway(prepared.config);
    const agent = yield* Effect.try({
      try: () =>
        makeAgentProvider(prepared.config.agent, prepared.config.model),
      catch: (error) => new OrchestrateError({ message: describeError(error) }),
    });
    const controller = new AbortController();
    const signal =
      options.signal === undefined
        ? controller.signal
        : AbortSignal.any([controller.signal, options.signal]);
    return {
      orchestrationId,
      orchestrationName,
      baseRef,
      agent,
      cascade,
      makeSandbox: makeSandboxFactory(prepared.config),
      controller,
      signal,
    };
  });

const cleanupOrchestration = (params: {
  readonly options: OrchestrateRepoOptions;
  readonly dashboard: SandcastleDashboard;
  readonly display: DisplayService;
  readonly state: OrchestrationState;
  readonly onInterrupt: () => void;
  readonly restoreSignalShutdown: (() => void) | undefined;
}): Effect.Effect<void> =>
  Effect.gen(function* () {
    const { options, dashboard, display, state } = params;
    if (options.dashboard === undefined) {
      yield* Effect.tryPromise({
        try: () => dashboard.close(),
        catch: (error) =>
          new OrchestrateError({
            message: `Could not close the dashboard: ${describeError(error)}`,
          }),
      }).pipe(Effect.ignore);
    }
    yield* printSummary(display, state.results);
    yield* Effect.sync(() => {
      process.off("SIGINT", params.onInterrupt);
      process.off("SIGTERM", params.onInterrupt);
      params.restoreSignalShutdown?.();
    });
  });

const reportExit = (params: {
  readonly exit: Exit.Exit<void, OrchestrateError>;
  readonly dashboard: SandcastleDashboard;
  readonly state: OrchestrationState;
  readonly orchestrationId: string;
  readonly signal: AbortSignal;
  readonly controller: AbortController;
}): Effect.Effect<void> =>
  Effect.gen(function* () {
    if (Exit.isSuccess(params.exit)) {
      return;
    }
    if (Cause.isInterruptedOnly(params.exit.cause)) {
      params.controller.abort();
      return;
    }
    yield* finishOrchestration({
      dashboard: params.dashboard,
      state: params.state,
      orchestrationId: params.orchestrationId,
      signal: params.signal,
      error: describeError(Cause.squash(params.exit.cause)),
    });
  });

const phasesParams = (params: {
  readonly options: OrchestrateRepoOptions;
  readonly prepared: PreparedOrchestration;
  readonly runtime: Runtime;
  readonly dashboard: SandcastleDashboard;
  readonly display: DisplayService;
  readonly state: OrchestrationState;
  readonly interrupts: InterruptHooks;
}) => {
  const { options, prepared, runtime, dashboard, display, state } = params;
  const { interrupts } = params;
  return {
    cwd: options.cwd,
    taskFile: options.taskFile,
    config: prepared.config,
    taskDocument: prepared.taskDocument,
    directTask: prepared.directTask,
    bookmark: prepared.bookmark,
    dashboard,
    display,
    agent: runtime.agent,
    cascade: runtime.cascade,
    makeSandbox: runtime.makeSandbox,
    orchestrationId: runtime.orchestrationId,
    orchestrationName: runtime.orchestrationName,
    baseRef: runtime.baseRef,
    signal: runtime.signal,
    state,
    attachedDashboard: options.dashboard !== undefined,
    retryRun: options.retryRun,
    issueRef:
      options.flags.issue === undefined
        ? undefined
        : canonicalIssueRef(options.flags.issue),
    waitForInterrupt: interrupts.waitForInterrupt,
  };
};

const runPhasesWithGuards = (params: {
  readonly options: OrchestrateRepoOptions;
  readonly prepared: PreparedOrchestration;
  readonly runtime: Runtime;
  readonly dashboard: SandcastleDashboard;
  readonly display: DisplayService;
  readonly state: OrchestrationState;
  readonly interrupts: InterruptHooks;
}): Effect.Effect<void, OrchestrateError, FileSystem.FileSystem> => {
  const { options, prepared, runtime, dashboard, display, state, interrupts } =
    params;
  return runOrchestrationPhases(
    phasesParams({
      options,
      prepared,
      runtime,
      dashboard,
      display,
      state,
      interrupts,
    }),
  ).pipe(
    Effect.onExit((exit) =>
      reportExit({
        exit,
        dashboard,
        state,
        orchestrationId: runtime.orchestrationId,
        signal: runtime.signal,
        controller: runtime.controller,
      }),
    ),
    Effect.ensuring(
      cleanupOrchestration({
        options,
        dashboard,
        display,
        state,
        onInterrupt: interrupts.onInterrupt,
        restoreSignalShutdown: interrupts.restoreSignalShutdown,
      }),
    ),
  );
};

/**
 * Run one orchestration in the current repository. The dashboard stays open
 * until SIGINT; the final table is printed when it closes.
 */
export const orchestrateRepo = (
  options: OrchestrateRepoOptions,
): Effect.Effect<void, OrchestrateError, FileSystem.FileSystem | Display> =>
  Effect.gen(function* () {
    const display = yield* Display;
    const prepared = yield* prepareOrchestration(options);
    const runtime = yield* createRuntime(options, prepared);
    const dashboard = yield* openDashboard(options, prepared.config);
    const interrupts = installInterrupts({
      options,
      dashboard,
      controller: runtime.controller,
    });
    const state: OrchestrationState = { results: [], finished: false };
    yield* runPhasesWithGuards({
      options,
      prepared,
      runtime,
      dashboard,
      display,
      state,
      interrupts,
    });
    if (options.dashboard === undefined) {
      yield* Effect.sync((): void => {
        process.exit(0);
      });
    }
  });
