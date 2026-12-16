import { Effect } from "effect";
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
  ensureInitialized,
  ensureOrchestrationState,
  ensureWorkspace,
} from "./initialize.js";
import { initializationOptions } from "./orchestrate-request.js";
import type {
  OrchestrateBody,
  ParsedOrchestration,
} from "./orchestrate-request.js";
import { checkReviewEngine } from "./review-agent.js";
import type { RouteContext } from "./route-types.js";

interface Rejection {
  readonly status: number;
  readonly body: unknown;
}

const reject = (error: string): Rejection => ({
  status: 400,
  body: { error },
});

const rejectBody = (body: unknown): Rejection => ({ status: 400, body });

const validateNamedChoices = (parsed: OrchestrateBody): string | undefined => {
  if (parsed.agent !== undefined) {
    const agentError = validateAgentName(parsed.agent);
    if (agentError !== undefined) {
      return agentError;
    }
  }
  return parsed.sandbox === undefined
    ? undefined
    : validateSandboxName(parsed.sandbox);
};

const validateGitHeadChoice = (cwd: string) =>
  validateGitHead(cwd).pipe(
    Effect.match({
      onFailure: (error) => error.message,
      onSuccess: () => undefined,
    }),
  );

const validateRequestChoices = (input: {
  readonly cwd: string;
  readonly parsed: ParsedOrchestration;
  readonly flags: OrchestrateFlags;
}) =>
  Effect.gen(function* () {
    const { cwd, parsed, flags } = input;
    const namedError = validateNamedChoices(parsed.parsed);
    if (namedError !== undefined) {
      return namedError;
    }
    const fileResult = yield* readOrchestrateConfigFile(cwd).pipe(
      Effect.either,
    );
    if (fileResult._tag === "Left") {
      return fileResult.left.message;
    }
    const detectedVcs = yield* detectVcs(cwd);
    const config = resolveOrchestrateConfig({
      flags,
      file: fileResult.right,
      detectedVcs,
    });
    const modelError =
      parsed.parsed.model === undefined
        ? undefined
        : validateModelName(config.agent, parsed.parsed.model);
    if (modelError !== undefined) {
      return modelError;
    }
    const choiceError = validateOrchestrationChoices(config);
    if (choiceError !== undefined) {
      return choiceError;
    }
    return config.vcs === "git" ? yield* validateGitHeadChoice(cwd) : undefined;
  });

/** Initialize the workspace, then validate its state and review engine. */
export const prepareLaunch = (input: {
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
      return reject(choiceError);
    }
    // The launch's own choices seed the config when this workspace has never
    // been initialized. Run this before opening the workspace so its VCS is
    // detected from the repository init just created.
    yield* ensureInitialized(cwd, initializationOptions(parsed.parsed));
    yield* ensureWorkspace(context, cwd);
    // Reject a launch whose workspace cannot start before answering 202.
    const stateError = yield* ensureOrchestrationState(cwd, flags);
    if (stateError !== undefined) {
      return reject(stateError);
    }
    // Review preflight also runs when retrying a prior launch.
    const reviewStatus = yield* checkReviewEngine(cwd, flags.reviewAgent);
    return reviewStatus === undefined ? undefined : rejectBody(reviewStatus);
  });
