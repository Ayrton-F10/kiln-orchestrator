import {
  Data,
  Deferred,
  Duration,
  Effect,
  Fiber,
  Option,
  Runtime,
} from "effect";
import { AgentStreamEmitter } from "./AgentStreamEmitter.js";
import { carryOpencodeProviderConfig } from "./opencodeSandboxConfig.js";
import { withNativeSandboxHint } from "./kiln/sandboxAgentError.js";
import { Display } from "./Display.js";
import type {
  CapturedRunDiff,
  IterationCompletedEvent,
  RunDiffObserver,
  RunDiffSource,
  RunObserver,
} from "./extensions/RunObserver.js";
import type {
  SandboxProvisioner,
  SandboxProvisionerInput,
  SandboxProvisionerSandbox,
} from "./extensions/SandboxProvisioner.js";
import type {
  SandcastleExtensions,
  VcsChange,
  WorkspaceInfo,
} from "./extensions/types.js";
import { preprocessPrompt } from "./PromptPreprocessor.js";
import {
  AgentError,
  AgentIdleTimeoutError,
  SessionCaptureError,
} from "./errors.js";
import type { SandboxError } from "./errors.js";
import type { SandboxService } from "./SandboxFactory.js";
import { SandboxFactory } from "./SandboxFactory.js";
import { withSandboxLifecycle } from "./SandboxLifecycle.js";
import type { SandboxHooks } from "./SandboxLifecycle.js";
import type { AgentProvider, IterationUsage } from "./AgentProvider.js";
import type { Timeouts } from "./run.js";
import { TextDeltaBuffer } from "./TextDeltaBuffer.js";
import { buildContextWindowLines } from "./ContextWindow.js";
import type { ContextWindow } from "./ContextWindow.js";
import type { BranchStrategy } from "./SandboxProvider.js";
import type { JjCommandRunnerOption } from "./JjWorkspaceManager.js";

export type { ParsedStreamEvent, IterationUsage } from "./AgentProvider.js";

const IDLE_WARNING_INTERVAL_MS = 60_000;

/**
 * The message a failed agent invocation reports: what was run, the exit code,
 * and the error the agent actually reported — on stderr, or in an error event
 * in its own stream.
 *
 * The agent's final message is deliberately not a source here. An agent's
 * summary of the work it did is not a failure reason, and quoting it points the
 * reader at the change under review instead of at the exit code (#92). When
 * the agent reported no error, the message says so; its output stays in the
 * run log.
 */
const agentFailureMessage = (params: {
  readonly providerName: string;
  readonly exitCode: number;
  readonly stderr: string;
  readonly streamError: string | undefined;
}): string => {
  const detail =
    params.stderr.trim() === "" ? (params.streamError ?? "") : params.stderr;
  const head = `${params.providerName} exited with code ${params.exitCode} without signalling completion`;
  return detail.trim() === ""
    ? `${head}. It reported no error; see the run log for its output.`
    : `${head}:\n${detail}`;
};

/**
 * What a non-zero exit means.
 *
 * An agent that signalled completion has finished its work: a CLI that
 * prints the signal and then exits non-zero — a failed tool command at the
 * end of its turn, say — has still done the work. The exit code is reported
 * and the iteration completes, so the work is kept. Without the signal, the
 * exit code fails the iteration, as it always has.
 */
const handleNonZeroExit = (params: {
  readonly providerName: string;
  readonly exitCode: number;
  readonly stderr: string;
  readonly streamError: string | undefined;
  readonly completionDetected: boolean;
  readonly onExitAfterCompletion: (exitCode: number) => void;
  readonly nativeSandbox: boolean;
}): Effect.Effect<void, SandboxError> =>
  params.completionDetected
    ? Effect.sync(() => {
        params.onExitAfterCompletion(params.exitCode);
      })
    : Effect.fail(
        new AgentError({
          message: withNativeSandboxHint(agentFailureMessage(params), {
            agentName: params.providerName,
            nativeSandbox: params.nativeSandbox,
          }),
        }),
      );

const invokeAgent = (
  sandbox: SandboxService,
  sandboxRepoDir: string,
  prompt: string,
  provider: AgentProvider,
  idleTimeoutMs: number,
  completionTimeoutMs: number,
  completionSignals: readonly string[],
  onText: (text: string) => void,
  onToolCall: (name: string, formattedArgs: string) => void,
  onRawLine: (line: string) => void,
  onIdleWarning: (minutes: number) => void,
  onCompletionTimeout: (timeoutMs: number) => void,
  onExitAfterCompletion: (exitCode: number) => void,
  onContextWindow: (contextWindow: ContextWindow) => void,
  idleWarningIntervalMs: number = IDLE_WARNING_INTERVAL_MS,
  resumeSession?: string,
  forkSession?: boolean,
  signal?: AbortSignal,
  nativeSandbox = false,
): Effect.Effect<
  { result: string; sessionId?: string; usage?: IterationUsage },
  SandboxError
