// A collector in scripts/lint-ratchet-sources.ts that exits non-zero without
// printing anything to stdout. It is a structured error carrying the command
// and the Node version, so scripts/lint-ratchet.ts can report it as a normal
// ratchet failure instead of letting a raw stack trace escape.

import path from "node:path";
import pkg from "../package.json" with { type: "json" };
import type { Counts, Violation } from "./lint-ratchet-core.ts";
import { countViolations } from "./lint-ratchet-core.ts";

/** The supported Node releases, quoted from package.json engines.node. */
export const NODE_RANGE: string = pkg.engines.node;

/** What a collector command did when it failed. */
export interface CollectorFailure {
  readonly bin: string;
  readonly args: readonly string[];
  readonly stderr: string;
  /** The `process.versions.node` the ratchet ran on. */
  readonly node: string;
}

/** The command line as a reader can retype it. */
const command = ({ bin, args }: CollectorFailure): string =>
  [bin, ...args].join(" ");

const joinWithOr = (items: readonly string[]): string =>
  items.length <= 1
    ? (items[0] ?? "")
    : `${items.slice(0, -1).join(", ")} or ${items.at(-1) ?? ""}`;

/**
 * "22 or 24 LTS, or 26+" for the LTS and newer releases NODE_RANGE names, so
 * the prose cannot drift from package.json. Undefined for a range this does
 * not recognise; callers then quote the range alone.
 */
const supportedReleases = (range: string): string | undefined => {
  const lts: string[] = [];
  let newer: string | undefined;
  for (const part of range.split("||").map((p) => p.trim())) {
    const caret = /^\^(?<major>\d+)$/u.exec(part);
    if (caret !== null) {
      const { groups } = caret;
      const major = Number(groups?.["major"]);
      if (major % 2 !== 0) {
        return undefined;
      }
      lts.push(String(major));
      continue;
    }
    const atLeast = /^>=(?<major>\d+)$/u.exec(part);
    if (atLeast === null) {
      return undefined;
    }
    const { groups } = atLeast;
    newer = groups?.["major"];
  }
  if (lts.length === 0) {
    return newer === undefined ? undefined : `${newer}+`;
  }
  return newer === undefined
    ? `${joinWithOr(lts)} LTS`
    : `${joinWithOr(lts)} LTS, or ${newer}+`;
};

/** The fix for dependency-cruiser's unsupported-Node error. */
const nodeFix = (): string => {
  const releases = supportedReleases(NODE_RANGE);
  return `${releases === undefined ? "Use a supported Node release" : `Use Node ${releases}`}. package.json engines.node is "${NODE_RANGE}".`;
};

/** dependency-cruiser, by the name of the binary. */
const isDepcruise = ({ bin }: CollectorFailure): boolean =>
  path.basename(bin).replace(/\.(?:cmd|exe)$/u, "") === "depcruise";

const UNSUPPORTED_NODE =
  /node version.*not supported|runs on these node versions/iu;

/**
 * Only dependency-cruiser has the unsupported-Node failure, and only when its
 * stderr says so: another command, or a depcruise error about a config or a
 * missing binary, must not be blamed on the Node version.
 */
const isUnsupportedNode = (failure: CollectorFailure): boolean =>
  isDepcruise(failure) && UNSUPPORTED_NODE.test(failure.stderr);

/** Why the command failed, and what to do about it. */
const diagnosis = (failure: CollectorFailure): readonly string[] =>
  isUnsupportedNode(failure)
    ? [
        "dependency-cruiser does not run on odd or non-LTS Node releases such as 25.",
        nodeFix(),
      ]
    : [
        "The command exited non-zero without writing anything to stdout. Its stderr above is the only diagnostic; a missing binary, a permission error, or a command-line error can all cause this.",
      ];

/**
 * The text for a collector failure: the command, its stderr verbatim, the
 * Node version the ratchet saw, and the diagnosis. The Node cause is only
 * stated for dependency-cruiser's unsupported-Node error.
 */
export const formatCollectorFailure = (failure: CollectorFailure): string =>
  [
    `The collector command failed: ${command(failure)}`,
    "",
    "It wrote this to stderr:",
    failure.stderr === "" ? "(nothing)" : failure.stderr,
    "",
    `The ratchet ran on Node ${failure.node}.`,
    ...diagnosis(failure),
  ].join("\n");

/** A directory with neither a .git nor a .jj marker, so no file list exists. */
export class MissingVcsError extends Error {
  constructor(root: string) {
    super(
      `Neither Git nor Jujutsu is available at ${root}: the directory has no .git or .jj marker. The lint ratchet needs one of them to list files.`,
    );
    this.name = "MissingVcsError";
  }
}

/** A collector command that exited non-zero with empty stdout. */
export class CollectorFailureError extends Error implements CollectorFailure {
  readonly bin: string;
  readonly args: readonly string[];
  readonly stderr: string;
  readonly node: string;

  constructor(failure: CollectorFailure) {
    super(formatCollectorFailure(failure));
    this.name = "CollectorFailureError";
    this.bin = failure.bin;
    this.args = failure.args;
    this.stderr = failure.stderr;
    this.node = failure.node;
  }
}

/** The error class under the name of the structured failure it carries. */
export const CollectorFailure = CollectorFailureError;

export const isCollectorFailure = (
  error: unknown,
): error is CollectorFailureError => error instanceof CollectorFailureError;

/** Every collector failure in one ratchet, formatted as that ratchet's failure. */
export class CollectorFailuresError extends Error {
  readonly failures: readonly CollectorFailure[];

  constructor(ratchetName: string, failures: readonly CollectorFailure[]) {
    super(
      `${ratchetName} failed:\n\n${failures
        .map((failure) => formatCollectorFailure(failure))
        .join("\n\n")}\n`,
    );
    this.name = "CollectorFailuresError";
    this.failures = failures;
  }
}

/**
 * Runs every source, so one failure does not hide the others, and throws a
 * CollectorFailuresError naming the ratchet if any collector failed.
 */
export const collectSources = async (
  ratchetName: string,
  sources: readonly (() => Promise<Violation[]>)[],
): Promise<Counts> => {
  const results = await Promise.allSettled(
    sources.map(async (source) => source()),
  );
  const unexpected = results.find(
    (result) =>
      result.status === "rejected" && !isCollectorFailure(result.reason),
  );
  if (unexpected?.status === "rejected") {
    throw unexpected.reason;
  }
  const failures = results.flatMap((result) =>
    result.status === "rejected" && isCollectorFailure(result.reason)
      ? [result.reason]
      : [],
  );
  if (failures.length > 0) {
    throw new CollectorFailuresError(ratchetName, failures);
  }
  return countViolations(
    results.flatMap((result) =>
      result.status === "fulfilled" ? result.value : [],
    ),
  );
};

/** Prints a collector failure to stderr; false if `error` is something else. */
export const reportCollectorFailure = (error: unknown): boolean => {
  if (error instanceof MissingVcsError) {
    process.stderr.write(`${error.message}\n`);
    return true;
  }
  if (
    !isCollectorFailure(error) &&
    !(error instanceof CollectorFailuresError)
  ) {
    return false;
  }
  process.stderr.write(`${error.message}\n`);
  return true;
};
