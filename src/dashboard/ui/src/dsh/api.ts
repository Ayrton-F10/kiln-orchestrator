import type { DashboardState } from "../types.js";

export interface Workspace {
  readonly cwd: string;
  readonly label: string;
}

function endpoint(path: string, cwd?: string): string {
  return `/kiln/api/${path}${cwd === undefined ? "" : `?${new URLSearchParams({ cwd })}`}`;
}

async function request<T>(url: string, options: RequestInit): Promise<T> {
  const response = await fetch(url, options);
  if (!response.ok) {
    if (response.status === 503)
      throw new Error("Kiln is unavailable. Start the local Kiln dashboard.");
    const body: { error?: string; detail?: string } = await response
      .json()
      .catch(() => ({}));
    throw new Error(
      [
        body.error ?? `Kiln request failed (HTTP ${response.status}).`,
        body.detail,
      ]
        .filter(Boolean)
        .join("\n"),
    );
  }
  return response.json() as Promise<T>;
}

export const loadWorkspaces = (signal: AbortSignal): Promise<Workspace[]> =>
  request(endpoint("workspaces"), { signal });

export const launch = (
  cwd: string,
  prompt: string,
  name: string,
): Promise<unknown> =>
  request(endpoint("orchestrate", cwd), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ cwd, prompt, name }),
  });

export const runAction = (
  cwd: string,
  runId: string,
  action: "abort" | "rerun",
): Promise<unknown> =>
  request(endpoint(`runs/${encodeURIComponent(runId)}/${action}`, cwd), {
    method: "POST",
  });

export function watchState(
  cwd: string,
  onState: (state: DashboardState) => void,
  onError: (error: Error) => void,
): { refresh: () => void; close: () => void } {
  const abort = new AbortController();
  let source: EventSource;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let refreshPending = false;
  let loading = false;
  const refresh = async (): Promise<void> => {
    if (abort.signal.aborted) return;
    if (loading) {
      refreshPending = true;
      return;
    }
    loading = true;
    try {
      const state = await request<DashboardState>(endpoint("state", cwd), {
        signal: abort.signal,
      });
      if (!abort.signal.aborted) onState(state);
    } catch (error) {
      if (!abort.signal.aborted)
        onError(error instanceof Error ? error : new Error(String(error)));
    } finally {
      loading = false;
      if (refreshPending) {
        refreshPending = false;
        void refresh();
      }
    }
  };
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
      if (source.readyState === EventSource.CLOSED)
        retry = setTimeout(connect, 2000);
    });
  };
  connect();
  void refresh();
  return {
    refresh: () => {
      void refresh();
    },
    close: () => {
      abort.abort();
      clearTimeout(retry);
      source.close();
    },
  };
}