> =>
  Effect.gen(function* () {
    let resultText = "";
    // Last error the agent reported in its own stream (see ParsedStreamEvent).
    let streamError: string | undefined;
    let sessionId: string | undefined;
    let usage: IterationUsage | undefined;
    // Accumulated assistant text, in order. Scanned (with resultText) for the
    // completion signal so a hanging process can be force-completed once the
    // signal is in the buffer (see ADR 0019). Kept apart from resultText:
    // some agents (Claude Code) continue one reply across several assistant
    // messages, then repeat only the last one as their final result (#970).
    let accumulatedOutput = "";
    // The iteration's output: the whole streamed text when the final result
    // only repeats its end, else the final result, else `fallback`.
    const getResult = (fallback: string): string => {
      if (resultText !== "" && accumulatedOutput.endsWith(resultText)) {
        return accumulatedOutput;
      }
      // A distinct final result may hold text that was never streamed.
      return resultText === "" ? fallback : resultText;
    };

    // Deferred that fails when the idle timer fires (no signal seen).
    const timeoutSignal = yield* Deferred.make<never, AgentIdleTimeoutError>();
    // Deferred that resolves successfully when the completion-grace timer
    // fires (signal seen but process hasn't exited). Resolving lets the race
    // hand control back to the orchestrator with the buffered output, which
    // still contains the signal so the existing completionSignal check works.
    const completionTimeoutDeferred = yield* Deferred.make<{
      result: string;
      sessionId?: string;
      usage?: IterationUsage;
    }>();
    // Timer and abort callbacks fire outside any fiber; they fork onto the
    // surrounding runtime rather than a fresh default one.
    const runFork = Runtime.runFork(yield* Effect.runtime());
    let timeoutFiber: Fiber.RuntimeFiber<unknown, unknown> | null = null;
    let completionDetected = false;

    // Periodic idle warning state
    let warningFiber: Fiber.RuntimeFiber<unknown, unknown> | null = null;
    let idleMinuteCounter = 0;
    // Set once the race below settles (success, failure, abort, idle or
    // completion timeout). The losing exec may still be streaming — e.g. a
    // `docker exec` outliving the run — and every line would otherwise fork
    // fresh timer fibers nobody interrupts, keeping the host process alive.
    let settled = false;

    const interruptFiber = (
      fiber: Fiber.RuntimeFiber<unknown, unknown> | null,
    ) => {
      if (fiber !== null) {
        runFork(Fiber.interrupt(fiber));
      }
    };

    const startWarningInterval = () => {
      interruptFiber(warningFiber);
      idleMinuteCounter = 0;
      warningFiber = runFork(
        Effect.gen(function* () {
          while (true) {
            yield* Effect.sleep(Duration.millis(idleWarningIntervalMs));
            idleMinuteCounter++;
            onIdleWarning(idleMinuteCounter);
          }
        }),
      );
    };

    const resetTimer = () => {
      interruptFiber(timeoutFiber);
      if (completionDetected) {
        // Post-signal grace window — successful resolution on expiry.
        timeoutFiber = runFork(
          Effect.gen(function* () {
            yield* Effect.sleep(Duration.millis(completionTimeoutMs));
            onCompletionTimeout(completionTimeoutMs);
            yield* Deferred.succeed(completionTimeoutDeferred, {
              result: getResult(accumulatedOutput),
              sessionId,
              usage,
            });
          }),
        );
      } else {
        // Pre-signal idle window — failure on expiry.
        timeoutFiber = runFork(
          Effect.gen(function* () {
            yield* Effect.sleep(Duration.millis(idleTimeoutMs));
            yield* Deferred.fail(
              timeoutSignal,
              new AgentIdleTimeoutError({
                message: `Agent idle for ${idleTimeoutMs / 1000} seconds — no output received. Increase the idleTimeoutSeconds option to allow longer silences.`,
                timeoutMs: idleTimeoutMs,
              }),
            );
          }),
        );
        // Reset warning interval on activity, idle-phase only.
        startWarningInterval();
      }
    };

    // Deferred that will be resolved (as a defect) when the AbortSignal fires.
    // Uses Effect.die so the abort reason propagates as-is to run().
    const abortDeferred = yield* Deferred.make<never>();
    let abortCleanup: (() => void) | null = null;
    if (signal) {
      if (signal.aborted) {
        return yield* Effect.die(signal.reason);
      }
      const onAbort = () => {
        runFork(Deferred.die(abortDeferred, signal.reason));
      };
      signal.addEventListener("abort", onAbort, { once: true });
      abortCleanup = () => {
        signal.removeEventListener("abort", onAbort);
      };
    }

    resetTimer();

    const execEffect = Effect.gen(function* () {
      const printCmd = provider.buildPrintCommand({
        prompt,
        dangerouslySkipPermissions: true,
        resumeSession,
        forkSession,
        nativeSandbox,
      });
      const execResult = yield* sandbox.exec(printCmd.command, {
        onLine: (line) => {
          if (settled) {
            return;
          }
          // Surface the raw line FIRST so verbose mode/forwarders see every
          // stdout line the agent produced, including ones parseStreamLine
          // drops. Errors thrown by the callback are caught by the emitter
          // layer; isolate the parser path here so a broken forwarder cannot
          // skip parsing.
          try {
            onRawLine(line);
          } catch {
            // Swallow — must not skip parsing/timer logic below.
          }
          for (const parsed of provider.parseStreamLine(line)) {
            if (parsed.type === "text") {
              onText(parsed.text);
              accumulatedOutput += parsed.text;
            } else if (parsed.type === "context_window") {
              onContextWindow(parsed.contextWindow);
            } else if (parsed.type === "result") {
              resultText = parsed.result;
            } else if (parsed.type === "tool_call") {
              onToolCall(parsed.name, parsed.args);
            } else if (parsed.type === "session_id") {
              sessionId = parsed.sessionId;
            } else if (parsed.type === "usage") {
              usage = parsed.usage;
            } else if (parsed.type === "error") {
              streamError = parsed.message;
            }
          }
          // Check for the completion signal AFTER parsing this line so the
          // buffers contain everything seen so far. Flip to the
          // completion-grace timer the first time the signal appears.
          if (
            !completionDetected &&
            completionSignals.some(
              (sig) =>
                accumulatedOutput.includes(sig) || resultText.includes(sig),
            )
          ) {
            completionDetected = true;
            interruptFiber(warningFiber);
            warningFiber = null;
          }
          resetTimer();
        },
        cwd: sandboxRepoDir,
        stdin: printCmd.stdin,
      });

      if (execResult.exitCode !== 0) {
        yield* handleNonZeroExit({
          providerName: provider.name,
          exitCode: execResult.exitCode,
          stderr: execResult.stderr,
          streamError,
          completionDetected,
          onExitAfterCompletion,
          nativeSandbox,
        });
      }

      // Some agents (pi, opencode) exit 0 after reporting a failure in their
      // stream. Treat the reported error as authoritative.
      if (streamError !== undefined) {
        return yield* new AgentError({
          message: `${provider.name} reported an error:\n${streamError}`,
        });
      }

      return { result: getResult(execResult.stdout), sessionId, usage };
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          interruptFiber(timeoutFiber);
          timeoutFiber = null;
          interruptFiber(warningFiber);
          warningFiber = null;
        }),
      ),
    );

    let raced: Effect.Effect<
      { result: string; sessionId?: string; usage?: IterationUsage },
      AgentIdleTimeoutError | SandboxError
    > = Effect.raceFirst(execEffect, Deferred.await(timeoutSignal));
    raced = Effect.raceFirst(raced, Deferred.await(completionTimeoutDeferred));
    if (signal) {
      raced = Effect.raceFirst(raced, Deferred.await(abortDeferred));
    }

    return yield* raced.pipe(
      Effect.ensuring(
        Effect.sync(() => {
          settled = true;
          abortCleanup?.();
          interruptFiber(timeoutFiber);
          timeoutFiber = null;
          interruptFiber(warningFiber);
          warningFiber = null;
        }),
      ),
    );
  });

