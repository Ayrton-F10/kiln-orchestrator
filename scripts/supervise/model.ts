/**
 * Calling the supervisor's model.
 *
 * The call is deliberately plain: one command, one prompt, one answer. The
 * supervisor runs in an empty directory with no repository, because its job is
 * to reason over the evidence bundle, not to explore. That also keeps the call
 * from touching anything while it decides.
 */

import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";

/**
 * The model a run gets when the caller does not name one.
 *
 * Chosen from the models the current provider pass includes, and from a
 * different family than the worker, so the judgement is an independent second
 * opinion rather than the same model marking its own work. `--model` overrides
 * it when the pass covers something stronger.
 */
export const DEFAULT_SUPERVISOR_MODEL = "tokenharbor/claude-haiku-5.5";

const MAX_OUTPUT_CHARS = 2 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 5 * 60 * 1000;

export class ModelCallError extends Error {
  override readonly name = "ModelCallError";
}

/** A model id and its optional reasoning-effort variant. */
export interface SupervisorModel {
  readonly model: string;
  readonly variant: string | undefined;
}

/** Split `provider/model#variant` into its two parts. */
export const parseModel = (spec: string): SupervisorModel => {
  const [model, variant] = spec.split("#", 2);
  if (model === undefined || model.trim() === "") {
    throw new ModelCallError(`"${spec}" is not a model id.`);
  }
  return {
    model: model.trim(),
    variant: variant === undefined || variant === "" ? undefined : variant,
  };
};

/** Resolve the default from the environment, so a caller can pin it. */
export const defaultSupervisorModel = (): SupervisorModel =>
  parseModel(process.env["KILN_SUPERVISOR_MODEL"] ?? DEFAULT_SUPERVISOR_MODEL);

export interface ModelCallRequest {
  readonly prompt: string;
  readonly model: SupervisorModel;
  readonly timeoutMs?: number;
}

interface RunRequest {
  readonly prompt: string;
  readonly model: SupervisorModel;
  readonly timeoutMs: number;
  readonly cwd: string;
}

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

// OpenCode takes the variant as part of the model id: `provider/model#variant`.
const modelId = (model: SupervisorModel): string =>
  model.variant === undefined ? model.model : `${model.model}#${model.variant}`;

const commandFor = (request: RunRequest): readonly string[] => [
  "run",
  "--model",
  modelId(request.model),
  request.prompt,
];

const failure = (params: {
  readonly code: number | undefined;
  readonly signal: string | undefined;
  readonly stdout: string;
  readonly stderr: string;
}): ModelCallError => {
  const { code, signal, stdout, stderr } = params;
  const reason =
    signal === undefined
      ? `exited with code ${String(code ?? "?")}`
      : `was stopped by ${signal}`;
  return new ModelCallError(
    `The supervisor model ${reason}.${
      stdout === "" ? "" : `\nOutput:\n${stdout.slice(-800)}`
    }${stderr === "" ? "" : `\nStderr:\n${stderr.slice(-800)}`}`,
  );
};

const run = async (request: RunRequest): Promise<string> => {
  const child = spawn("opencode", commandFor(request), {
    cwd: request.cwd,
    stdio: ["ignore", "pipe", "pipe"],
    timeout: request.timeoutMs,
  });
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
    throw new ModelCallError(
      `Could not start opencode: ${
        error instanceof Error ? error.message : String(error)
      }. Is it on PATH?`,
    );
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
};

/** Ask the supervisor's model for a verdict. */
export const callSupervisor = async (
  request: ModelCallRequest,
): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), "kiln-supervise-"));
  try {
    return await run({
      prompt: request.prompt,
      model: request.model,
      timeoutMs: request.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      cwd: dir,
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
};
