import { Console, Effect, Exit } from "effect";
import { Display } from "./Display.js";
import type { SandboxError } from "./errors.js";
import { hostGit } from "./hostGit.js";
import {
  collectCommitsLogged,
  mergeTempBranch,
  readHostCurrentBranch,
  readHostIdentity,
} from "./lifecycleHostGit.js";
import { runOnSandboxReadyHooks, setUpSandboxGit } from "./sandboxSetup.js";
import { countCommitsToSync as countCommitsForTransfer } from "./syncOut.js";
import type { SandboxService } from "./SandboxFactory.js";
import type {
  SandboxContext,
  SandboxLifecycleOptions,
  SandboxLifecycleResult,
} from "./SandboxLifecycle.js";

const GIT_SETUP_TIMEOUT_MS = 10_000;
const COMMIT_COLLECTION_TIMEOUT_MS = 30_000;
const MERGE_TO_HOST_TIMEOUT_MS = 30_000;

/** One lifecycle's resolved settings, shared by its steps. */
interface LifecycleRun {
  readonly options: SandboxLifecycleOptions;
  readonly sandbox: SandboxService;
  readonly gitSetupTimeoutMs: number;
  readonly commitCollectionTimeoutMs: number;
  readonly mergeToHostTimeoutMs: number;
  /** The caller's signal, or a never-aborted one so hooks can reference it
   *  unconditionally without null-checking. */
  readonly signal: AbortSignal;
  /** For host-side operations: hostWorktreePath (the real path on the host)
   *  instead of sandboxRepoDir (which may be a sandbox path like
   *  /home/agent/workspace). */
  readonly hostSideWorktreePath: string;
}

const resolveRun = (
  options: SandboxLifecycleOptions,
  sandbox: SandboxService,
): LifecycleRun => ({
  options,
  sandbox,
  // Resolve effective timeouts, falling back to the built-in defaults.
  gitSetupTimeoutMs: options.timeouts?.gitSetupMs ?? GIT_SETUP_TIMEOUT_MS,
  commitCollectionTimeoutMs:
    options.timeouts?.commitCollectionMs ?? COMMIT_COLLECTION_TIMEOUT_MS,
  mergeToHostTimeoutMs:
    options.timeouts?.mergeToHostMs ?? MERGE_TO_HOST_TIMEOUT_MS,
  signal: options.signal ?? new AbortController().signal,
  hostSideWorktreePath: options.hostWorktreePath ?? options.sandboxRepoDir,
});

/**
 * Sets up git in the sandbox and runs the onSandboxReady hooks. Returns the
 * branch the sandbox's repo is on.
 */
const setUpSandbox = (
  run: LifecycleRun,
  identity: { name: string; email: string },
): Effect.Effect<string, SandboxError, Display> =>
  Effect.gen(function* () {
    const display = yield* Display;
    const { sandbox, options } = run;
    const { sandboxRepoDir, hooks } = options;
    return yield* display.taskLog("Setting up sandbox", (message) =>
      Effect.gen(function* () {
        const resolvedBranch = yield* setUpSandboxGit({
          sandbox,
          sandboxRepoDir,
          gitSetupTimeoutMs: run.gitSetupTimeoutMs,
          identity,
        });

        const sandboxHooks = hooks?.sandbox?.onSandboxReady ?? [];
        const hostHooks = hooks?.host?.onSandboxReady ?? [];
        for (const hook of sandboxHooks) {
          message(hook.command);
        }
        for (const hook of hostHooks) {
          message(`[host] ${hook.command}`);
        }

        yield* runOnSandboxReadyHooks({
          sandbox,
          sandboxRepoDir,
          hostWorktreePath: run.hostSideWorktreePath,
          signal: run.signal,
          sandboxHooks,
          hostHooks,
        });
        return resolvedBranch;
      }),
    );
  });

/**
 * Syncs changes from sandbox to host worktree (isolated sandbox only).
 * The count resolves the base from the same sandbox-owned ref `syncOut`
 * uses, so on run 2+ we don't anchor to the host's `am`-rewritten HEAD
 * (which the sandbox has never seen) and silently degrade to 0.
 */
const syncToHost = (
  run: LifecycleRun,
  baseHead: string,
): Effect.Effect<void, SandboxError, Display> =>
  Effect.gen(function* () {
    const { applyToHost, sandboxRepoDir } = run.options;
    if (!applyToHost) {
      return;
    }
    const display = yield* Display;
    const commitCount = yield* countCommitsForTransfer(
      run.sandbox,
      sandboxRepoDir,
      baseHead,
    );

    yield* display.taskLog(
      commitCount > 0
        ? `Syncing ${commitCount} commit${commitCount === 1 ? "" : "s"} to host`
        : "No commits to sync out",
      () => applyToHost(),
    );
  });

/**
 * Temp branch mode: merges the temp branch into the host's branch and
 * returns the commits now on it.
 */