const DEFAULT_COMPLETION_SIGNAL = "<promise>COMPLETE</promise>";
const DEFAULT_IDLE_TIMEOUT_SECONDS = 10 * 60; // 600 seconds
const DEFAULT_COMPLETION_TIMEOUT_SECONDS = 60;

export interface OrchestrateOptions {
  readonly hostRepoDir: string;
  readonly iterations: number;
  readonly hooks?: SandboxHooks;
  readonly prompt: string;
  readonly branch?: string;
  readonly provider: AgentProvider;
  readonly completionSignal?: string | string[];
  /** Idle timeout in seconds. If the agent produces no output for this long, it fails with AgentIdleTimeoutError. Default: 600 (10 minutes) */
  readonly idleTimeoutSeconds?: number;
  /**
   * Grace window in seconds after a completion signal is observed in the
   * agent's output. The agent process is expected to exit shortly after
   * emitting the signal; if it does not (because a spawned child is keeping
   * stdout open — see ADR 0019), this timer fires and the iteration resolves
   * successfully with the buffered output. Resets on every subsequent output
   * line, so trailing data (token-usage events, terminal `result` events,
   * structured-output tags) is still captured. Default: 60 seconds.
   */
  readonly completionTimeoutSeconds?: number;
  /** Optional name for the run, prepended to status messages as [name] */
  readonly name?: string;
  /** @internal Test-only override for the idle warning interval in milliseconds. Default: 60000 (1 minute). */
  readonly _idleWarningIntervalMs?: number;
  /** Resume a prior Claude Code session by ID. Applied to iteration 1 only. */
  readonly resumeSession?: string;
  /**
   * When true alongside `resumeSession`, fork the session instead of mutating
   * it — the parent JSONL stays intact and the agent writes a new session
   * under a fresh id. Applied to iteration 1 only. See ADR 0018.
   */
  readonly forkSession?: boolean;
  /** An AbortSignal that cancels the orchestration when aborted. */
  readonly signal?: AbortSignal;
  /**
   * True when the sandbox is a native one (`bwrap()`, `seatbelt()`), which
   * shares the host's network namespace. Providers that would otherwise use a
   * background service on the host pick a private server instead.
   */
  readonly nativeSandbox?: boolean;
  /** When true, skip prompt expansion (shell expression evaluation). Set for dynamic inline prompts. */
  readonly skipPromptExpansion?: boolean;
  /** Override default timeouts for built-in lifecycle steps. Unset keys keep their defaults. */
  readonly timeouts?: Timeouts;
  /** Forwarded to `withSandboxLifecycle` — see `SandboxLifecycleOptions.keepSourceBranch`. */
  readonly keepSourceBranch?: boolean;
  readonly vcs?: "jj";
  readonly branchStrategy?: BranchStrategy;
  readonly jjStrategy?: "rebase" | "squash" | "merge";
  readonly jjCommandRunner?: JjCommandRunnerOption;
  readonly onRunDiff?: RunDiffObserver;
  readonly onIterationEvent?: (event: {
    readonly type: "iteration_started" | "iteration_completed";
    readonly iteration: number;
    readonly changes?: readonly VcsChange[];
    readonly workspaceName?: string;
  }) => void;
  /** Extension points for the run, including its observers. */
  readonly extensions?: SandcastleExtensions;
  /**
   * Provisioners that prepare a sandbox before the agent runs in it. The
   * `run` entry point supplies the pi catalog provisioner by default, merged
   * with any caller-supplied `extensions.provisioners`.
   */
  readonly provisioners?: readonly SandboxProvisioner[];
  /** Observers notified of this run's lifecycle and diff events. */
  readonly observers?: readonly RunObserver[];
}

