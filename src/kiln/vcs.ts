import { execFile } from "node:child_process";
import { access } from "node:fs/promises";
import { join } from "node:path";
import { Effect } from "effect";
import { InitError } from "./errors.js";
import { hostGit } from "./adapters/hostGit.js";

/** The version control systems Sandcastle can orchestrate in. */
export type Vcs = "git" | "jj";

/** Whether `file` exits successfully in `cwd`. */
const commandSucceeds = (
  file: string,
  args: readonly string[],
  cwd: string,
): Effect.Effect<boolean> =>
  Effect.async((resume) => {
    execFile(file, [...args], { cwd }, (error) => {
      resume(Effect.succeed(error === null));
    });
  });

/** Whether `path` exists on the host. */
const pathExists = (path: string): Effect.Effect<boolean> =>
  Effect.promise(() =>
    access(path).then(
      () => true,
      () => false,
    ),
  );

/**
 * The repository enclosing `cwd`, preferring Jujutsu. Looks past `cwd` with
 * `jj root` / `git rev-parse`, so initialising a subdirectory of an existing
 * repository records that repository's VCS instead of creating a nested one.
 */
export const detectRepoVcs = (cwd: string): Effect.Effect<Vcs | undefined> =>
  Effect.gen(function* () {
    if (yield* pathExists(join(cwd, ".jj"))) {
      return "jj";
    }
    if (yield* pathExists(join(cwd, ".git"))) {
      return "git";
    }
    if (yield* commandSucceeds("jj", ["root"], cwd)) {
      return "jj";
    }
    const inGit = yield* hostGit(
      ["rev-parse", "--is-inside-work-tree"],
      cwd,
    ).pipe(
      Effect.map((output) => output.trim() === "true"),
      Effect.orElseSucceed(() => false),
    );
    return inGit ? "git" : undefined;
  });

/** The detail a failed jj command printed: its stderr, else its message. */
const jjFailureDetail = (error: unknown): string => {
  if (typeof error === "object" && error !== null && "stderr" in error) {
    return String(error.stderr).trim();
  }
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
};

/** Runs a jj repository-creation command, turning its stderr into an InitError. */
const initializeJj = (
  args: readonly string[],
  cwd: string,
): Effect.Effect<void, InitError> =>
  Effect.async((resume) => {
    execFile("jj", [...args], { cwd }, (error) => {
      if (error === null) {
        resume(Effect.void);
        return;
      }
      resume(
        Effect.fail(
          new InitError({
            message: `Could not initialize a Jujutsu repository in ${cwd}: ${jjFailureDetail(error)} Install jj, or run \`kiln init --vcs git\`.`,
          }),
        ),
      );
    });
  });

/**
 * Make `cwd` usable with `vcs`. A repository that is already there is left
 * alone; a folder with no repository at all gets the requested one, defaulting
 * to a colocated Jujutsu repository.
 */
export const ensureRepository = (
  cwd: string,
  vcs: Vcs,
): Effect.Effect<Vcs, InitError> =>
  Effect.gen(function* () {
    const detected = yield* detectRepoVcs(cwd);
    if (vcs === "jj") {
      if (detected === "jj") {
        return "jj";
      }
      yield* initializeJj(["git", "init", "--colocate"], cwd);
      return "jj";
    }
    if (detected === "git") {
      return "git";
    }
    yield* hostGit(["init"], cwd).pipe(
      Effect.mapError(
        (error) =>
          new InitError({
            message: `Could not initialize a Git repository in ${cwd}: ${error.message}`,
          }),
      ),
    );
    return "git";
  });
