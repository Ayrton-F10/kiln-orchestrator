// A collector in scripts/lint-ratchet-sources.ts that exits non-zero without
// printing anything to stdout. It is a structured error carrying the command
// and the Node version, so scripts/lint-ratchet.ts can report it as a normal
// ratchet failure instead of letting a raw stack trace escape.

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

/**
 * The text for a collector failure: the command, its stderr verbatim, the
 * Node version the ratchet saw, and both the likely cause and the fix.
 */
export const formatCollectorFailure = (failure: CollectorFailure): string =>
  [
    `The collector command failed: ${command(failure)}`,
    "",
    "It wrote this to stderr:",
    failure.stderr,
    "",
    `The ratchet ran on Node ${failure.node}.`,
    "dependency-cruiser does not run on odd or non-LTS Node releases such as 25.",
    `Use Node 22 or 24 LTS, or 26+. package.json engines.node is "${NODE_RANGE}".`,
  ].join("\n");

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
  if (
    !isCollectorFailure(error) &&
    !(error instanceof CollectorFailuresError)
  ) {
    return false;
  }
  process.stderr.write(`${error.message}\n`);
  return true;
};
