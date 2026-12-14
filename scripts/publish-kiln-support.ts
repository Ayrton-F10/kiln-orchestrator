import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline/promises";

export const PACKAGE = "@f10-io/kiln";
export const ENGINE_PACKAGE = "@f10-io/sandcastle";
export const LEGACY_PACKAGE = "@ai-hero/sandcastle";
export const ROOT = join(import.meta.dirname, "..");
export const ENGINE_DIR = join(ROOT, "packages", "sandcastle");

export const fail = (message: string): never => {
  throw new Error(message);
};

export const executable = (name: string): string =>
  process.platform === "win32" ? `${name}.cmd` : name;

export const run = (
  command: string,
  args: readonly string[],
  cwd: string = ROOT,
): void => {
  const result = spawnSync(executable(command), args, {
    cwd,
    stdio: "inherit",
  });
  if (result.error !== undefined) {
    throw result.error;
  }
  if (result.status !== 0) {
    fail(`${command} ${args.join(" ")} exited with ${String(result.status)}`);
  }
};

export interface Capture {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

export const tryCapture = (
  command: string,
  args: readonly string[],
): Capture => {
  const result = spawnSync(executable(command), args, {
    cwd: ROOT,
    encoding: "utf8",
  });
  return {
    code: result.status ?? 1,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? result.error?.message ?? "",
  };
};

export interface PackageInfo {
  readonly name: string;
  readonly version: string;
}

export const readPackage = (directory: string = ROOT): PackageInfo => {
  const value: unknown = JSON.parse(
    readFileSync(join(directory, "package.json"), "utf8"),
  );
  if (
    typeof value !== "object" ||
    value === null ||
    !("name" in value) ||
    !("version" in value) ||
    typeof value.name !== "string" ||
    typeof value.version !== "string"
  ) {
    return fail("package.json has no name or version.");
  }
  return { name: value.name, version: value.version };
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/** The exact `@f10-io/sandcastle` dependency declared by the Kiln package. */
export const confirmPublish = async (version: string): Promise<void> => {
  if (!process.stdin.isTTY) {
    fail("No interactive terminal. Pass --yes to publish.");
  }
  const readline = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  const answer = await readline.question(
    `Publish ${ENGINE_PACKAGE}@${version} and ${PACKAGE}@${version} to npm? [y/N] `,
  );
  readline.close();
  if (!/^y(?:es)?$/iu.test(answer.trim())) {
    fail("Publish cancelled.");
  }
};

/** The built DeepSeek Harness checkout for the dsh install, when present. */
export const dshCheckout = (candidate: string): string | undefined =>
  existsSync(join(candidate, "apps", "cli", "lib", "bin.js"))
    ? candidate
    : undefined;

export const kilnEngineDependency = (): string | undefined => {
  const value: unknown = JSON.parse(
    readFileSync(join(ROOT, "package.json"), "utf8"),
  );
  if (!isRecord(value) || !isRecord(value.dependencies)) {
    return undefined;
  }
  const dependency = value.dependencies[ENGINE_PACKAGE];
  return typeof dependency === "string" ? dependency : undefined;
};

export const pendingChangesets = (): readonly string[] =>
  readdirSync(join(ROOT, ".changeset"))
    .filter((file) => file.endsWith(".md") && file !== "README.md")
    .toSorted();

export const publishedVersions = (
  packageName: string = PACKAGE,
): readonly string[] => {
  const result = tryCapture("npm", ["view", packageName, "versions", "--json"]);
  if (result.code !== 0) {
    if (/E404|404 Not Found/u.test(`${result.stderr}\n${result.stdout}`)) {
      return [];
    }
    return fail(
      `npm view ${packageName} failed:\n${result.stderr || result.stdout}`,
    );
  }
  const value: unknown = JSON.parse(result.stdout);
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
};
