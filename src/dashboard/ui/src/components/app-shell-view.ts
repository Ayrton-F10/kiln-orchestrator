import { icon } from "../dashboard-icons.js";
import styles from "./app-shell.css?inline";
import { customEventDetail, isRecord, mustQuery, stringField } from "../dom.js";
import { orchestrationTitle } from "../orchestration-presentation.js";
import type { DataSource } from "../data-source.js";
import type { AppState, DashboardState } from "../types.js";
import type { OrchestrationOverview } from "./orchestration-overview.js";
import type { RunDetail } from "./run-detail.js";
import type { RunList } from "./run-list.js";

type OrchestrationGroup = NonNullable<ReturnType<RunList["getOrchestration"]>>;
export const APP_SHELL_TEMPLATE = `<style>${styles}</style>
  <aside class="sidebar">
    <workspace-tabs></workspace-tabs>
    <nav aria-label="Workspace">
      <div class="runs-nav"><button type="button" id="runs-nav">${icon("history")} Runs</button><button class="new-run-btn" id="new-run-btn" type="button" aria-label="New run" title="New run" aria-haspopup="dialog">${icon("plus")}</button></div>
      <button type="button" id="archived-nav">${icon("archived")} Archived</button>
      <button type="button" id="settings-nav">${icon("settings")} Project settings</button>
    </nav>
    <div class="sidebar-foot"><span id="connection" class="connection" role="status">Connecting…</span><theme-toggle></theme-toggle></div>
  </aside>
  <section class="main-panel" aria-label="Workspace content">
    <header class="topbar">
      <div class="path" aria-label="Current view"><span id="workspace-name">Kiln</span><span aria-hidden="true">›</span><span id="view-name" aria-current="page">Runs</span></div>
      <label class="search">${icon("search")}<input type="search" aria-label="Search runs" placeholder="Search runs…"></label>
    </header>
    <div class="shell">
      <div class="banners" aria-live="polite"></div>
      <div class="history">
        <button class="back" id="back-to-runs" type="button" hidden>← Back to runs</button>
        <div class="run-library"><run-list pane></run-list></div>
        <run-detail tabindex="-1" hidden></run-detail>
        <orchestration-overview tabindex="-1" hidden></orchestration-overview>
      </div>
      <project-settings hidden></project-settings>
    </div>
  </section>
  <dialog id="modal" aria-labelledby="modal-title">
    <div class="modal-header"><h2 id="modal-title">New orchestration</h2><button class="modal-close" id="modal-close" type="button" aria-label="Close">&times;</button></div>
    <orchestrate-form></orchestrate-form>
  </dialog>`;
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
const escapeHtml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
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
  readonly showingDetail: boolean;
  readonly workspaceLabel: string | undefined;
}
const navigationTarget = (input: ShellNavigationInput): string => {
  if (input.settingsOpen) {
    return "settings-nav";
  }
  return input.archived ? "archived-nav" : "runs-nav";
};
const viewLabel = (input: ShellNavigationInput): string => {
  if (input.settingsOpen) {
    return "Project settings";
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
    input.settingsOpen || input.showingDetail;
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
const bannerParts = (error: string | null, successBanner: string): string[] => {
  const parts: string[] = [];
  if (error !== null) {
    parts.push(
      `<div class="banner error">Failed to load runs. ${escapeHtml(error)} <button type="button" data-retry>Retry</button></div>`,
    );
  }
  if (successBanner !== "") {
    parts.push(
      `<div class="banner success">${escapeHtml(successBanner)}</div>`,
    );
  }
  return parts;
};
export const renderShellBanners = (
  root: ShadowRoot,
  error: string | null,
  successBanner: string,
): void => {
  const banners = root.querySelector<HTMLElement>(".banners");
  if (banners === null) {
    return;
  }
  banners.innerHTML = bannerParts(error, successBanner).join("");
};
export interface ShellRenderInput {
  readonly root: ShadowRoot;
  readonly state: AppState;
  readonly selectedOrchestrationId: string | null;
  readonly showingDetail: boolean;
  readonly activeWorkspace: string;
  readonly successBanner: string;
  readonly settingsOpen: boolean;
  readonly workspaceLabel: string | undefined;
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
  );
  renderOverview(input, list);
  renderDetail(input, list);
  mustQuery(root, ".run-library", HTMLElement).hidden = input.showingDetail;
  mustQuery(root, "#back-to-runs", HTMLElement).hidden = !input.showingDetail;
  renderShellNavigation({
    root,
    settingsOpen: input.settingsOpen,
    archived: list?.archivedView === true,
    showingDetail: input.showingDetail,
    workspaceLabel: input.workspaceLabel,
  });
  renderShellHeader(root, state.connectionStatus);
  renderShellBanners(root, state.error, input.successBanner);
};
