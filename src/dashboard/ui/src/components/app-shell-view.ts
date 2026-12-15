import { customEventDetail, isRecord, mustQuery, stringField } from "../dom.js";
import { orchestrationTitle } from "../orchestration-presentation.js";
import { isListedIssue } from "../data-source.js";
import type { DataSource } from "../data-source.js";
import type { AppState, DashboardState, ListedIssue } from "../types.js";
import type { IssueList } from "./issue-list.js";
import type { OrchestrationOverview } from "./orchestration-overview.js";
import type { RunDetail } from "./run-detail.js";
import type { RunList } from "./run-list.js";

export { APP_SHELL_TEMPLATE, wireModal } from "./app-shell-template.js";

type OrchestrationGroup = NonNullable<ReturnType<RunList["getOrchestration"]>>;
interface WorkspaceChangeDetail {
  readonly cwd: string;
}
interface RunSelectDetail {
  readonly runId: string;
}
interface OrchestrationSelectDetail {
  readonly orchestrationId: string;
}
interface HistoryViewDetail {
  readonly orchestrationId: string | null;
  readonly runId: string | null;
}
const isWorkspaceChangeDetail = (
  value: unknown,
): value is WorkspaceChangeDetail =>
  isRecord(value) && stringField(value, "cwd") !== undefined;
const isRunSelectDetail = (value: unknown): value is RunSelectDetail =>
  isRecord(value) && stringField(value, "runId") !== undefined;
const isOrchestrationSelectDetail = (
  value: unknown,
): value is OrchestrationSelectDetail =>
  isRecord(value) && stringField(value, "orchestrationId") !== undefined;
const isHistoryViewDetail = (value: unknown): value is HistoryViewDetail => {
  if (!isRecord(value)) {
    return false;
  }
  const { orchestrationId, runId } = value;
  return (
    (orchestrationId === null || typeof orchestrationId === "string") &&
    (runId === null || typeof runId === "string")
  );
};
export const workspaceChangeDetail = (
  event: Event,
): WorkspaceChangeDetail | undefined =>
  customEventDetail(event, isWorkspaceChangeDetail);
export const runSelectDetail = (event: Event): RunSelectDetail | undefined =>
  customEventDetail(event, isRunSelectDetail);
export const orchestrationSelectDetail = (
  event: Event,
): OrchestrationSelectDetail | undefined =>
  customEventDetail(event, isOrchestrationSelectDetail);
export const historyViewDetail = (
  event: Event,
): HistoryViewDetail | undefined =>
  customEventDetail(event, isHistoryViewDetail);
export const orchestrateIssueDetail = (event: Event): ListedIssue | undefined =>
  customEventDetail(event, isListedIssue);
const isIssuesLoadedDetail = (
  value: unknown,
): value is { readonly count: number } =>
  isRecord(value) && typeof value.count === "number";
export const issuesLoadedDetail = (event: Event): number | undefined =>
  customEventDetail(event, isIssuesLoadedDetail)?.count;
export const hasRetryTarget = (event: Event): boolean =>
  event.target instanceof HTMLElement &&
  Object.hasOwn(event.target.dataset, "retry");
