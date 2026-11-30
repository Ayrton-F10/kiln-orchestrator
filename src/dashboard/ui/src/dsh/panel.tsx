import { Button, Input, Tag } from "@deepseek-ai/dsh-client-ui-primitives";
import type { TagTone } from "@deepseek-ai/dsh-client-ui-primitives";
import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { groupRuns } from "../group-runs.js";
import type { ChipStatus, PhaseChipModel } from "../group-runs.js";
import type { DashboardRun, DashboardState } from "../types.js";
import { launch, loadWorkspaces, runAction, watchState } from "./api.js";
import type { Workspace } from "./api.js";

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

function Status({ status }: { readonly status: ChipStatus }) {
  return <Tag tone={statusTones[status]}>{statusLabels[status]}</Tag>;
}

function PhaseList({
  phases,
  runs,
  onRerun,
  disabled,
}: {
  readonly phases: readonly PhaseChipModel[];
  readonly runs: ReadonlyMap<string, DashboardRun>;
  readonly onRerun: (runId: string) => void;
  readonly disabled: boolean;
}) {
  return (
    <ul className="kilnPanel-phases">
      {phases.map((phase) => {
        const run =
          phase.runId === undefined ? undefined : runs.get(phase.runId);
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
                  onClick={() => onRerun(run.runId)}
                >
                  Rerun
                </Button>
              )}
            </div>
            {phase.error && <p className="kilnPanel-message">{phase.error}</p>}
          </li>
        );
      })}
    </ul>
  );
}

function Orchestrations({
  snapshot,
  onAction,
  disabled,
}: {
  readonly snapshot: DashboardState;
  readonly onAction: (runId: string, action: "abort" | "rerun") => void;
  readonly disabled: boolean;
}) {
  const rows = useMemo(
    () =>
      groupRuns(
        snapshot.runs,
        snapshot.plans ?? [],
        snapshot.orchestrationHistory,
      )
        .orchestrations.filter((group) => !group.history?.archived)
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt)),
    [snapshot],
  );
  const runs = useMemo(
    () => new Map(snapshot.runs.map((run) => [run.runId, run])),
    [snapshot.runs],
  );
  return (
    <section aria-labelledby="kilnPanel-runs">
      <h2 id="kilnPanel-runs">Orchestrations</h2>
      {rows.length === 0 && <p>No orchestrations yet.</p>}
      {rows.map((group, index) => {
        const active =
          group.outcome === undefined
            ? group.runIds.find((id) => runs.get(id)?.status === "running")
            : undefined;
        return (
          <details
            className="kilnPanel-group"
            key={group.orchestrationId}
            open={index === 0}
          >
            <summary>
              <span>{group.name}</span>
              {group.displayId && (
                <span className="kilnPanel-muted">{group.displayId}</span>
              )}
              <Status status={group.status} />
            </summary>
            <div className="kilnPanel-groupBody">
              {active && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={disabled}
                  onClick={() => onAction(active, "abort")}
                >
                  Abort orchestration
                </Button>
              )}
              {group.outcome?.detail && (
                <p className="kilnPanel-message">{group.outcome.detail}</p>
              )}
              <PhaseList
                phases={group.globalChips}
                runs={runs}
                onRerun={(id) => onAction(id, "rerun")}
                disabled={disabled}
              />
              {group.tasks.map((task) => (
                <section className="kilnPanel-task" key={task.key}>
                  <div className="kilnPanel-row">
                    <h3>{task.title}</h3>
                    <Status status={task.blocked ? "blocked" : task.status} />
                  </div>
                  {task.outcome?.detail && (
                    <p className="kilnPanel-message">{task.outcome.detail}</p>
                  )}
                  <PhaseList
                    phases={task.chips}
                    runs={runs}
                    onRerun={(id) => onAction(id, "rerun")}
                    disabled={disabled}
                  />
                </section>
              ))}
            </div>
          </details>
        );
      })}
    </section>
  );
}

