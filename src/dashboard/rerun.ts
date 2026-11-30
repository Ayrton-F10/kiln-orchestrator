import type { DashboardRegistry } from "./registry-types.js";
import type { DashboardRun } from "./types.js";

/** Whether a failed run can be resumed from its last checkpoint. */
export const canRerun = (
  registry: DashboardRegistry,
  run: Pick<DashboardRun, "status" | "meta" | "checkpoint">,
): boolean => {
  const { meta } = run;
  if (
    run.status !== "failed" ||
    meta === undefined ||
    !registry.launches.has(meta.orchestrationId)
  ) {
    return false;
  }
  if (meta.phase === "planner") {
    return !registry.plans.has(meta.orchestrationId);
  }
  const plan = registry.plans.get(meta.orchestrationId);
  if (plan?.outcome?.status !== "failed") {
    return false;
  }
  if (meta.phase === "merger") {
    return true;
  }
  return (
    run.checkpoint !== undefined &&
    plan.tasks.some(
      (task) => task.key === meta.taskKey && task.outcome?.status === "failed",
    )
  );
};