const notifyObserver = (
  invoke: () => void | Promise<void>,
): Effect.Effect<void> =>
  Effect.try({
    try: () => invoke(),
    catch: () => undefined,
  }).pipe(
    Effect.flatMap((result) =>
      Effect.tryPromise({
        try: () => Promise.resolve(result),
        catch: () => undefined,
      }),
    ),
    Effect.catchAll(() => Effect.void),
  );

const notifyObservers = <A>(
  observers: readonly RunObserver[],
  invoke: (observer: RunObserver, value: A) => void | Promise<void>,
  value: A,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    for (const observer of observers) {
      yield* notifyObserver(() => invoke(observer, value));
    }
  });

/** The provisioner contract is promise-based; the sandbox itself stays an Effect. */
const runProvisioner = Runtime.runPromise(Runtime.defaultRuntime);

/**
 * The core's Effect-based sandbox service, adapted to the promise-based
 * operations a provisioner's hook receives. Only the two operations a
 * provisioner needs cross the boundary, and `exec` is narrowed to its stdout.
 */
const toProvisionerSandbox = (
  sandbox: SandboxService,
): SandboxProvisionerSandbox => ({
  exec: (command) =>
    runProvisioner(sandbox.exec(command)).then(({ stdout }) => ({ stdout })),
  copyIn: (hostPath, sandboxPath) =>
    runProvisioner(sandbox.copyIn(hostPath, sandboxPath)),
});

/** A concise, human-readable description of a caught failure. */
const describeFailure = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

/** A provisioner hook that threw or rejected; reported, never raised. */
class ProvisionerHookError extends Data.TaggedError("ProvisionerHookError")<{
  readonly cause: unknown;
}> {}

/**
 * Invoke a provisioner's `beforeAgentRun`, swallowing a throw or rejection the
 * same way `notifyObserver` does, so a broken provisioner never fails the run.
 *
 * Swallowing must not hide the failure: `onFailure` surfaces it, so a built-in
 * provisioner that could not prepare the sandbox — pi's model catalog, say —
 * is reported instead of surfacing later as a confusing missing-model error.
 */
const notifyProvisioner = (
  provisioner: SandboxProvisioner,
  input: SandboxProvisionerInput,
  onFailure: (cause: unknown) => Effect.Effect<void>,
): Effect.Effect<void> =>
  Effect.try({
    try: () => provisioner.beforeAgentRun?.(input),
    catch: (cause) => new ProvisionerHookError({ cause }),
  }).pipe(
    Effect.flatMap((result) =>
      Effect.tryPromise({
        try: () => Promise.resolve(result),
        catch: (cause) => new ProvisionerHookError({ cause }),
      }),
    ),
    Effect.catchAll((error) => onFailure(error.cause).pipe(Effect.ignore)),
  );

