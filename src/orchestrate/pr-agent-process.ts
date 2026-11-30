/**
 * Running PR-Agent and keeping its output safe to show.
 *
 * This module is a host-level tool boundary: it spawns a process and redacts
 * every credential the process was given before any output reaches a log or a
 * report.
 */

import { execFile } from "node:child_process";
import { stripVTControlCharacters } from "node:util";
import { Effect } from "effect";
import { OrchestrateError } from "./config.js";

const isSecretName = (name: string): boolean =>
  /key|token|secret|password|credential|authorization/iu.test(name);

/** Strip terminal controls and every credential the process was given. */
export const redactPrAgentOutput = (
  output: string,
  env: NodeJS.ProcessEnv,
): string => {
  const clean = stripVTControlCharacters(output)
    .replaceAll(/\bBearer\s+[^\s"'<>]+/giu, "Bearer <redacted>")
    .replaceAll(/\b(?:thk_(?:live|test)_|sk-)[a-z0-9_.-]+/giu, "<redacted>");
  const values = Object.entries(env).flatMap(([name, value]) =>
    isSecretName(name) && value !== undefined && value.length >= 4
      ? [value]
      : [],
  );
  return values.reduce(
    (text, value) => text.replaceAll(value, "<redacted>"),
    clean,
  );
};

/** `error.code` and `error.signal`, which execFile's error carries but Error does not. */
const exitReason = (error: unknown): string => {
  if (typeof error !== "object" || error === null) {
    return "an error";
  }
  const code = "code" in error ? error.code : undefined;
  if (typeof code === "string" || typeof code === "number") {
    return String(code);
  }
  const signal = "signal" in error ? error.signal : undefined;
  if (typeof signal === "string") {
    return signal;
  }
  return "an error";
};

const failureMessage = (params: {
  readonly bin: string;
  readonly error: unknown;
  readonly output: string;
  readonly env: NodeJS.ProcessEnv;
}): string => {
  const clean = redactPrAgentOutput(params.output, params.env).trim();
  return clean.length > 0
    ? clean
    : `${params.bin} exited with ${exitReason(params.error)}.`;
};

/** One PR-Agent invocation. */
export interface PrAgentProcessOptions {
  readonly bin: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly signal?: AbortSignal;
}

/** Run PR-Agent and resolve with its redacted stdout. */
export const runProcess = (
  params: PrAgentProcessOptions,
): Effect.Effect<string, OrchestrateError> =>
  Effect.async<string, OrchestrateError>((resume) => {
    execFile(
      params.bin,
      [...params.args],
      {
        cwd: params.cwd,
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024,
        timeout: 10 * 60 * 1000,
        ...(params.signal === undefined ? {} : { signal: params.signal }),
        env: params.env,
      },
      (error, stdout, stderr) => {
        if (error !== null) {
          resume(
            Effect.fail(
              new OrchestrateError({
                message: failureMessage({
                  bin: params.bin,
                  error,
                  output: `${stderr}\n${stdout}`,
                  env: params.env,
                }),
              }),
            ),
          );
          return;
        }
        resume(Effect.succeed(redactPrAgentOutput(stdout, params.env)));
      },
    );
  });