/** The element that opened the detail pane, if it is still in the document. */
export const listOpener = (event: Event): HTMLElement | null => {
  const [card] = event.composedPath();
  return card instanceof HTMLElement ? card : null;
};
export const focusListReturn = (
  root: ShadowRoot,
  opener: HTMLElement | null,
): void => {
  const row =
    opener?.isConnected === true
      ? opener.shadowRoot?.querySelector<HTMLElement>(".overview, .card")
      : undefined;
  (row ?? root.querySelector<HTMLElement>("#runs-nav"))?.focus({
    preventScroll: true,
  });
};
export interface DashboardLoad {
  readonly source: DataSource;
  readonly isCurrent: () => boolean;
  readonly onState: (state: DashboardState) => void;
  readonly onError: (error: unknown) => void;
}
export const loadDashboardState = (load: DashboardLoad): void => {
  void load.source
    .getState()
    .then((state) => {
      if (load.isCurrent()) {
        load.onState(state);
      }
      return undefined;
    })
    .catch((error: unknown) => {
      if (load.isCurrent()) {
        load.onError(error);
      }
    });
};
const CONNECTION_LABELS: Record<AppState["connectionStatus"], string> = {
  connecting: "Connecting…",
  live: "Live",
  reconnecting: "Reconnecting…",
  error: "Offline",
};
export const renderShellHeader = (
  root: ShadowRoot,
  status: AppState["connectionStatus"],
): void => {
  const connection = root.querySelector<HTMLElement>("#connection");
  if (connection === null) {
    return;
  }
  connection.textContent = CONNECTION_LABELS[status];
  connection.dataset.status = status;
};
export interface ShellNavigationInput {
  readonly root: ShadowRoot;
  readonly settingsOpen: boolean;
  readonly archived: boolean;
  readonly issues: boolean;
  readonly showingDetail: boolean;
  readonly workspaceLabel: string | undefined;
}
const navigationTarget = (input: ShellNavigationInput): string => {
  if (input.settingsOpen) {
    return "settings-nav";
  }
  if (input.issues) {
    return "issues-nav";
  }
  return input.archived ? "archived-nav" : "runs-nav";
};
const viewLabel = (input: ShellNavigationInput): string => {
  if (input.settingsOpen) {
    return "Project settings";
  }
  if (input.issues) {
    return "Issues";
  }
  return input.archived ? "Archived" : "Runs";
};
export const renderShellNavigation = (input: ShellNavigationInput): void => {
  const { root } = input;
  const current = navigationTarget(input);
  mustQuery(root, "#workspace-name", HTMLElement).textContent =
    input.workspaceLabel ?? "Kiln";
  mustQuery(root, "#view-name", HTMLElement).textContent = viewLabel(input);
  mustQuery(root, ".search", HTMLElement).hidden =
    input.settingsOpen || input.issues || input.showingDetail;
  mustQuery(root, "#back-to-runs", HTMLElement).textContent = input.archived
    ? "← Back to archived"
    : "← Back to runs";
  for (const button of root.querySelectorAll("nav button[id$='-nav']")) {
    if (button.id === current) {
      button.setAttribute("aria-current", "page");
    } else {
      button.removeAttribute("aria-current");
    }
  }
};
export interface ShellRenderInput {
  readonly root: ShadowRoot;
  readonly state: AppState;
  readonly source: DataSource;
  readonly selectedOrchestrationId: string | null;
  readonly showingDetail: boolean;
  readonly issuesView: boolean;
  readonly activeWorkspace: string;
  readonly successBanner: string;
  readonly settingsOpen: boolean;
  readonly workspaceLabel: string | undefined;
  readonly abortingRunIds: ReadonlySet<string>;
}
const selectedGroup = (
  list: RunList | null,
  input: ShellRenderInput,
): OrchestrationGroup | undefined =>
  input.selectedOrchestrationId === null
    ? undefined
    : list?.getOrchestration(input.selectedOrchestrationId);
const renderOverview = (
  input: ShellRenderInput,
  list: RunList | null,
): void => {
  const overview = input.root.querySelector<OrchestrationOverview>(
    "orchestration-overview",
  );
  if (overview === null) {
    return;
  }
  const group = selectedGroup(list, input);
  overview.hidden = !input.showingDetail || group === undefined;
  overview.group = group;
};
const renderDetail = (input: ShellRenderInput, list: RunList | null): void => {
  const detail = input.root.querySelector<RunDetail>("run-detail");
  if (detail === null) {
    return;
  }
  const group = selectedGroup(list, input);
  detail.hidden = !input.showingDetail || group !== undefined;
  detail.cwd = input.activeWorkspace;
  detail.job = (id, signal) => input.source.getJob(id, signal);
  const selected = input.state.runs.find(
    (run) => run.runId === input.state.selectedRunId,
  );
  const parent =
    selected?.meta === undefined
      ? undefined
      : list?.getOrchestration(selected.meta.orchestrationId);
  detail.orchestrationTitle =
    parent === undefined
      ? undefined
      : orchestrationTitle(parent.name, parent.tasks);
  detail.abortPending =
    selected !== undefined && input.abortingRunIds.has(selected.runId);
  detail.run = selected ?? null;
};
export const renderShell = (input: ShellRenderInput): void => {
  const { root, state } = input;
  const list = root.querySelector<RunList>("run-list");
  list?.update(
    state.runs,
    state.plans,
    state.selectedRunId,
    state.loading,
    input.selectedOrchestrationId,
    state.orchestrationHistory,
    input.abortingRunIds,
  );
  renderOverview(input, list);
  renderDetail(input, list);
  const issues = root.querySelector<IssueList>("issue-list");
  issues?.update(state.plans, state.runs);
  if (issues !== null) {
    issues.hidden = !input.issuesView;
  }
  mustQuery(root, ".run-library", HTMLElement).hidden =
    input.showingDetail || input.issuesView;
  mustQuery(root, "#back-to-runs", HTMLElement).hidden = !input.showingDetail;
  renderShellNavigation({
    root,
    settingsOpen: input.settingsOpen,
    archived: list?.archivedView === true,
    issues: input.issuesView,
    showingDetail: input.showingDetail,
    workspaceLabel: input.workspaceLabel,
  });
  renderShellHeader(root, state.connectionStatus);
};
