import { Button, Tag } from "@deepseek-ai/dsh-client-ui-primitives";
import type { TagTone } from "@deepseek-ai/dsh-client-ui-primitives";
import { useMemo } from "react";
import { groupRuns } from "../group-runs.js";
import type {
  ChipStatus,
  OrchestrationGroupModel,
  PhaseChipModel,
  TaskRowModel,
} from "../group-runs.js";
import type { DashboardRun, DashboardState } from "../types.js";

const statusLabels: Record<ChipStatus, string> = {
  queued: "Queued",
  running: "Running",
  completed: "Completed",
  failed: "Failed",
  aborted: "Aborted",
  blocked: "Blocked",
};
const statusTones: Record<ChipStatus, TagTone> = {
  queued: "quiet",
  running: "info",
  completed: "success",
  failed: "danger",
  aborted: "warning",
  blocked: "warning",
};

const Status = ({ status }: { readonly status: ChipStatus }) => (
  <Tag tone={statusTones[status]}>{statusLabels[status]}</Tag>
);

interface PhaseListProps {
  readonly phases: readonly PhaseChipModel[];
  readonly runs: ReadonlyMap<string, DashboardRun>;
  readonly onRerun: (runId: string) => void;
  readonly disabled: boolean;
}

const PhaseList = ({ phases, runs, onRerun, disabled }: PhaseListProps) => (
  <ul className="kilnPanel-phases">
    {phases.map((phase) => {
      const run = phase.runId === undefined ? undefined : runs.get(phase.runId);
      return (
        <li key={phase.phase}>
          <div className="kilnPanel-row">
            <span>{phase.label}</span>
            <Status status={phase.status} />
            {run?.status === "failed" && run.canRerun === true && (
              <Button
                size="sm"
                variant="outline"
                disabled={disabled}
                aria-label={`Rerun ${phase.label}`}
                onClick={() => {
                  onRerun(run.runId);
                }}
              >
                Rerun
              </Button>
            )}
          </div>
          {phase.error !== undefined && phase.error !== "" && (
            <p className="kilnPanel-message">{phase.error}</p>
          )}
        </li>
      );
    })}
  </ul>
);

interface TaskSectionProps {
  readonly task: TaskRowModel;
  readonly runs: ReadonlyMap<string, DashboardRun>;
  readonly onAction: (runId: string, action: "abort" | "rerun") => void;
  readonly disabled: boolean;
}

const TaskSection = ({ task, runs, onAction, disabled }: TaskSectionProps) => {
  const detail = task.outcome?.detail;
  return (
    <section className="kilnPanel-task">
      <div className="kilnPanel-row">
        <h3>{task.title}</h3>
        <Status status={task.blocked ? "blocked" : task.status} />
      </div>
      {detail !== undefined && detail !== "" && (
        <p className="kilnPanel-message">{detail}</p>
      )}
      <PhaseList
        phases={task.chips}
        runs={runs}
        onRerun={(id) => {
          onAction(id, "rerun");
        }}
        disabled={disabled}
      />
    </section>
  );
};

interface OrchestrationSummaryProps {
  readonly group: OrchestrationGroupModel;
}

const OrchestrationSummary = ({ group }: OrchestrationSummaryProps) => (
  <summary>
    <span>{group.name}</span>
    {group.displayId !== undefined && group.displayId !== "" && (
      <span className="kilnPanel-muted">{group.displayId}</span>
    )}
    <Status status={group.status} />
  </summary>
);

interface TaskListProps {
  readonly tasks: readonly TaskRowModel[];
  readonly runs: ReadonlyMap<string, DashboardRun>;
  readonly onAction: (runId: string, action: "abort" | "rerun") => void;
  readonly disabled: boolean;
}

const TaskList = ({ tasks, runs, onAction, disabled }: TaskListProps) => (
  <>
    {tasks.map((task) => (
      <TaskSection
        key={task.key}
        task={task}
        runs={runs}
        onAction={onAction}
        disabled={disabled}
      />
    ))}
  </>
);

interface OrchestrationGroupProps {
  readonly group: OrchestrationGroupModel;
  readonly runs: ReadonlyMap<string, DashboardRun>;
  readonly onAction: (runId: string, action: "abort" | "rerun") => void;
  readonly disabled: boolean;
  readonly open: boolean;
}

const OrchestrationGroup = ({
  group,
  runs,
  onAction,
  disabled,
  open,
}: OrchestrationGroupProps) => {
  const active =
    group.outcome === undefined
      ? group.runIds.find((id) => runs.get(id)?.status === "running")
      : undefined;
  const detail = group.outcome?.detail;
  return (
    <details className="kilnPanel-group" open={open}>
      <OrchestrationSummary group={group} />
      <div className="kilnPanel-groupBody">
        {active !== undefined && (
          <Button
            size="sm"
            variant="outline"
            disabled={disabled}
            onClick={() => {
              onAction(active, "abort");
            }}
          >
            Abort orchestration
          </Button>
        )}
        {detail !== undefined && detail !== "" && (
          <p className="kilnPanel-message">{detail}</p>
        )}
        <PhaseList
          phases={group.globalChips}
          runs={runs}
          onRerun={(id) => {
            onAction(id, "rerun");
          }}
          disabled={disabled}
        />
        <TaskList
          tasks={group.tasks}
          runs={runs}
          onAction={onAction}
          disabled={disabled}
        />
      </div>
    </details>
  );
};

const sortByRecency = (
  groups: readonly OrchestrationGroupModel[],
): OrchestrationGroupModel[] =>
  groups.reduce<OrchestrationGroupModel[]>((sorted, group) => {
    const index = sorted.findIndex(
      (other) => group.startedAt.localeCompare(other.startedAt) > 0,
    );
    if (index === -1) {
      sorted.push(group);
    } else {
      sorted.splice(index, 0, group);
    }
    return sorted;
  }, []);

interface OrchestrationsProps {
  readonly snapshot: DashboardState;
  readonly onAction: (runId: string, action: "abort" | "rerun") => void;
  readonly disabled: boolean;
}

export const Orchestrations = ({
  snapshot,
  onAction,
  disabled,
}: OrchestrationsProps) => {
  const rows = useMemo(() => {
    const grouped = groupRuns(
      snapshot.runs,
      snapshot.plans ?? [],
      snapshot.orchestrationHistory,
    ).orchestrations.filter((group) => group.history?.archived !== true);
    return sortByRecency(grouped);
  }, [snapshot]);
  const runs = useMemo(
    () => new Map(snapshot.runs.map((run) => [run.runId, run])),
    [snapshot.runs],
  );
  return (
    <section aria-labelledby="kilnPanel-runs">
      <h2 id="kilnPanel-runs">Orchestrations</h2>
      {rows.length === 0 && <p>No orchestrations yet.</p>}
      {rows.map((group, index) => (
        <OrchestrationGroup
          key={group.orchestrationId}
          group={group}
          runs={runs}
          onAction={onAction}
          disabled={disabled}
          open={index === 0}
        />
      ))}
    </section>
  );
};
