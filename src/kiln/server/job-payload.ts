/**
 * The JSON a job submission carries, validated on both sides: the daemon
 * rejects an unknown flag, and the worker re-validates what it reads back from
 * the store before turning it into `OrchestrateFlags`.
 *
 * `port` and `local` are deliberately absent: a worker never chooses the
 * dashboard's port, and it never runs in local mode.
 */

import { z } from "zod";
import type { OrchestrateFlags } from "../../orchestrate/index.js";

/** The orchestration flags a job may carry. */
export const jobFlagsSchema = z.object({
  agents: z.number().int().positive().optional(),
  agent: z.string().min(1).optional(),
  model: z.string().min(1).optional(),
  sandbox: z.string().min(1).optional(),
  vcs: z.enum(["git", "jj"]).optional(),
  maxIterations: z.number().int().positive().optional(),
  reviewAgent: z.enum(["builtin", "pr-agent"]).optional(),
  direct: z.boolean().optional(),
  bookmark: z.string().min(1).optional(),
  issue: z.string().min(1).optional(),
  supervisor: z.boolean().optional(),
  supervisorModel: z.string().min(1).optional(),
});

/** The flags as stored. */
export type JobFlags = z.infer<typeof jobFlagsSchema>;

/** A job submission as the CLI sends it. */
export const submitJobSchema = z.object({
  cwd: z.string().min(1),
  taskFile: z.string().min(1),
  flags: jobFlagsSchema.optional(),
  name: z.string().min(1).optional(),
  idempotencyKey: z.string().min(1).optional(),
});

/** A validated job submission. */
export type SubmitJobRequest = z.infer<typeof submitJobSchema>;

/** Narrow stored flags to the orchestration's own flag type. */
export const toOrchestrateFlags = (flags: JobFlags): OrchestrateFlags => ({
  ...(flags.agents === undefined ? {} : { agents: flags.agents }),
  ...(flags.agent === undefined ? {} : { agent: flags.agent }),
  ...(flags.model === undefined ? {} : { model: flags.model }),
  ...(flags.sandbox === undefined ? {} : { sandbox: flags.sandbox }),
  ...(flags.vcs === undefined ? {} : { vcs: flags.vcs }),
  ...(flags.maxIterations === undefined
    ? {}
    : { maxIterations: flags.maxIterations }),
  ...(flags.reviewAgent === undefined
    ? {}
    : { reviewAgent: flags.reviewAgent }),
  ...(flags.direct === undefined ? {} : { direct: flags.direct }),
  ...(flags.bookmark === undefined ? {} : { bookmark: flags.bookmark }),
  ...(flags.issue === undefined ? {} : { issue: flags.issue }),
  ...(flags.supervisor === undefined ? {} : { supervisor: flags.supervisor }),
  ...(flags.supervisorModel === undefined
    ? {}
    : { supervisorModel: flags.supervisorModel }),
});
