/**
 * One supervision pass: evidence, model, verdict, case.
 *
 * The model call is injected, so the same pass runs against a sandbox inside an
 * orchestration or against the host in the offline CLI. Everything else —
 * reading the log, recalling prior cases, writing the case — is the same code,
 * which is what makes the two paths produce comparable cases.
 */

import type { FileSystem } from "@effect/platform";
import { Effect } from "effect";
import { fingerprintFor, writeCase } from "./case.js";
import { buildEvidence } from "./evidence.js";
import { SupervisionError } from "./errors.js";
import { readLog } from "./log.js";
import { readPriorIncidents } from "./prior.js";
import { buildPrompt } from "./prompt.js";
import type { SupervisionInput, SupervisionOutcome } from "./types.js";
import { parseVerdict } from "./verdict.js";
import type { SupervisionVerdict } from "./verdict.js";

/** Build the evidence bundle and its prompt, without asking a model. */
export const preparePrompt = (
  input: SupervisionInput,
): Effect.Effect<
  {
    readonly evidence: ReturnType<typeof buildEvidence>;
    readonly prompt: string;
  },
  never,
  FileSystem.FileSystem
> =>
  Effect.gen(function* () {
    const log = yield* readLog(input.root, [input.run, ...input.siblings]);
    const priorIncidents = yield* readPriorIncidents(input.root);
    const evidence = buildEvidence(input, log, priorIncidents);
    return { evidence, prompt: buildPrompt(evidence) };
  });

const parse = (
  raw: string,
): Effect.Effect<SupervisionVerdict, SupervisionError> =>
  Effect.try({
    try: () => parseVerdict(raw),
    catch: (cause) =>
      new SupervisionError({
        message: cause instanceof Error ? cause.message : String(cause),
      }),
  });

const requireActionable = (
  verdict: SupervisionVerdict,
): Effect.Effect<void, SupervisionError> =>
  verdict.recommendation === "resume" &&
  verdict.resumeInstructions === undefined
    ? Effect.fail(
        new SupervisionError({
          message:
            "The supervisor recommended a resume without instructions; there is nothing to hand the worker.",
        }),
      )
    : Effect.void;

/** Run the supervisor once and write its case. */
export const superviseFailure = (
  input: SupervisionInput,
): Effect.Effect<SupervisionOutcome, SupervisionError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const { evidence, prompt } = yield* preparePrompt(input);
    const raw = yield* input.runModel(prompt);
    const verdict = yield* parse(raw);
    yield* requireActionable(verdict);
    const fingerprint = fingerprintFor(evidence, verdict);
    const written = yield* writeCase({
      root: input.root,
      evidence,
      verdict,
      fingerprint,
      now: input.now,
    });
    return { verdict, evidence, fingerprint, ...written };
  });