/** Built-in callbacks first, then extension observers, then direct observers. */
const buildRunObservers = (options: OrchestrateOptions): RunObserver[] => {
  const {
    extensions,
    observers: directObservers,
    onIterationEvent,
    onRunDiff,
  } = options;
  const observers: RunObserver[] = [];
  if (onIterationEvent !== undefined) {
    observers.push({
      id: "sandcastle:iteration-events",
      onIterationStarted: (event) => {
        onIterationEvent({
          type: event.type,
          iteration: event.iteration,
        });
      },
      onIterationCompleted: (event) => {
        onIterationEvent({
          type: event.type,
          iteration: event.iteration,
          changes: event.changes,
          workspaceName: event.workspaceName,
        });
      },
    });
  }
  if (onRunDiff !== undefined) {
    observers.push({
      id: "sandcastle:run-diff",
      onRunDiff: (diff) => onRunDiff(diff),
    });
  }
  observers.push(...(extensions?.observers ?? []), ...(directObservers ?? []));
  return observers;
};

/** Tell observers about a workspace, once per run. */
const notifyWorkspaceOnce = (params: {
  readonly observers: readonly RunObserver[];
  readonly workspaceName: string | undefined;
  readonly workspacePath: string | undefined;
  readonly notifiedWorkspaces: Set<string>;
}): Effect.Effect<void> =>
  Effect.gen(function* () {
    const { observers, workspaceName, workspacePath, notifiedWorkspaces } =
      params;
    if (
      workspaceName === undefined ||
      workspaceName === "" ||
      notifiedWorkspaces.has(workspaceName)
    ) {
      return;
    }
    notifiedWorkspaces.add(workspaceName);
    yield* notifyObservers(
      observers,
      (observer, workspace: WorkspaceInfo) =>
        observer.onWorkspaceCreated?.(workspace),
      { name: workspaceName, path: workspacePath },
    );
  });

/** Tell observers an iteration's lifecycle has finished. */
const notifyIterationCompleted = (params: {
  readonly observers: readonly RunObserver[];
  readonly iteration: number;
  readonly changes: VcsChange[] | undefined;
  readonly workspaceName: string | undefined;
  readonly workspacePath: string | undefined;
  readonly recordedDiff: CapturedRunDiff | undefined;
  readonly notifiedWorkspaces: Set<string>;
}): Effect.Effect<void> =>
  Effect.gen(function* () {
    const {
      observers,
      iteration,
      changes,
      workspaceName,
      workspacePath,
      recordedDiff,
      notifiedWorkspaces,
    } = params;
    yield* notifyWorkspaceOnce({
      observers,
      workspaceName,
      workspacePath,
      notifiedWorkspaces,
    });
    if (recordedDiff !== undefined) {
      yield* notifyObservers(
        observers,
        (observer, diff: CapturedRunDiff) => observer.onRunDiff?.(diff),
        recordedDiff,
      );
    }
    yield* notifyObservers(
      observers,
      (observer, event: IterationCompletedEvent) =>
        observer.onIterationCompleted?.(event),
      {
        type: "iteration_completed",
        iteration,
        changes,
        workspaceName,
      },
    );
  });

/** Per-iteration result carrying an optional session ID. */
export interface IterationResult {
  /** Claude Code session ID extracted from the init line, or undefined for non-Claude agents. */
  readonly sessionId?: string;
  /** Absolute host path to the captured session JSONL, or undefined when capture is disabled or provider is non-Claude. */
  readonly sessionFilePath?: string;
  /** Token usage snapshot from the last assistant message in the session, or undefined when capture is disabled or provider does not support usage parsing. */
  readonly usage?: IterationUsage;
  /** Input tokens of the iteration's last model call (cache included), plus the model's limit when the agent reports it. Undefined when the agent reports no per-call figure. */
  readonly contextWindow?: ContextWindow;
}

export interface OrchestrateResult {
  /** Per-iteration results (use `iterations.length` for the count). */
  readonly iterations: IterationResult[];
  /** The matched completion signal string, or undefined if none fired. */
  readonly completionSignal?: string;
  readonly stdout: string;
  readonly commits: { sha: string }[];
  readonly changes?: VcsChange[];
  readonly bookmark?: string;
  readonly workspaceName?: string;
  readonly hasConflicts?: boolean;
  readonly branch: string;
  /** Host path to the preserved worktree from the last iteration, set when the worktree was left behind due to uncommitted changes on a successful run. */
  readonly preservedWorktreePath?: string;
}

export const orchestrate = (
  options: OrchestrateOptions,
): Effect.Effect<
  OrchestrateResult,
  SandboxError,
  SandboxFactory | Display | AgentStreamEmitter
