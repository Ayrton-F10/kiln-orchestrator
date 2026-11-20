import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { Effect } from "effect";
import { InitError } from "./errors.js";
import { hostGit } from "./hostGit.js";

/** The version control systems Sandcastle can orchestrate in. */
export type Vcs = "git" | "jj";

/** Whether `file` exits successfully in `cwd`. */
const commandSucceeds = (
  file: string,
  args: readonly string[],
  cwd: string,
): boolean => {
  try {
    execFileSync(file, [...args], { cwd, stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};

/**
 * The repository enclosing `cwd`, preferring Jujutsu. Looks past `cwd` with
 * `jj root` / `git rev-parse`, so initialising a subdirectory of an existing
 * repository records that repository's VCS instead of creating a nested one.
 */
export const detectRepoVcs = (cwd: string): Effect.Effect<Vcs | undefined> =>
  Effect.gen(function* () {
    if (existsSync(join(cwd, ".jj"))) {
      return "jj";
    }
    if (existsSync(join(cwd, ".git"))) {
      return "git";
    }
    if (commandSucceeds("jj", ["root"], cwd)) {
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

/** Runs a jj repository-creation command, turning its stderr into an InitError. */
const initializeJj = (
  args: readonly string[],
  cwd: string,
): Effect.Effect<void, InitError> =>
  Effect.try({
    try: () => {
      execFileSync("jj", [...args], { cwd, stdio: "pipe" });
    },
    catch: (error) => {
      const detail =
        typeof error === "object" && error !== null && "stderr" in error
          ? String(error.stderr).trim()
          : error instanceof Error
            ? error.message
            : String(error);
      return new InitError({
        message: `Could not initialize a Jujutsu repository in ${cwd}: ${detail} Install jj, or run \`kiln init --vcs git\`.`,
      });
    },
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
