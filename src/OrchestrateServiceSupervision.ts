/**
 * The orchestration's adapter for the supervisor.
 *
 * The supervisor itself is source-agnostic; this module maps the live
 * dashboard to its input, runs the model inside the task's own sandbox, and
 * then does the two things a verdict is for: arm the retry with the resume
 * instructions, and tell the wave loop to stand down when the failure is not
 * the work's to fix.
 */

import type { FileSystem } from "@effect/platform";
import { Effect } from "effect";
import type {
  DashboardRun,
  OrchestrationPlan,
  OrchestrationPlanTask,
  SandcastleDashboard,
} from "./dashboard/types.js";
import type {
  SupervisionError,
  SupervisionInput,
  SupervisionOutcome,
  SupervisionTask,
} from "@f10-io/kiln-supervision";
import { latest, runsFor, toRun } from "./kiln/supervision/live.js";
import { superviseFailure } from "@f10-io/kiln-supervision";
import type {
  CascadeGateway,
  OrchestrateTaskResult,
} from "./orchestrate/index.js";
import { runSupervisorInSandbox } from "./OrchestrateServiceSupervisionModel.js";
import type { SandboxHandle } from "./OrchestrateServiceSandbox.js";

export interface SupervisionRequest {
  readonly root: string;
  readonly dashboard: SandcastleDashboard | undefined;
  readonly plan: OrchestrationPlan;
  readonly planTask: OrchestrationPlanTask | undefined;
  readonly result: OrchestrateTaskResult;
  readonly agentName: string;
  readonly workerModel: string;
  readonly supervisor: boolean;
  readonly supervisorModel: string;
  readonly cascade: CascadeGateway | undefined;
  readonly sandbox: SandboxHandle;
  readonly now: Date;
}

interface Prepared {
  readonly input: SupervisionInput;
  readonly run: DashboardRun;
}

const taskOf = (
  planTask: OrchestrationPlanTask,
  result: OrchestrateTaskResult,
): SupervisionTask => ({
  key: planTask.key,
  title: planTask.title,
  body: planTask.body,
  branch: planTask.branch,
  acceptance: planTask.acceptance,
  dependsOn: planTask.dependsOn,
  blocked: planTask.blocked === true,
  outcome: {
    status: result.status,
    review: result.review === "not reviewed" ? undefined : result.review,
    detail: result.detail,
  },
});

const inputFor = (params: {
  readonly request: SupervisionRequest;
  readonly planTask: OrchestrationPlanTask;
  readonly run: DashboardRun;
  readonly runs: readonly DashboardRun[];
}): SupervisionInput => {
  const { request, planTask, run, runs } = params;
  return {
    root: request.root,
    orchestration: {
      id: request.plan.orchestrationId,
      name: request.plan.name,
      issueRef: request.plan.issueRef,
      outcome: request.plan.outcome?.status,
    },
    run: toRun(run),
    task: taskOf(planTask, request.result),
    siblings: runs
      .filter((sibling) => sibling.runId !== run.runId)
      .map((sibling) => toRun(sibling)),
    now: request.now,
    runModel: runSupervisorInSandbox({
      sandbox: request.sandbox,
      agentName: request.agentName,
      supervisorModel: request.supervisorModel,
      workerModel: request.workerModel,
      orchestrationId: request.plan.orchestrationId,
      taskKey: planTask.key,
      cascade: request.cascade,
    }),
  };
};

const prepare = (request: SupervisionRequest): Prepared | undefined => {
  const { dashboard, planTask } = request;
  if (
    !request.supervisor ||
    dashboard === undefined ||
    planTask === undefined
  ) {
    return undefined;
  }
  const runs = runsFor(dashboard, request.plan.orchestrationId, planTask.key);
  const run = latest(runs);
  return run === undefined
    ? undefined
    : {
        run,
        input: inputFor({ request, planTask, run, runs }),
      };
};

/**
 * Supervise a failed deliverable. A supervision failure is returned to the
 * caller, which reports it; it never replaces the deliverable's own failure.
 */
export interface Supervised {
  readonly outcome: SupervisionOutcome;
  readonly run: DashboardRun;
}

export const superviseFailedTask = (
  request: SupervisionRequest,
): Effect.Effect<
  Supervised | undefined,
  SupervisionError,
  FileSystem.FileSystem
> => {
  const prepared = prepare(request);
  if (prepared === undefined) {
    return Effect.sync(() => undefined);
  }
  return Effect.gen(function* () {
    const outcome = yield* superviseFailure(prepared.input);
    if (outcome.verdict.resumeInstructions !== undefined) {
      prepared.run.checkpoint = {
        ...prepared.run.checkpoint,
        feedback: outcome.verdict.resumeInstructions,
      };
    }
    return { outcome, run: prepared.run };
  });
};