> => {
  const idleTimeoutMs =
    (options.idleTimeoutSeconds ?? DEFAULT_IDLE_TIMEOUT_SECONDS) * 1000;
  const completionTimeoutMs =
    (options.completionTimeoutSeconds ?? DEFAULT_COMPLETION_TIMEOUT_SECONDS) *
    1000;
  return Effect.gen(function* () {
    const factory = yield* SandboxFactory;
    const display = yield* Display;
    const streamEmitter = yield* AgentStreamEmitter;
    // The agent's stream callbacks fire outside any fiber; they fork their
    // display and emitter effects onto the surrounding runtime.
    const runFork = Runtime.runFork(yield* Effect.runtime());
    const { hostRepoDir, iterations, hooks, prompt, branch, provider } =
      options;
    const { sessionStorage } = provider;
    let completionSignals: string[];
    if (options.completionSignal === undefined) {
      completionSignals = [DEFAULT_COMPLETION_SIGNAL];
    } else if (Array.isArray(options.completionSignal)) {
      completionSignals = options.completionSignal;
    } else {
      completionSignals = [options.completionSignal];
    }

    const label = (msg: string): string =>
      options.name !== undefined && options.name !== ""
        ? `[${options.name}] ${msg}`
        : msg;

    const allCommits: { sha: string }[] = [];
    const allChanges: VcsChange[] = [];
    let bookmark: string | undefined;
    let workspaceName: string | undefined;
    let hasConflicts = false;
    const allIterations: IterationResult[] = [];
    let allStdout = "";
    let resolvedBranch = "";
    let iterationPreservedPath: string | undefined;
    let diffBaseline: string | undefined;
    const notifiedWorkspaces = new Set<string>();

    // Existing callbacks are observers too, so the core has one notification
    // path. They come first so user observers see the same events.
    const observers = buildRunObservers(options);

    // Helper: check abort signal and bail via defect so run() can
    // re-throw the signal's reason verbatim (no Sandcastle wrapping).
    const checkAbort = (): Effect.Effect<void> =>
      options.signal?.aborted === true
        ? Effect.die(options.signal.reason)
        : Effect.void;

    // The sandboxes this orchestration has prepared, so an agent's
    // host-side configuration is copied into each of them once.
    const preparedSandboxes = new WeakSet();

    // The sandboxes that have been given the host's opencode provider
    // definitions, so each is given them once.
    const providerConfiguredSandboxes = new WeakSet();

    // The diff captured by the lifecycle in the current iteration.
    const iterationDiff: { current: CapturedRunDiff | undefined } = {
      current: undefined,
    };
    const diffObserver = observers.find(
      (observer) => observer.captureDiff !== undefined,
    );
    const captureRecordedDiff =
      diffObserver?.captureDiff === undefined
        ? undefined
        : (source: RunDiffSource): Effect.Effect<void> =>
            Effect.gen(function* () {
              diffBaseline ??= source.iterationBase;
              const baseline = diffBaseline;
              const captured = yield* Effect.try({
                try: () => diffObserver.captureDiff?.(source, baseline),
                catch: () => undefined,
              }).pipe(
                Effect.flatMap((diff) =>
                  Effect.tryPromise({
                    try: () => Promise.resolve(diff),
                    catch: () => undefined,
                  }),
                ),
                Effect.option,
              );
              iterationDiff.current = Option.getOrUndefined(captured);
            });

    for (let i = 1; i <= iterations; i++) {
      iterationDiff.current = undefined;
      let iterationWorkspacePath: string | undefined;
      yield* checkAbort();
      yield* display.status(label(`Iteration ${i}/${iterations}`), "info");
      yield* notifyObservers(
        observers,
        (observer, event) => observer.onIterationStarted?.(event),
        { type: "iteration_started" as const, iteration: i },
      );

      const sandboxResult = yield* factory
        .withSandbox(
          (
            { hostWorktreePath, sandboxRepoPath, applyToHost, bindMountHandle },
            sandbox,
          ) => {
            iterationWorkspacePath = hostWorktreePath;
            return withSandboxLifecycle(
              {
                hostRepoDir,
                sandboxRepoDir: sandboxRepoPath,
                hooks,
                branch,
                hostWorktreePath,
                applyToHost,
                signal: options.signal,
                timeouts: options.timeouts,
                keepSourceBranch: options.keepSourceBranch,
                vcs: options.vcs,
                branchStrategy: options.branchStrategy,
                jjStrategy: options.jjStrategy,
                jjCommandRunner: options.jjCommandRunner,
                captureRecordedDiff,
              },
              sandbox,
              (ctx) =>
                Effect.gen(function* () {
                  // Each provisioner prepares the sandbox once, before the
                  // agent runs in it: host-side configuration the agent needs,
                  // like pi's model catalog, is missing from a sandbox's
                  // private home. A provisioner that throws or rejects is
                  // swallowed, like an observer, but the failure is surfaced
                  // on the display so it is not lost.
                  if (!preparedSandboxes.has(sandbox)) {
                    const provisionerInput: SandboxProvisionerInput = {
                      sandbox: toProvisionerSandbox(sandbox),
                      agent: provider,
                      repoDir: sandboxRepoPath,
                      sandboxHomedir: bindMountHandle?.sandboxHomedir,
                    };
                    for (const provisioner of options.provisioners ?? []) {
                      yield* notifyProvisioner(
                        provisioner,
                        provisionerInput,
                        (cause) =>
                          display.status(
                            label(
                              `Provisioner ${provisioner.id} failed; continuing — ${describeFailure(cause)}`,
                            ),
                            "warn",
                          ),
                      );
                    }
                    preparedSandboxes.add(sandbox);
                  }
                  // OpenCode resolves a `provider/model` id against the
                  // providers in its config file, which a sandbox's private
                  // home does not have either. Carry the provider
                  // definitions, so a model the host reaches through a
                  // configured provider is reachable in the sandbox too.
                  if (!providerConfiguredSandboxes.has(sandbox)) {
                    yield* carryOpencodeProviderConfig({
                      sandbox,
                      handle: bindMountHandle,
                    }).pipe(Effect.orElseSucceed(() => undefined));
                    providerConfiguredSandboxes.add(sandbox);
                  }
                  // Resume session: transfer JSONL from host to sandbox before iteration 1
                  const iterationResumeSession =
                    i === 1 ? options.resumeSession : undefined;
                  const iterationForkSession =
                    i === 1 ? options.forkSession : undefined;
                  if (
                    iterationResumeSession !== undefined &&
                    iterationResumeSession !== "" &&
                    bindMountHandle &&
                    sessionStorage
                  ) {
                    yield* display.status(label("Resuming session"), "info");
                    yield* Effect.tryPromise({
                      try: () =>
                        sessionStorage.resumeIntoSandbox({
                          hostCwd: hostRepoDir,
                          sandboxCwd: ctx.sandboxRepoDir,
                          sessionId: iterationResumeSession,
                          handle: bindMountHandle,
                        }),
                      catch: (e) =>
                        new SessionCaptureError({
                          message: `Session resume failed: ${e instanceof Error ? e.message : String(e)}`,
                          sessionId: iterationResumeSession,
                        }),
                    });
                  }

                  // Preprocess prompt (run !`command` expressions inside sandbox).
                  // Inline prompts pass through literally — skip expansion.
                  const fullPrompt =
                    options.skipPromptExpansion === true
                      ? prompt
                      : yield* preprocessPrompt(
                          prompt,
                          ctx.sandbox,
                          ctx.sandboxRepoDir,
                        );

                  yield* display.status(label("Agent started"), "success");

                  // Invoke the agent — buffer text deltas so Pi's single-token
                  // chunks are displayed as readable multi-word lines.
                  const textBuffer = new TextDeltaBuffer((chunk) => {
                    runFork(display.textChunk(chunk));
                    runFork(
                      streamEmitter.emit({
                        type: "text",
                        message: chunk,
                        iteration: i,
                        timestamp: new Date(),
                      }),
                    );
                  });
                  const onText = (text: string) => {
                    textBuffer.write(text);
                  };
                  const onToolCall = (name: string, formattedArgs: string) => {
                    textBuffer.flush();
                    runFork(display.toolCall(name, formattedArgs));
                    runFork(
                      streamEmitter.emit({
                        type: "toolCall",
                        name,
                        formattedArgs,
                        iteration: i,
                        timestamp: new Date(),
                      }),
                    );
                  };
                  const onRawLine = (line: string) => {
                    runFork(
                      streamEmitter.emit({
                        type: "raw",
                        line,
                        iteration: i,
                        timestamp: new Date(),
                      }),
                    );
                  };
                  const onIdleWarning = (minutes: number) => {
                    const msg =
                      minutes === 1
                        ? "Agent idle for 1 minute"
                        : `Agent idle for ${minutes} minutes`;
                    runFork(display.status(label(msg), "warn"));
                  };
                  const onCompletionTimeout = (timeoutMs: number) => {
                    runFork(
                      display.status(
                        label(
                          `Completion signal seen but agent process is hanging — force-completing after ${timeoutMs / 1000}s grace window.`,
                        ),
                        "warn",
                      ),
                    );
                  };
                  // Last call wins: each event is one model call, and the last
                  // call's input is the context size (see ContextWindow).
                  let contextWindow: ContextWindow | undefined;
                  const onContextWindow = (cw: ContextWindow) => {
                    contextWindow = cw;
                  };
                  const {
                    result: agentOutput,
                    sessionId,
                    usage: streamUsage,
                  } = yield* invokeAgent(
                    ctx.sandbox,
                    ctx.sandboxRepoDir,
                    fullPrompt,
                    provider,
                    idleTimeoutMs,
                    completionTimeoutMs,
                    completionSignals,
                    onText,
                    onToolCall,
                    onRawLine,
                    onIdleWarning,
                    onCompletionTimeout,
                    (exitCode: number) => {
                      runFork(
                        display.status(
                          label(
                            `Agent signalled completion and then exited with code ${exitCode} — keeping its work.`,
                          ),
                          "warn",
                        ),
                      );
                    },
                    onContextWindow,
                    options._idleWarningIntervalMs,
                    iterationResumeSession,
                    iterationForkSession,
                    options.signal,
                    options.nativeSandbox === true,
                  );

                  // Flush any remaining buffered text deltas
                  textBuffer.dispose();

                  yield* display.status(label("Agent stopped"), "info");

                  // Capture session while sandbox is still alive. Usage from the
                  // stream (e.g. Codex's turn.completed) is the baseline; a
                  // session-parsed value below overrides it when available.
                  let sessionFilePath: string | undefined;
                  let usage: IterationUsage | undefined = streamUsage;
                  if (
                    provider.captureSessions &&
                    sessionStorage &&
                    sessionId !== undefined &&
                    sessionId !== "" &&
                    bindMountHandle
                  ) {
                    yield* display.status(label("Capturing session"), "info");
                    yield* Effect.tryPromise({
                      try: () =>
                        sessionStorage.captureToHost({
                          hostCwd: hostRepoDir,
                          sandboxCwd: ctx.sandboxRepoDir,
                          sessionId,
                          handle: bindMountHandle,
                        }),
                      catch: (e) =>
                        new SessionCaptureError({
                          message: `Session capture failed: ${e instanceof Error ? e.message : String(e)}`,
                          sessionId,
                        }),
                    });
                    sessionFilePath = sessionStorage.hostSessionFilePath(
                      hostRepoDir,
                      sessionId,
                    );

                    // Parse token usage and the context window from the
                    // captured session JSONL
                    if (
                      provider.parseSessionUsage ||
                      provider.parseSessionContextWindow
                    ) {
                      const content = yield* Effect.promise(() =>
                        sessionStorage
                          .readHostSession(hostRepoDir, sessionId)
                          .catch(() => undefined as string | undefined),
                      );
                      if (content !== undefined && content !== "") {
                        const parsedUsage =
                          provider.parseSessionUsage?.(content);
                        if (parsedUsage) {
                          usage = parsedUsage;
                        }
                        const parsedContextWindow =
                          provider.parseSessionContextWindow?.(content);
                        if (parsedContextWindow) {
                          contextWindow = parsedContextWindow;
                        }
                      }
                    }
                  }

                  // Check completion signal
                  const matchedSignal = completionSignals.find((sig) =>
                    agentOutput.includes(sig),
                  );
                  return {
                    completionSignal: matchedSignal,
                    stdout: agentOutput,
                    sessionId,
                    sessionFilePath,
                    usage,
                    contextWindow,
                  } as const;
                }),
            );
          },
        )
        .pipe(
          // A failed iteration ends the run before run() prints the context
          // window lines, so print the completed iterations' lines here.
          Effect.tapError(() =>
            Effect.forEach(buildContextWindowLines(allIterations), (line) =>
              display.text(line),
            ),
          ),
        );

      const lifecycleResult = sandboxResult.value;
      iterationPreservedPath = sandboxResult.preservedWorktreePath;

      allCommits.push(...lifecycleResult.commits);
      allChanges.push(...(lifecycleResult.changes ?? []));
      bookmark = lifecycleResult.bookmark ?? bookmark;
      workspaceName = lifecycleResult.workspaceName ?? workspaceName;
      hasConflicts ||= lifecycleResult.hasConflicts === true;
      yield* notifyIterationCompleted({
        observers,
        iteration: i,
        changes: lifecycleResult.changes,
        workspaceName: lifecycleResult.workspaceName,
        workspacePath: iterationWorkspacePath,
        recordedDiff: iterationDiff.current,
        notifiedWorkspaces,
      });
      allStdout += lifecycleResult.result.stdout;
      resolvedBranch = lifecycleResult.branch;

      allIterations.push({
        sessionId: lifecycleResult.result.sessionId,
        sessionFilePath: lifecycleResult.result.sessionFilePath,
        usage: lifecycleResult.result.usage,
        contextWindow: lifecycleResult.result.contextWindow,
      });

      if (lifecycleResult.result.completionSignal !== undefined) {
        yield* display.status(
          label(`Agent signaled completion after ${i} iteration(s).`),
          "success",
        );
        return {
          iterations: allIterations,
          completionSignal: lifecycleResult.result.completionSignal,
          stdout: allStdout,
          commits: allCommits,
          changes: allChanges,
          bookmark,
          workspaceName,
          hasConflicts,
          branch: resolvedBranch,
          preservedWorktreePath: iterationPreservedPath,
        };
      }
    }

    yield* display.status(
      label(`Reached max iterations (${iterations}).`),
      "info",
    );
    return {
      iterations: allIterations,
      completionSignal: undefined,
      stdout: allStdout,
      commits: allCommits,
      changes: allChanges,
      bookmark,
      workspaceName,
      hasConflicts,
      branch: resolvedBranch,
      preservedWorktreePath: iterationPreservedPath,
    };
  });
};
