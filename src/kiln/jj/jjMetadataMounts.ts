import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Option } from "effect";
import { WorktreeError } from "../../errors.js";
import { SANDBOX_REPO_DIR } from "../../SandboxFactory.js";
import type { MountEntry } from "../../SandboxFactory.js";

const fsEffect = <A>(
  operation: () => Promise<A>,
): Effect.Effect<A, WorktreeError> =>
  Effect.tryPromise({
    try: operation,
    catch: (error) =>
      new WorktreeError({
        message: `Cannot hide jj metadata: ${String(error)}`,
      }),
  });

/** Covers VCS pointers with empty paths inside bind-mount sandboxes. */
export const metadataOverlays = (
  workspacePath: string,
): Effect.Effect<{ mounts: MountEntry[]; dir: string }, WorktreeError> =>
  Effect.gen(function* () {
    const dir = yield* fsEffect(() =>
      mkdtemp(join(tmpdir(), "sandcastle-jj-hidden-")),
    );
    const jj = join(dir, "jj");
    yield* fsEffect(() => mkdir(jj));
    const mounts: MountEntry[] = [
      { hostPath: jj, sandboxPath: `${SANDBOX_REPO_DIR}/.jj`, readonly: true },
    ];
    const gitPath = join(workspacePath, ".git");
    const gitStat = yield* fsEffect(() => stat(gitPath)).pipe(Effect.option);
    if (Option.isSome(gitStat)) {
      const git = join(dir, "git");
      yield* gitStat.value.isDirectory()
        ? fsEffect(() => mkdir(git))
        : fsEffect(() => writeFile(git, ""));
      mounts.push({
        hostPath: git,
        sandboxPath: `${SANDBOX_REPO_DIR}/.git`,
        readonly: true,
      });
    }
    return { mounts, dir };
  });

export const removeMetadataOverlays = (dir: string): Effect.Effect<void> =>
  Effect.promise(() => rm(dir, { recursive: true, force: true }));
