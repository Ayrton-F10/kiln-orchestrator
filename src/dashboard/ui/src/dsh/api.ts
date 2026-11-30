import { isRecord, readJson, stringField } from "../dom.js";
import type { DashboardState } from "../types.js";

export interface Workspace {
  readonly cwd: string;
  readonly label: string;
}

interface ErrorBody {
  readonly error?: string;
  readonly detail?: string;
}

const endpoint = (path: string, cwd?: string): string =>
  `/kiln/api/${path}${cwd === undefined ? "" : `?${new URLSearchParams({ cwd })}`}`;

const isWorkspace = (value: unknown): value is Workspace =>
  isRecord(value) &&
  stringField(value, "cwd") !== undefined &&
  stringField(value, "label") !== undefined;

const isWorkspaceList = (value: unknown): value is Workspace[] => {
  if (!Array.isArray(value)) {
    return false;
  }
  for (const item of value) {
    if (!isWorkspace(item)) {
      return false;
    }
  }
  return true;
};

const isDashboardState = (value: unknown): value is DashboardState =>
  isRecord(value) && Array.isArray(value.runs);

const readErrorBody = async (response: Response): Promise<ErrorBody> => {
  const payload: unknown = await response.json().catch(() => undefined);
  if (!isRecord(payload)) {
    return {};
  }
  return {
    error: stringField(payload, "error"),
    detail: stringField(payload, "detail"),
  };
};

const assertOk = async (response: Response): Promise<void> => {
  if (response.ok) {
    return;
  }
  if (response.status === 503) {
    throw new Error("Kiln is unavailable. Start the local Kiln dashboard.");
  }
  const body = await readErrorBody(response);
  throw new Error(
    [
      body.error ?? `Kiln request failed (HTTP ${response.status}).`,
      body.detail,
    ]
      .filter(Boolean)
      .join("\n"),
  );
};

const request = async <T>(
  url: string,
  options: RequestInit,
  isPayload: (value: unknown) => value is T,
): Promise<T> => {
  const response = await fetch(url, options);
  await assertOk(response);
  return readJson(response, isPayload);
};

const requestPayload = async (
  url: string,
  options: RequestInit,
): Promise<unknown> => {
  const response = await fetch(url, options);
  await assertOk(response);
  const payload: unknown = await response.json();
  return payload;
};

export const loadWorkspaces = (signal: AbortSignal): Promise<Workspace[]> =>
  request(endpoint("workspaces"), { signal }, isWorkspaceList);

export const launch = (
  cwd: string,
  prompt: string,
  name: string,
): Promise<unknown> =>
  requestPayload(endpoint("orchestrate", cwd), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ cwd, prompt, name }),
  });

export const runAction = (
  cwd: string,
  runId: string,
  action: "abort" | "rerun",
): Promise<unknown> =>
  requestPayload(endpoint(`runs/${encodeURIComponent(runId)}/${action}`, cwd), {
    method: "POST",
  });

interface RefresherOptions {
  readonly cwd: string;
  readonly signal: AbortSignal;
  readonly onState: (state: DashboardState) => void;
  readonly onError: (error: Error) => void;
}

const createRefresher = ({
  cwd,
  signal,
  onState,
  onError,
}: RefresherOptions): (() => Promise<void>) => {
  let refreshPending = false;
  let loading = false;
  const refresh = async (): Promise<void> => {
    if (signal.aborted) {
      return;
    }
    if (loading) {
      refreshPending = true;
      return;
    }
    loading = true;
    try {
      const state = await request(
        endpoint("state", cwd),
        { signal },
        isDashboardState,
      );
      if (!signal.aborted) {
        onState(state);
      }
    } catch (error) {
      if (!signal.aborted) {
        onError(error instanceof Error ? error : new Error(String(error)));
      }
    } finally {
      loading = false;
      if (refreshPending) {
        refreshPending = false;
        void refresh();
      }
    }
  };
  return refresh;
};

const connectEvents = (
  cwd: string,
  refresh: () => Promise<void>,
  onError: (error: Error) => void,
): { readonly close: () => void } => {
  let source: EventSource | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const connect = (): void => {
    source = new EventSource(endpoint("events", cwd));
    source.addEventListener("open", () => {
      void refresh();
    });
    source.addEventListener("message", () => {
      void refresh();
    });
    source.addEventListener("error", () => {
      onError(new Error("Live updates disconnected. Reconnecting to Kiln…"));
      if (source?.readyState === EventSource.CLOSED) {
        retry = setTimeout(connect, 2000);
      }
    });
  };
  connect();
  return {
    close: () => {
      clearTimeout(retry);
      source?.close();
    },
  };
};

export const watchState = (
  cwd: string,
  onState: (state: DashboardState) => void,
  onError: (error: Error) => void,
): { refresh: () => void; close: () => void } => {
  const abort = new AbortController();
  const refresh = createRefresher({
    cwd,
    signal: abort.signal,
    onState,
    onError,
  });
  const events = connectEvents(cwd, refresh, onError);
  void refresh();
  return {
    refresh: () => {
      void refresh();
    },
    close: () => {
      abort.abort();
      events.close();
    },
  };
};
