/**
 * The request shapes the ingest endpoints accept. Kept apart from the handlers
 * so the routes stay within the file-size ratchet.
 */

import { z } from "zod";
import type {
  DashboardEvent,
  OrchestrationPlan,
} from "../../dashboard/types.js";

const phaseSchema = z.enum([
  "planner",
  "implementer",
  "reviewer",
  "fixer",
  "re-reviewer",
  "merger",
]);

const metaSchema = z.object({
  orchestrationId: z.string().min(1),
  orchestrationName: z.string().min(1),
  phase: phaseSchema,
  taskKey: z.string().optional(),
  taskTitle: z.string().optional(),
  wave: z.number().optional(),
  taskIndex: z.number().optional(),
});

const planShape = z.looseObject({
  orchestrationId: z.string().min(1),
  name: z.string().min(1),
  createdAt: z.string(),
  globalPhases: z.array(phaseSchema),
  taskPhases: z.array(phaseSchema),
  tasks: z.array(z.unknown()),
});

/** A plan the server can render; tasks are trusted from the token holder. */
export const planSchema = z.custom<OrchestrationPlan>(
  (value) => planShape.safeParse(value).success,
);

export const runSchema = z.object({
  runId: z.string().min(1),
  label: z.string().min(1),
  meta: metaSchema.optional(),
  workspaceName: z.string().optional(),
  vcs: z.enum(["git", "jj"]).optional(),
  issueRef: z.string().optional(),
  startedAt: z.iso.datetime().optional(),
});

/** A run registration the server accepts. */
export type RunInput = z.infer<typeof runSchema>;

const eventShape = z.looseObject({
  type: z.string().min(1),
  runId: z.string().min(1),
  timestamp: z.union([z.string(), z.number()]),
});

/** A dashboard event with its timestamp still in JSON form. */
export const eventSchema = z.custom<DashboardEvent>(
  (value) => eventShape.safeParse(value).success,
);

export const blockSchema = z.object({
  orchestrationId: z.string().min(1),
  taskKey: z.string().min(1),
});
