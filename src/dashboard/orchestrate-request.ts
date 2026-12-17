import { z } from "zod";
import {
  getAgent,
  getSandboxProvider,
} from "../kiln/adapters/projectCatalog.js";

import type { OrchestrateFlags } from "../orchestrate/index.js";
import {
  directTaskSchema,
  encodeDirectTask,
} from "../orchestrate/scheduler.js";
import { parseJson } from "./http.js";
import { now } from "./run-factory.js";

const orchestrateBody = z.object({
  name: z.string().optional(),
  prompt: z.string().optional(),
  task: z.unknown().optional(),
  bookmark: z.string().optional(),
  issue: z.string().optional(),
  cwd: z.string().optional(),
  agents: z.number().optional(),
  agent: z.string().optional(),
  model: z.string().optional(),
  sandbox: z.string().optional(),
  vcs: z.enum(["git", "jj"]).optional(),
  maxIterations: z.number().optional(),
  reviewAgent: z.enum(["builtin", "pr-agent"]).optional(),
});

export type OrchestrateBody = z.infer<typeof orchestrateBody>;

export interface ParsedOrchestration {
  readonly direct: boolean;
  readonly prompt: string;
  readonly parsed: OrchestrateBody;
  readonly title: string | undefined;
}

export const parseOrchestration = (
  text: string,
): ParsedOrchestration | { readonly error: string } => {
  const body = orchestrateBody.safeParse(parseJson(text));
  if (!body.success) {
    return { error: "Invalid JSON body" };
  }
  const parsed = body.data;
  const direct = parsed.task !== undefined;
  if (direct && parsed.prompt !== undefined) {
    return { error: "Supply either prompt or task." };
  }
  const task = direct ? directTaskSchema.safeParse(parsed.task) : undefined;
  if (task !== undefined && !task.success) {
    return { error: `Invalid direct task: ${task.error.message}` };
  }
  const prompt =
    task?.success === true ? encodeDirectTask(task.data) : parsed.prompt;
  if (typeof prompt !== "string" || prompt.trim() === "") {
    return { error: "prompt or task is required" };
  }
  return {
    direct,
    prompt,
    parsed,
    title: task?.success === true ? task.data.title : undefined,
  };
};

export const buildFlags = (
  parsed: OrchestrateBody,
  direct: boolean,
): OrchestrateFlags => ({
  ...(direct ? { direct } : {}),
  ...(parsed.bookmark === undefined ? {} : { bookmark: parsed.bookmark }),
  ...(parsed.issue === undefined ? {} : { issue: parsed.issue }),
  ...(parsed.agents === undefined ? {} : { agents: parsed.agents }),
  ...(parsed.agent === undefined ? {} : { agent: parsed.agent }),
  ...(parsed.model === undefined ? {} : { model: parsed.model }),
  ...(parsed.sandbox === undefined ? {} : { sandbox: parsed.sandbox }),
  ...(parsed.vcs === undefined ? {} : { vcs: parsed.vcs }),
  ...(parsed.maxIterations === undefined
    ? {}
    : { maxIterations: parsed.maxIterations }),
  ...(parsed.reviewAgent === undefined
    ? {}
    : { reviewAgent: parsed.reviewAgent }),
});

export const initializationOptions = (parsed: OrchestrateBody) => ({
  ...(parsed.agent === undefined ? {} : { agent: getAgent(parsed.agent) }),
  ...(parsed.model === undefined ? {} : { model: parsed.model }),
  ...(parsed.sandbox === undefined
    ? {}
    : { sandboxProvider: getSandboxProvider(parsed.sandbox) }),
  ...(parsed.vcs === undefined ? {} : { vcs: parsed.vcs }),
  ...(parsed.reviewAgent === undefined
    ? {}
    : { reviewAgent: parsed.reviewAgent }),
});

export const launchName = (
  parsed: OrchestrateBody,
  title: string | undefined,
): string => {
  const name = parsed.name?.trim();
  if (name !== undefined && name !== "") {
    return name;
  }
  return title ?? `orchestrate-${String(now().getTime())}`;
};
