import { orchestrationDisplayKey, runDisplayKey } from "./display-ids.js";
import { canRerun } from "./rerun.js";
import type { DashboardWorkspace } from "./workspace.js";
import type {
  DashboardRun,
  OrchestrationHistoryEdit,
  OrchestrationPlan,
} from "./types.js";

export const summarizeRun = (
  registry: DashboardWorkspace["registry"],
  run: DashboardRun,
) => {
  const { abortController: _abort, checkpoint: _checkpoint, ...entry } = run;
  const displayId = registry.displayIds.get(runDisplayKey(run));
  const summary =
    entry.meta === undefined
      ? { ...entry, displayId }
      : { ...entry, orchestrationDisplayId: displayId };
  return { ...summary, canRerun: canRerun(registry, run) };
};

export const summarizePlan = (
  registry: DashboardWorkspace["registry"],
  plan: OrchestrationPlan,
) => ({
  ...plan,
  displayId: registry.displayIds.get(
    orchestrationDisplayKey(plan.orchestrationId),
  ),
});

export const nextHistory = (
  current: { readonly tags: readonly string[]; readonly archived: boolean },
  edit: OrchestrationHistoryEdit,
) => {
  const tags = [...current.tags];
  let { archived } = current;
  if (edit.action === "set-archived") {
    ({ archived } = edit);
  } else {
    const index = tags.findIndex(
      (tag) => tag.toLowerCase() === edit.tag.toLowerCase(),
    );
    if (edit.action === "add-tag" && index === -1) {
      tags.push(edit.tag);
    }
    if (edit.action === "remove-tag" && index !== -1) {
      tags.splice(index, 1);
    }
  }
  return { tags, archived };
};