const mergeBack = (
  run: LifecycleRun,
  branches: {
    readonly baseHead: string;
    readonly tempBranch: string;
    readonly hostBranch: string;
  },
): Effect.Effect<{ sha: string }[], SandboxError, Display> =>
  Effect.gen(function* () {
    const { baseHead } = branches;
    // Check if there are any new commits on the temp branch
    const hasNewCommits = yield* hostGit(
      ["rev-list", `${baseHead}..HEAD`, "--count"],
      run.hostSideWorktreePath,
    ).pipe(
      Effect.map((stdout) => Math.trunc(Number(stdout.trim())) > 0),
      Effect.orElseSucceed(() => false),
    );
    yield* mergeTempBranch({
      sandbox: run.sandbox,
      sandboxRepoDir: run.options.sandboxRepoDir,
      hostRepoDir: run.options.hostRepoDir,
      keepSourceBranch: run.options.keepSourceBranch === true,
      mergeToHostTimeoutMs: run.mergeToHostTimeoutMs,
      hasNewCommits,
      tempBranch: branches.tempBranch,
      hostBranch: branches.hostBranch,
    });
    // Collect the commits now on the host branch
    return yield* collectCommitsLogged(
      `${baseHead}..HEAD`,
      run.options.hostRepoDir,
      run.commitCollectionTimeoutMs,
    );
  });

interface FinishOptions<A> {
  readonly run: LifecycleRun;
  readonly baseHead: string;
  readonly result: A;
  readonly targetBranch: string;
  readonly tempBranch: string;
  readonly hostCurrentBranch: string | null;
}

/**
 * Merges this run's commits onto the host branch and collects them. An
 * explicit branch (no host branch) keeps the commits on the target branch.
 */
const finishLifecycle = <A>(
  finish: FinishOptions<A>,
): Effect.Effect<SandboxLifecycleResult<A>, SandboxError, Display> =>
  Effect.gen(function* () {
    const { baseHead, hostCurrentBranch, result, run, targetBranch } = finish;
    if (hostCurrentBranch === null) {
      const commits = yield* collectCommitsLogged(
        `${baseHead}..refs/heads/${targetBranch}`,
        run.options.hostRepoDir,
        run.commitCollectionTimeoutMs,
      );
      return { result, branch: targetBranch, commits };
    }

    const commits = yield* mergeBack(run, {
      baseHead,
      tempBranch: finish.tempBranch,
      hostBranch: hostCurrentBranch,
    });
    return { result, branch: hostCurrentBranch, commits };
  });

export const withGitLifecycle = <A>(
  options: SandboxLifecycleOptions,
  sandbox: SandboxService,
  work: (ctx: SandboxContext) => Effect.Effect<A, SandboxError, Display>,
): Effect.Effect<SandboxLifecycleResult<A>, SandboxError, Display> =>
  Effect.gen(function* () {
    const run = resolveRun(options, sandbox);
    const { sandboxRepoDir } = options;

    const hostCurrentBranch = yield* readHostCurrentBranch(options);
    // Read host git identity before entering the sandbox
    const identity = yield* readHostIdentity(options.hostRepoDir);
    const resolvedBranch = yield* setUpSandbox(run, identity);
    const targetBranch = options.branch ?? resolvedBranch;

    // Record base HEAD from the host worktree (not the sandbox).
    // For bind-mount providers, these are the same. For isolated providers,
    // the host-side SHA is the correct baseline for git rev-list after applyToHost
    // syncs commits back (syncOut creates new SHAs via format-patch/am).
    const baseHead = yield* hostGit(
      ["rev-parse", "HEAD"],
      run.hostSideWorktreePath,
    ).pipe(
      Effect.map((stdout) => stdout.trim()),
      Effect.orDie,
    );

    // Run the caller's work. If it fails, still attempt to sync isolated work
    // to the host; otherwise the sandbox closes and all of its commits and
    // files are lost. The onExit finalizer also runs for defects such as an
    // abort, and preserves the original exit after the sync attempt.
    const result = yield* work({ sandbox, sandboxRepoDir, baseHead }).pipe(
      Effect.onExit((exit) =>
        Exit.isSuccess(exit)
          ? Effect.void
          : syncToHost(run, baseHead).pipe(
              Effect.catchAll((syncError) =>
                Console.error(
                  `Could not sync work after the run failed: ${syncError.message}`,
                ),
              ),
            ),
      ),
    );
    yield* syncToHost(run, baseHead);
    if (options.captureRecordedDiff !== undefined) {
      yield* options.captureRecordedDiff({
        vcs: "git",
        cwd: run.hostSideWorktreePath,
        iterationBase: baseHead,
      });
    }

    return yield* finishLifecycle({
      run,
      baseHead,
      result,
      targetBranch,
      tempBranch: resolvedBranch,
      hostCurrentBranch,
    });
  });
