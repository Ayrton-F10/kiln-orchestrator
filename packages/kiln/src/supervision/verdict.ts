/**
 * The supervisor's verdict, and how strictly it is read.
 *
 * A judgement is only useful if it can be acted on, so the shape is fixed:
 * a class, a confidence, a diagnosis, the evidence quoted, and — for a
 * deliverable failure — the instructions the next worker receives. Anything
 * outside the shape is rejected rather than half-applied.
 */

import { z } from "zod";
import { SupervisionVerdictError } from "./errors.js";

export const supervisionClassSchema = z.enum([
  "deliverable",
  "harness",
  "environment",
  "ambiguous",
]);

export const supervisionVerdictSchema = z.object({
  class: supervisionClassSchema,
  confidence: z.enum(["high", "medium", "low"]),
  diagnosis: z.string().min(1),
  evidence: z.array(z.string()).default([]),
  resumeInstructions: z.string().min(1).optional(),
  incident: z
    .object({
      title: z.string().min(1),
      body: z.string().min(1),
    })
    .optional(),
  recommendation: z.enum(["resume", "stand-down", "file"]),
});

export type SupervisionVerdict = z.infer<typeof supervisionVerdictSchema>;

const BLOCK = /<supervision>(?<body>[\s\S]*?)<\/supervision>/gu;
const FENCED = /```(?:json)?\s*(?<body>[\s\S]*?)```/gu;

const lastMatch = (pattern: RegExp, text: string): string | undefined => {
  let match: RegExpExecArray | null = null;
  let last: string | undefined;
  while ((match = pattern.exec(text)) !== null) {
    const [, body] = match;
    last = body;
  }
  return last;
};

/** Pull the JSON out of a reply that may wrap it in a block or a fence. */
export const extractVerdictJson = (raw: string): string => {
  const block = lastMatch(BLOCK, raw);
  if (block !== undefined) {
    return block.trim();
  }
  const fenced = lastMatch(FENCED, raw);
  if (fenced !== undefined) {
    return fenced.trim();
  }
  const trimmed = raw.trim();
  if (trimmed.startsWith("{")) {
    return trimmed;
  }
  throw new SupervisionVerdictError({
    message: `The supervisor replied without a <supervision> block. Last 800 characters:\n${raw.slice(-800)}`,
  });
};

/** Parse and validate a supervisor reply. */
export const parseVerdict = (raw: string): SupervisionVerdict => {
  const json = extractVerdictJson(raw);
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch (error) {
    throw new SupervisionVerdictError({
      message: `The supervisor's block is not valid JSON: ${
        error instanceof Error ? error.message : String(error)
      }\nBlock:\n${json.slice(0, 800)}`,
    });
  }
  const parsed = supervisionVerdictSchema.safeParse(value);
  if (!parsed.success) {
    throw new SupervisionVerdictError({
      message: `The supervisor's verdict does not match the contract:\n${parsed.error.issues
        .map(
          (issue) =>
            `- ${issue.path.join(".") || "<root>"}: ${issue.message}`,
        )
        .join("\n")}`,
    });
  }
  return parsed.data;
};
