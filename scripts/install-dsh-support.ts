import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

/** Narrow an untyped value to an object. */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/** A node's `code` when it has one, for ENOENT/EEXIST handling. */
export const errorCode = (error: unknown): string | undefined => {
  if (!(error instanceof Error) || !("code" in error)) {
    return undefined;
  }
  const { code } = error;
  return typeof code === "string" ? code : undefined;
};

export const configuredPath = (
  value: string | undefined,
  fallback: string,
): string => {
  const trimmed = value?.trim();
  const path = trimmed === undefined || trimmed === "" ? fallback : trimmed;
  return path.startsWith("~/") ? join(homedir(), path.slice(2)) : resolve(path);
};

export interface RunOptions {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly output?: "inherit" | "ignore";
}

export const run = ({
  command,
  args,
  cwd,
  env,
  output = "inherit",
}: RunOptions): void => {
  const result = spawnSync(command, args, {
    cwd,
    env,
    stdio: ["ignore", output, "inherit"],
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(
      `${command} ${args.join(" ")} failed (${result.signal ?? result.status})`,
    );
  }
};

export const atomicWrite = (
  path: string,
  contents: string | Uint8Array,
  mode: number,
): void => {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, contents, { flag: "wx", mode });
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
};
