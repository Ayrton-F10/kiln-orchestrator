/**
 * The offline supervisor's model call.
 *
 * The orchestration runs its supervisor inside the task's sandbox; this path
 * runs the same prompt on the host, in an empty temporary directory, for cases
 * that outlive the run. It reads no repository and writes nothing here — the
 * case is written by the core.
 */

import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { Effect } from "effect";
import { SupervisionError } from "../../src/kiln/supervision/errors.js";
import {
  DEFAULT_SUPERVISOR_MODEL,
  parseModel,
} from "../../src/kiln/supervision/model.js";
import type { SupervisorModel } from "../../src/kiln/supervision/model.js";

const MAX_OUTPUT_CHARS = 2 * 1024 * 1024;
const TIMEOUT_MS = 5 * 60 * 1000;

interface Collector {
  readonly push: (chunk: string) => void;
  readonly text: () => string;
}

const collector = (): Collector => {
  let text = "";
  return {
    push: (chunk: string) => {
      if (text.length < MAX_OUTPUT_CHARS) {
        text += chunk;
      }
    },
    text: () => stripVTControlCharacters(text).trim(),
  };
};

const modelId = (model: SupervisorModel): string =>
  model.variant === undefined ? model.model : `${model.model}#${model.variant}`;

const failure = (params: {
  readonly code: number | undefined;
  readonly signal: string | undefined;
  readonly stdout: string;
  readonly stderr: string;
}): SupervisionError => {
  const { code, signal, stdout, stderr } = params;
  const reason =
    signal === undefined
      ? `exited with code ${String(code ?? "?")}`
      : `was stopped by ${signal}`;
  return new SupervisionError({
    message: `The supervisor model ${reason}.${
      stdout === "" ? "" : `\nOutput:\n${stdout.slice(-800)}`
    }${stderr === "" ? "" : `\nStderr:\n${stderr.slice(-800)}`}`,
  });
};

const runOnce = async (
  prompt: string,
  model: SupervisorModel,
): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), "kiln-supervise-"));
  try {
    const child = spawn(
      "opencode",
      ["run", "--model", modelId(model), prompt],
      {
        cwd: dir,
        stdio: ["ignore", "pipe", "pipe"],
        timeout: TIMEOUT_MS,
      },
    );
    const stdout = collector();
    const stderr = collector();
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout.push(chunk);
    });
    child.stderr.on("data", (chunk: string) => {
      stderr.push(chunk);
    });
    let closed: readonly unknown[];
    try {
      closed = await once(child, "close");
    } catch (error) {
      throw new SupervisionError({
        message: `Could not start opencode: ${
          error instanceof Error ? error.message : String(error)
        }. Is it on PATH?`,
      });
    }
    const [code, signal] = closed;
    if (code === 0) {
      return stdout.text();
    }
    throw failure({
      code: typeof code === "number" ? code : undefined,
      signal: typeof signal === "string" ? signal : undefined,
      stdout: stdout.text(),
      stderr: stderr.text(),
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
};

/** The model the offline CLI should use, from `--model` or the default. */
export const resolveSupervisorModel = (
  spec: string | undefined,
): SupervisorModel => parseModel(spec ?? DEFAULT_SUPERVISOR_MODEL);

/** A canned verdict, read once per call, for tests and dry runs. */
export const cannedModel =
  (file: string) =>
  (): Effect.Effect<string, SupervisionError> =>
    Effect.try({
      try: () => readFileSync(file, "utf8"),
      catch: (cause) =>
        new SupervisionError({
          message: `Could not read ${file}: ${
            cause instanceof Error ? cause.message : String(cause)
          }`,
        }),
    });

/** A model call for the offline CLI. */
export const hostModel =
  (model: SupervisorModel) =>
  (prompt: string): Effect.Effect<string, SupervisionError> =>
    Effect.tryPromise({
      try: async () => runOnce(prompt, model),
      catch: (cause) =>
        cause instanceof SupervisionError
          ? cause
          : new SupervisionError({
              message: cause instanceof Error ? cause.message : String(cause),
            }),
    });
