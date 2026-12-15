import { Effect } from "effect";
import { z } from "zod";
import { getAgent, getSandboxProvider } from "../kiln/sandcastle.js";
import { validateGitHead } from "../OrchestrateServicePrepare.js";
import {
  detectVcs,
  readOrchestrateConfigFile,
  resolveOrchestrateConfig,
} from "../orchestrate/index.js";
import type { OrchestrateFlags } from "../orchestrate/index.js";
import {
  validateAgentName,
  validateModelName,
  validateOrchestrationChoices,
  validateSandboxName,
} from "../orchestrate/providers.js";
import {
  directTaskSchema,
  encodeDirectTask,
} from "../orchestrate/scheduler.js";
import { json, parseJson, readBody, rejectForeignOrigin } from "./http.js";
import {
  ensureInitialized,
  ensureOrchestrationState,
  ensureWorkspace,
} from "./initialize.js";
import { checkReviewEngine } from "./review-agent.js";
import type { RouteContext } from "./route-types.js";
import { resolveWorkspace } from "./route-workspace.js";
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

type OrchestrateBody = z.infer<typeof orchestrateBody>;

interface ParsedOrchestration {
  readonly direct: boolean;
  readonly prompt: string;
  readonly parsed: OrchestrateBody;
  readonly title: string | undefined;
}

const parseOrchestration = (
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

const buildFlags = (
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

const initializationOptions = (parsed: OrchestrateBody) => ({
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

const launchName = (
  parsed: OrchestrateBody,
  title: string | undefined,
): string => {
  const name = parsed.name?.trim();
  if (name !== undefined && name !== "") {
    return name;
  }
  return title ?? `orchestrate-${String(now().getTime())}`;
};

interface Rejection {
  readonly status: number;
  readonly body: unknown;
}

const validateRequestChoices = (input: {
  readonly cwd: string;
  readonly parsed: ParsedOrchestration;
  readonly flags: OrchestrateFlags;
}) =>
  Effect.gen(function* () {
    const { cwd, parsed, flags } = input;
    if (parsed.parsed.agent !== undefined) {
      const agentError = validateAgentName(parsed.parsed.agent);
      if (agentError !== undefined) {
        return agentError;
      }
    }
    if (parsed.parsed.sandbox !== undefined) {
      const sandboxError = validateSandboxName(parsed.parsed.sandbox);
      if (sandboxError !== undefined) {
        return sandboxError;
      }
    }
    const fileResult = yield* readOrchestrateConfigFile(cwd).pipe(
      Effect.match({
        onFailure: (error) => ({ error: error.message }),
        onSuccess: (file) => ({ file }),
      }),
    );
    if ("error" in fileResult) {
      return fileResult.error;
    }
    const detectedVcs = yield* detectVcs(cwd);
    const config = resolveOrchestrateConfig({
      flags,
      file: fileResult.file,
      detectedVcs,
    });
    if (parsed.parsed.model !== undefined) {
      const modelError = validateModelName(config.agent, parsed.parsed.model);
      if (modelError !== undefined) {
        return modelError;
      }
    }
    const choiceError = validateOrchestrationChoices(config);
    if (choiceError !== undefined) {
      return choiceError;
    }
    if (config.vcs === "git") {
      const headError = yield* validateGitHead(cwd).pipe(
        Effect.match({
          onFailure: (error) => error.message,
          onSuccess: () => undefined,
        }),
      );
      if (headError !== undefined) {
        return headError;
      }
    }
    return undefined;
  });

/** Initialize the workspace, then validate its state and review engine. */
const prepareLaunch = (input: {
  readonly context: RouteContext;
  readonly cwd: string;
  readonly parsed: ParsedOrchestration;
  readonly flags: OrchestrateFlags;
}) =>
  Effect.gen(function* () {
    const { context, cwd, parsed, flags } = input;
    // Reject invalid choices before initializing a fresh workspace, so a
    // rejected launch cannot leave a config with default values behind.
    const choiceError = yield* validateRequestChoices({ cwd, parsed, flags });
    if (choiceError !== undefined) {
      return { status: 400, body: { error: choiceError } } satisfies Rejection;
    }
    // The launch's own choices seed the config when this workspace has never
    // been initialized. Run this before opening the workspace so its VCS is
    // detected from the repository init just created.
    yield* ensureInitialized(cwd, initializationOptions(parsed.parsed));
    yield* ensureWorkspace(context, cwd);
    // Reject a launch whose workspace cannot start before answering 202.
    const stateError = yield* ensureOrchestrationState(cwd, flags);
    if (stateError !== undefined) {
      return { status: 400, body: { error: stateError } } satisfies Rejection;
    }
    // Review preflight also runs when retrying a prior launch.
    const reviewStatus = yield* checkReviewEngine(cwd, flags.reviewAgent);
    return reviewStatus === undefined
      ? undefined
      : ({ status: 400, body: reviewStatus } satisfies Rejection);
  });

export const serveOrchestrate = (context: RouteContext, url: URL) =>
  Effect.gen(function* () {
    if (
      rejectForeignOrigin(context, "Orchestrate must come from the dashboard.")
    ) {
      return;
    }
    const body = yield* readBody(context.request).pipe(
      Effect.orElseSucceed(() => ""),
    );
    const parsed = parseOrchestration(body);
    if ("error" in parsed) {
      json(context.response, 400, { error: parsed.error });
      return;
    }
    const workspace = resolveWorkspace(context, url);
    if (workspace === undefined) {
      return;
    }
    const cwd = parsed.parsed.cwd ?? workspace.registry.cwd;
    if (context.orchestration.isRunning(cwd)) {
      json(context.response, 409, {
        error: `An orchestration is already running in ${cwd}`,
      });
      return;
    }
    const flags = buildFlags(parsed.parsed, parsed.direct);
    const rejection = yield* prepareLaunch({ context, cwd, parsed, flags });
    if (rejection !== undefined) {
      json(context.response, rejection.status, rejection.body);
      return;
    }
    const orchestrationId = crypto.randomUUID();
    const result = context.orchestration.launch(cwd, {
      orchestrationId,
      prompt: parsed.prompt,
      launch: {
        taskFile: `.sandcastle/orchestrate-${orchestrationId}.${parsed.direct ? "json" : "md"}`,
        flags,
        name: launchName(parsed.parsed, parsed.title),
      },
    });
    json(context.response, result.status, result.body);
  });
