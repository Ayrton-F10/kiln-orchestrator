import { Button, Input } from "@deepseek-ai/dsh-client-ui-primitives";
import { useEffect, useRef, useState } from "react";
import type { SubmitEventHandler } from "react";
import type { DashboardState } from "../types.js";
import { launch, loadWorkspaces, runAction, watchState } from "./api.js";
import type { Workspace } from "./api.js";
import { Orchestrations } from "./panel-orchestrations.js";

const useWorkspaces = () => {
  const [workspaces, setWorkspaces] = useState<readonly Workspace[]>();
  const [cwd, setCwd] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    const abort = new AbortController();
    let retry: ReturnType<typeof setTimeout> | undefined;
    const load = async (): Promise<void> => {
      try {
        const projects = await loadWorkspaces(abort.signal);
        if (abort.signal.aborted) {
          return;
        }
        setWorkspaces(projects);
        setCwd(projects[0]?.cwd ?? "");
        setError("");
      } catch (error_) {
        if (abort.signal.aborted) {
          return;
        }
        setError(error_ instanceof Error ? error_.message : String(error_));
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
  return { workspaces, cwd, setCwd, error };
};

const useSnapshot = (cwd: string) => {
  const [snapshot, setSnapshot] = useState<DashboardState>();
  const [connectionError, setConnectionError] = useState("");
  const subscription = useRef<ReturnType<typeof watchState>>(null);
  useEffect(() => {
    const watcher = watchState(
      cwd,
      (state) => {
        setSnapshot(state);
        setConnectionError("");
      },
      (error) => {
        setConnectionError(error.message);
      },
    );
    subscription.current = watcher;
    return () => {
      subscription.current = null;
      watcher.close();
    };
  }, [cwd]);
  return {
    snapshot,
    connectionError,
    refresh: () => {
      subscription.current?.refresh();
    },
  };
};

const usePendingAction = (refresh: () => void) => {
  const [pending, setPending] = useState(false);
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const run = async (
    action: () => Promise<unknown>,
    success: () => void,
  ): Promise<void> => {
    setPending(true);
    setActionError("");
    setNotice("");
    try {
      await action();
      success();
      refresh();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : String(error));
    } finally {
      setPending(false);
    }
  };
  return { pending, actionError, notice, setNotice, run };
};

interface LaunchFormProps {
  readonly prompt: string;
  readonly name: string;
  readonly disabled: boolean;
  readonly onPromptChange: (value: string) => void;
  readonly onNameChange: (value: string) => void;
  readonly onSubmit: SubmitEventHandler<HTMLFormElement>;
}

const LaunchForm = ({
  prompt,
  name,
  disabled,
  onPromptChange,
  onNameChange,
  onSubmit,
}: LaunchFormProps) => (
  <form
    className="kilnPanel-form"
    onSubmit={onSubmit}
    aria-label="New orchestration"
  >
    <label htmlFor="kilnPanel-prompt">Task</label>
    <textarea
      id="kilnPanel-prompt"
      value={prompt}
      onChange={(event) => {
        onPromptChange(event.target.value);
      }}
      rows={4}
      placeholder="Describe what should change and how to verify it"
      required
    />
    <label htmlFor="kilnPanel-name">Name (optional)</label>
    <Input
      id="kilnPanel-name"
      value={name}
      onChange={(event) => {
        onNameChange(event.target.value);
      }}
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
);

interface LaunchOrchestrationProps {
  readonly cwd: string;
  readonly disabled: boolean;
  readonly pending: boolean;
  readonly run: (
    action: () => Promise<unknown>,
    success: () => void,
  ) => Promise<void>;
  readonly onNotice: (message: string) => void;
}

const LaunchOrchestration = ({
  cwd,
  disabled,
  pending,
  run,
  onNotice,
}: LaunchOrchestrationProps) => {
  const [name, setName] = useState("");
  const [prompt, setPrompt] = useState("");
  const submit: SubmitEventHandler<HTMLFormElement> = (event) => {
    event.preventDefault();
    if (prompt.trim() === "" || pending) {
      return;
    }
    void run(
      () => launch(cwd, prompt, name),
      () => {
        setName("");
        setPrompt("");
        onNotice("Orchestration submitted.");
      },
    );
  };
  return (
    <LaunchForm
      prompt={prompt}
      name={name}
      disabled={disabled}
      onPromptChange={setPrompt}
      onNameChange={setName}
      onSubmit={submit}
    />
  );
};

const ProjectPanel = ({ cwd }: { readonly cwd: string }) => {
  const { snapshot, connectionError, refresh } = useSnapshot(cwd);
  const { pending, actionError, notice, setNotice, run } =
    usePendingAction(refresh);
  const disabled = pending || snapshot === undefined || connectionError !== "";
  const act = (runId: string, action: "abort" | "rerun"): void => {
    void run(
      () => runAction(cwd, runId, action),
      () => {
        setNotice(action === "abort" ? "Abort requested." : "Rerun submitted.");
      },
    );
  };
  return (
    <>
      {connectionError !== "" && (
        <p role="alert" className="kilnPanel-message">
          {connectionError}
        </p>
      )}
      <LaunchOrchestration
        cwd={cwd}
        disabled={disabled}
        pending={pending}
        run={run}
        onNotice={setNotice}
      />
      {actionError !== "" && (
        <p role="alert" className="kilnPanel-message">
          {actionError}
        </p>
      )}
      {notice !== "" && <p role="status">{notice}</p>}
      {snapshot === undefined ? (
        connectionError === "" && <p role="status">Loading orchestrations…</p>
      ) : (
        <Orchestrations
          snapshot={snapshot}
          onAction={act}
          disabled={disabled}
        />
      )}
    </>
  );
};

interface ProjectPickerProps {
  readonly workspaces: readonly Workspace[];
  readonly cwd: string;
  readonly onSelect: (cwd: string) => void;
}

const ProjectPicker = ({ workspaces, cwd, onSelect }: ProjectPickerProps) => (
  <label className="kilnPanel-project" htmlFor="kilnPanel-project">
    Project
    <select
      id="kilnPanel-project"
      value={cwd}
      onChange={(event) => {
        onSelect(event.target.value);
      }}
    >
      {workspaces.map((workspace) => (
        <option key={workspace.cwd} value={workspace.cwd} title={workspace.cwd}>
          {workspace.label}
        </option>
      ))}
    </select>
  </label>
);

export const KilnPanel = () => {
  const { workspaces, cwd, setCwd, error } = useWorkspaces();
  return (
    <div className="kilnPanel">
      <div className="kilnPanel-content">
        <header className="kilnPanel-header">
          <h1>Kiln</h1>
          <a href="/kiln/" target="_blank" rel="noreferrer">
            Open full dashboard
          </a>
        </header>
        {error !== "" && <p role="alert">{error}</p>}
        {workspaces === undefined && error === "" && (
          <p role="status">Loading Kiln projects…</p>
        )}
        {workspaces?.length === 0 && (
          <p>Add a project in the full dashboard to launch an orchestration.</p>
        )}
        {workspaces !== undefined && cwd !== "" && (
          <>
            <ProjectPicker
              workspaces={workspaces}
              cwd={cwd}
              onSelect={setCwd}
            />
            <ProjectPanel key={cwd} cwd={cwd} />
          </>
        )}
      </div>
    </div>
  );
};