function ProjectPanel({ cwd }: { readonly cwd: string }) {
  const [snapshot, setSnapshot] = useState<DashboardState>();
  const [connectionError, setConnectionError] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const [name, setName] = useState("");
  const [prompt, setPrompt] = useState("");
  const subscription = useRef<ReturnType<typeof watchState>>(null);

  useEffect(() => {
    const watcher = watchState(
      cwd,
      (state) => {
        setSnapshot(state);
        setConnectionError("");
      },
      (error) => setConnectionError(error.message),
    );
    subscription.current = watcher;
    return () => {
      subscription.current = null;
      watcher.close();
    };
  }, [cwd]);

  const perform = async (
    action: () => Promise<unknown>,
    success: () => void,
  ): Promise<void> => {
    setPending(true);
    setActionError("");
    setNotice("");
    try {
      await action();
      success();
      subscription.current?.refresh();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : String(error));
    } finally {
      setPending(false);
    }
  };

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (prompt.trim() === "" || pending) return;
    void perform(
      () => launch(cwd, prompt, name),
      () => {
        setName("");
        setPrompt("");
        setNotice("Orchestration submitted.");
      },
    );
  };

  const act = (runId: string, action: "abort" | "rerun"): void => {
    void perform(
      () => runAction(cwd, runId, action),
      () => {
        setNotice(action === "abort" ? "Abort requested." : "Rerun submitted.");
      },
    );
  };

  const disabled = pending || snapshot === undefined || connectionError !== "";
  return (
    <>
      {connectionError && (
        <p role="alert" className="kilnPanel-message">
          {connectionError}
        </p>
      )}
      <form
        className="kilnPanel-form"
        onSubmit={submit}
        aria-label="New orchestration"
      >
        <label htmlFor="kilnPanel-prompt">Task</label>
        <textarea
          id="kilnPanel-prompt"
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          rows={4}
          placeholder="Describe what should change and how to verify it"
          required
        />
        <label htmlFor="kilnPanel-name">Name (optional)</label>
        <Input
          id="kilnPanel-name"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <div>
          <Button
            type="submit"
            variant="primary"
            disabled={disabled || prompt.trim() === ""}
          >
            Launch orchestration
          </Button>
        </div>
      </form>
      {actionError && (
        <p role="alert" className="kilnPanel-message">
          {actionError}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {snapshot ? (
        <Orchestrations
          snapshot={snapshot}
          onAction={act}
          disabled={disabled}
        />
      ) : (
        !connectionError && <p role="status">Loading orchestrations…</p>
      )}
    </>
  );
}

export function KilnPanel() {
  const [workspaces, setWorkspaces] = useState<readonly Workspace[]>();
  const [cwd, setCwd] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const abort = new AbortController();
    let retry: ReturnType<typeof setTimeout> | undefined;
    const load = async (): Promise<void> => {
      try {
        const projects = await loadWorkspaces(abort.signal);
        if (abort.signal.aborted) return;
        setWorkspaces(projects);
        setCwd(projects[0]?.cwd ?? "");
        setError("");
      } catch (problem) {
        if (abort.signal.aborted) return;
        setError(problem instanceof Error ? problem.message : String(problem));
        retry = setTimeout(() => {
          void load();
        }, 2000);
      }
    };
    void load();
    return () => {
      abort.abort();
      clearTimeout(retry);
    };
  }, []);

  return (
    <div className="kilnPanel">
      <div className="kilnPanel-content">
        <header className="kilnPanel-header">
          <h1>Kiln</h1>
          <a href="/kiln/" target="_blank" rel="noreferrer">
            Open full dashboard
          </a>
        </header>
        {error && <p role="alert">{error}</p>}
        {!workspaces && !error && <p role="status">Loading Kiln projects…</p>}
        {workspaces?.length === 0 && (
          <p>Add a project in the full dashboard to launch an orchestration.</p>
        )}
        {workspaces && cwd && (
          <>
            <label className="kilnPanel-project" htmlFor="kilnPanel-project">
              Project
              <select
                id="kilnPanel-project"
                value={cwd}
                onChange={(event) => setCwd(event.target.value)}
              >
                {workspaces.map((workspace) => (
                  <option
                    key={workspace.cwd}
                    value={workspace.cwd}
                    title={workspace.cwd}
                  >
                    {workspace.label}
                  </option>
                ))}
              </select>
            </label>
            <ProjectPanel key={cwd} cwd={cwd} />
          </>
        )}
      </div>
    </div>
  );
}
