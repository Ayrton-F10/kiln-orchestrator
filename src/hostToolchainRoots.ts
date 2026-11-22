/**
 * The host roots a version manager's shim dir needs.
 *
 * mise, asdf, pyenv, rbenv, jenv and nodenv put a shim dir on the PATH. A
 * shim is a small program that asks its manager which version to run, and the
 * manager answers from its own data dir — `~/.local/share/mise/installs`,
 * `~/.asdf/installs`, `~/.pyenv/versions`. A sandbox that sees only the shim
 * dir sees a tool that cannot run: the install the shim points at is not
 * there, and the manager's own state is not either.
 *
 * rustup's shims live in `~/.cargo/bin` and resolve through
 * `~/.rustup/toolchains`.
 *
 * Provider-agnostic: it takes paths and returns paths. The native sandbox
 * providers mount the roots read-only.
 */

/** The roots each version manager's shim dir needs, by the manager's dir name. */
const SHIM_ROOTS: Record<string, readonly string[]> = {
  mise: ["installs"],
  asdf: ["installs", "plugins"],
  pyenv: ["versions"],
  rbenv: ["versions"],
  jenv: ["versions"],
  nodenv: ["versions"],
};

/** The segments of a path, without the empty ones. */
const segmentsOf = (dir: string): string[] =>
  dir.split("/").filter((segment) => segment.length > 0);

/**
 * The host roots the PATH dir `dir` needs, empty when it isn't a version
 * manager's shim dir. The roots are siblings of the shim dir, or, for
 * rustup, the toolchain dir next to `.cargo`.
 */
export const toolchainRootsFor = (dir: string): readonly string[] => {
  const segments = segmentsOf(dir);
  const last = segments.at(-1);
  const parent = segments.at(-2);
  if (last === "shims" && parent !== undefined) {
    const roots = SHIM_ROOTS[parent];
    return roots === undefined
      ? []
      : roots.map(
          (root) => `${dir.slice(0, dir.length - "shims".length)}${root}`,
        );
  }
  if (last === "bin" && parent === ".cargo") {
    return [
      `${dir.slice(0, dir.length - ".cargo/bin".length)}.rustup/toolchains`,
    ];
  }
  return [];
};
