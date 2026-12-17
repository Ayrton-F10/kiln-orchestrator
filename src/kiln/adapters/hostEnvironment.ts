// Host environment: repository detection, project env and host command checks.

import { readFile, stat } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { Config, Effect } from "effect";

import type { AgentEntry, SandboxProviderEntry } from "./projectCatalog.js";

export { detectRepoVcs, ensureRepository } from "../vcs.js";
export type { Vcs } from "../vcs.js";

const ENV_ESCAPES: Record<string, string> = {
  n: "\n",
  r: "\r",
  t: "\t",
  "\\": "\\",
};

/** Strips matching quotes; double-quoted values also expand \n, \r, \t, \\. */
const unquote = (value: string): string => {
  const isDoubleQuoted =
    value.length >= 2 && value.startsWith('"') && value.at(-1) === '"';
  const isSingleQuoted =
    value.length >= 2 && value.startsWith("'") && value.at(-1) === "'";
  if (isSingleQuoted) {
    return value.slice(1, -1);
  }
  if (!isDoubleQuoted) {
    return value;
  }
  return value
    .slice(1, -1)
    .replaceAll(
      /\\(?<escape>[nrt\\])/gu,
      (_, ch: string) => ENV_ESCAPES[ch] ?? ch,
    );
};

/** One `KEY=value` line as a pair, or undefined for blanks and comments. */
const parseEnvLine = (line: string): [string, string] | undefined => {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) {
    return undefined;
  }
  const eqIndex = trimmed.indexOf("=");
  if (eqIndex === -1) {
    return undefined;
  }
  const key = trimmed.slice(0, eqIndex).trim();
  return [key, unquote(trimmed.slice(eqIndex + 1).trim())];
};

const parseEnvEntries = (
  repoDir: string,
): Promise<readonly (readonly [string, string])[]> =>
  readFile(join(repoDir, ".sandcastle", ".env"), "utf8").then(
    (content) =>
      content
        .split("\n")
        .map((line) => parseEnvLine(line))
        .filter((entry): entry is [string, string] => entry !== undefined),
    () => [],
  );

/** The env vars a project's `.sandcastle/.env` declares, with their values. */
export const readDeclaredEnv = (
  repoDir: string,
): Effect.Effect<Record<string, string>> =>
  Effect.promise(() =>
    parseEnvEntries(repoDir).then((entries) => Object.fromEntries(entries)),
  );

/** Resolve the project's env vars with the host environment as fallback. */
export const resolveEnv = (
  repoDir: string,
): Effect.Effect<Record<string, string>> =>
  Effect.gen(function* () {
    const entries = yield* Effect.promise(() => parseEnvEntries(repoDir));
    const values = yield* Effect.all(
      entries.map(([key, fileValue]) =>
        fileValue === ""
          ? Config.string(key).pipe(
              Config.withDefault(""),
              Effect.orElseSucceed(() => ""),
            )
          : Effect.succeed(fileValue),
      ),
    );
    const result: Record<string, string> = {};
    for (const [index, [key]] of entries.entries()) {
      const value = values[index] ?? "";
      if (value) {
        result[key] = value;
      }
    }
    return result;
  });

/**
 * Merge env vars from the env resolver, agent provider, and sandbox provider.
 */
export const mergeProviderEnv = (options: {
  readonly resolvedEnv: Record<string, string>;
  readonly agentProviderEnv: Record<string, string>;
  readonly sandboxProviderEnv: Record<string, string>;
}): Record<string, string> => {
  const { resolvedEnv, agentProviderEnv, sandboxProviderEnv } = options;
  const agentKeys = Object.keys(agentProviderEnv);
  const sandboxKeys = new Set(Object.keys(sandboxProviderEnv));
  const overlapping = agentKeys.filter((key) => sandboxKeys.has(key));
  if (overlapping.length > 0) {
    throw new Error(
      `Overlapping env keys between agent provider and sandbox provider: ${overlapping.join(", ")}`,
    );
  }
  return {
    ...resolvedEnv,
    ...sandboxProviderEnv,
    ...agentProviderEnv,
  };
};

const isFile = (candidate: string): Effect.Effect<boolean> =>
  Effect.promise(() =>
    stat(candidate).then(
      (info) => info.isFile(),
      () => false,
    ),
  );

/** True when a file named `command` is in one of the host `PATH` dirs. */
export const isOnHostPath = (command: string): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    const pathValue = yield* Config.string("PATH").pipe(
      Config.withDefault(""),
      Effect.orElseSucceed(() => ""),
    );
    const pathExt = yield* Config.string("PATHEXT").pipe(
      Config.withDefault(".EXE;.CMD;.BAT"),
      Effect.orElseSucceed(() => ""),
    );
    const extensions =
      process.platform === "win32" ? ["", ...pathExt.split(";")] : [""];
    const candidates = pathValue
      .split(delimiter)
      .filter((dir) => dir !== "")
      .flatMap((dir) => extensions.map((ext) => join(dir, `${command}${ext}`)));
    const found = yield* Effect.all(
      candidates.map((candidate) => isFile(candidate)),
      {
        concurrency: "unbounded",
      },
    );
    return found.includes(true);
  });

/** A warning when a native-provider agent CLI is missing from the host. */
export const agentCliWarning = (
  agent: AgentEntry,
  provider: SandboxProviderEntry,
): Effect.Effect<string | undefined> =>
  isOnHostPath(agent.hostCli.command).pipe(
    Effect.map((found) =>
      found
        ? undefined
        : `The ${agent.label} CLI (\`${agent.hostCli.command}\`) isn't on your PATH, and ${provider.name}() runs the host's own agent CLI. Install it with: ${agent.hostCli.install}`,
    ),
  );
