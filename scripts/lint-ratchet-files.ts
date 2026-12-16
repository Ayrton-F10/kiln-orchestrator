// Lists the repository files the ratchet scans. A Git checkout uses
// `git ls-files`; a Jujutsu workspace uses `jj file list`. Both include
// tracked and untracked files and honor the ignore rules.

import { access } from "node:fs/promises";
import path from "node:path";
import { existingFiles } from "./lint-ratchet-file-tools.ts";
import { MissingVcsError } from "./lint-ratchet-failure.ts";
import { runIn } from "./lint-ratchet-run.ts";

type Vcs = "git" | "jj";

const exists = async (file: string): Promise<boolean> => {
  try {
    await access(file);
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return false;
    }
    throw error;
  }
};

/** Which VCS owns `root`, by the marker at its top level. */
export const detectVcs = async (root: string): Promise<Vcs> => {
  if (await exists(path.join(root, ".jj"))) {
    return "jj";
  }
  if (await exists(path.join(root, ".git"))) {
    return "git";
  }
  throw new MissingVcsError(root);
};

const LIST_ARGS: Readonly<Record<Vcs, readonly string[]>> = {
  git: ["ls-files", "--cached", "--others", "--exclude-standard"],
  jj: ["file", "list", "--quiet"],
};

const listUncached = async (root: string): Promise<string[]> => {
  const vcs = await detectVcs(root);
  const listed = await runIn(root, vcs, LIST_ARGS[vcs]);
  return existingFiles(
    root,
    listed.split("\n").filter((file) => file !== ""),
  );
};

// Concurrent collectors share one listing so Jujutsu does not snapshot the
// same working copy from several processes at once.
const inFlight = new Map<string, Promise<string[]>>();

/** Tracked and untracked files at `root`, minus the ignored ones. */
export const listFilesIn = async (root: string): Promise<string[]> => {
  const key = path.resolve(root);
  const running = inFlight.get(key);
  if (running !== undefined) {
    return running;
  }
  const listed = listUncached(root).finally(() => {
    inFlight.delete(key);
  });
  inFlight.set(key, listed);
  return listed;
};
