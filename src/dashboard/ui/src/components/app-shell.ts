import { ShellElement } from "./app-shell-base.js";
import { renderShellBanners } from "./app-shell-banners.js";
import { defaultSelection } from "./app-shell-selection.js";
import {
  focusListReturn,
  issuesLoadedDetail,
  loadDashboardState,
  renderShell,
  renderShellHeader,
  renderShellNavigation,
} from "./app-shell-view.js";
import { createDataSource } from "../data-source.js";
import type { DataSource } from "../data-source.js";
import type { IssueList } from "./issue-list.js";
import type { OrchestrateForm } from "./orchestrate-form.js";
import type {
  AppState,
  DashboardState,
  ListedIssue,
  OrchestrationHistoryEdit,
} from "../types.js";
import {
  applyTheme,
  defineThemeToggle,
  readTheme,
  storeTheme,
} from "./theme-toggle.js";
import type { Workspace } from "./workspace-tabs.js";

export class AppShell extends ShellElement {
  private source: DataSource = createDataSource();
  private readonly aborting = new Set<string>();
  private actionError: string | null = null;
  constructor() {
    super();
    defineThemeToggle();
    this.wirePanels();
  }
  protected initTheme(): void {
    this.state.theme = readTheme();
    applyTheme(this, this.state.theme);
  }
  protected toggleTheme(): void {
    this.state.theme = this.state.theme === "dark" ? "light" : "dark";
    applyTheme(this, this.state.theme);
    storeTheme(this.state.theme);
  }
  protected wirePanels(): void {
    this.setRerun((runId) => this.source.rerun(runId));
    this.setSaveHistory((id, edit) => this.saveOrchestrationHistory(id, edit));
  }
  protected async saveOrchestrationHistory(
    id: string,
    edit: OrchestrationHistoryEdit,
  ): Promise<void> {
    const { source } = this;
    const entry = await source.editHistory(id, edit);
    if (this.source !== source || !this.isConnected) {
      return;
    }
    this.state.orchestrationHistory = [
      ...this.state.orchestrationHistory.filter(
        (item) => item.orchestrationId !== id,
      ),
      entry,
    ];
    if (edit.action === "set-archived") {
      this.showingDetail = false;
    }
    this.render();
  }
  protected loadState(): void {
    const { source } = this;
    loadDashboardState({
      source,
      isCurrent: () => this.isConnected && this.source === source,
      onState: (state) => {
        this.onState(state);
      },
      onError: (error) => {
        this.state.loading = false;
        this.state.error = String(error);
        this.state.stateError = null;
        this.render();
      },
    });
  }
  protected switchWorkspace(cwd: string): void {
    this.closeProjectSettings();
    this.unsubscribe?.();
    this.resetIssues();
    this.activeWorkspace = cwd;
    this.showingDetail = false;
    this.scroller.scrollTop = 0;
    this.state.runs = [];
    this.state.plans = [];
    this.state.orchestrationHistory = [];
    this.state.selectedRunId = null;
    this.state.loading = true;
    this.state.error = null;
    this.selectedOrchestrationId = null;
    this.successBanner = "";
    this.aborting.clear();
    this.actionError = null;
    const source = createDataSource(cwd);
    this.source = source;
    this.render();
    this.unsubscribe = source.subscribe({
      onState: (state) => {
        if (this.isConnected && this.source === source) {
          this.onState(state);
        }
      },
      onStatus: (status) => {
        this.onStatus(status, source);
      },
    });
    this.loadState();
    this.reloadIssues();
  }
  private reloadIssues(): void {
    if (this.issuesView) {
      this.openIssues();
    }
  }
  private resetIssues(): void {
    this.root.querySelector<IssueList>("issue-list")?.reset();
    const badge = this.root.querySelector<HTMLElement>("#issues-count");
    if (badge !== null) {
      badge.hidden = true;
      badge.textContent = "";
    }
  }
  protected openIssues(): void {
    this.root
      .querySelector<IssueList>("issue-list")
      ?.open(this.source, this.state.plans, this.state.runs);
  }
  protected backToRuns(): void {
    this.showingDetail = false;
    this.render();
    this.scroller.scrollTop = this.listScroll;
    focusListReturn(this.root, this.opener);
  }
  protected openIssuesView(): void {
    this.showingDetail = false;
    this.issuesView = true;
    this.closeProjectSettings();
    this.scroller.scrollTop = 0;
    this.openIssues();
    this.render();
  }
  protected openOrchestrateForm(
    modal: HTMLDialogElement | null,
    issue?: ListedIssue,
  ): void {
    this.root
      .querySelector<OrchestrateForm>("orchestrate-form")
      ?.prepare(this.activeWorkspace, this.tabs.workspace?.label ?? "", issue);
    modal?.showModal();
  }
  protected showSuccess(
    message: string,
    modal: HTMLDialogElement | null,
  ): void {
    if (modal?.open === true) {
      return;
    }
    this.successBanner = message;
    clearTimeout(this.successTimer);
    this.successTimer = setTimeout(() => {
      this.successBanner = "";
      this.renderBanners();
    }, 5000);
    this.renderBanners();
  }
  protected onIssuesLoaded(event: Event): void {
    const count = issuesLoadedDetail(event);
    if (count === undefined) {
      return;
    }
    const badge = this.root.querySelector<HTMLElement>("#issues-count");
    if (badge !== null) {
      badge.textContent = String(count);
      badge.hidden = false;
    }
  }
  private onStatus(
    status: AppState["connectionStatus"],
    source: DataSource,
  ): void {
    if (!this.isConnected || this.source !== source) {
      return;
    }
    this.state.connectionStatus = status;
    if (status === "live") {
      this.retryReviewReport();
    }
    renderShellHeader(this.root, this.state.connectionStatus);
    this.renderBanners();
  }
  private onState(state: DashboardState): void {
    this.state.runs = state.runs;
    this.state.plans = state.plans ?? [];
    this.state.orchestrationHistory = state.orchestrationHistory ?? [];
    this.state.loading = false;
    this.state.error = null;
    this.state.stateError = state.stateError ?? null;
    const selection = defaultSelection(
      this.state,
      this.selectedOrchestrationId,
      this.archivedView(),
    );
    if (selection !== undefined) {
      this.selectedOrchestrationId = selection.orchestrationId;
      this.state.selectedRunId = selection.runId;
    }
    this.render();
  }
  protected openProjectSettings(workspace: Workspace): void {
    if (
      this.settings.hidden === false ||
      workspace.cwd !== this.activeWorkspace
    ) {
      return;
    }
    this.settingsScroll = this.scroller.scrollTop;
    this.history.hidden = true;
    this.settings.open(workspace, this.source);
    this.scroller.scrollTop = 0;
    this.renderNavigation();
  }
  protected closeProjectSettings(): void {
    this.settings.close();
    this.history.hidden = false;
    this.renderNavigation();
  }
  protected revealPane(selector: string): void {
    this.scroller.scrollTop = 0;
    this.root
      .querySelector<HTMLElement>(selector)
      ?.focus({ preventScroll: true });
  }
  protected async abortRun(runId: string): Promise<void> {
    const { source } = this;
    if (this.aborting.has(runId)) {
      return;
    }
    this.aborting.add(runId);
    this.actionError = null;
    this.render();
    try {
      await source.abort(runId);
    } catch (error) {
      if (this.source === source && this.isConnected) {
        this.actionError =
          error instanceof Error ? error.message : String(error);
      }
    } finally {
      if (this.source === source) {
        this.aborting.delete(runId);
      }
      if (this.source === source && this.isConnected) {
        this.render();
      }
    }
  }
  protected render(): void {
    renderShell({
      root: this.root,
      state: this.state,
      source: this.source,
      selectedOrchestrationId: this.selectedOrchestrationId,
      showingDetail: this.showingDetail,
      issuesView: this.issuesView,
      activeWorkspace: this.activeWorkspace,
      successBanner: this.successBanner,
      settingsOpen: this.settings.hidden === false,
      workspaceLabel: this.tabs.workspace?.label,
      abortingRunIds: this.aborting,
    });
    renderShellBanners(this.root, {
      error: this.state.error,
      actionError: this.actionError,
      success: this.successBanner,
      stateError: this.state.stateError,
    });
  }
  protected renderBanners(): void {
    renderShellBanners(this.root, {
      error: this.state.error,
      actionError: this.actionError,
      success: this.successBanner,
      stateError: this.state.stateError,
    });
  }
  protected renderNavigation(): void {
    renderShellNavigation({
      root: this.root,
      settingsOpen: this.settings.hidden === false,
      archived: this.archivedView(),
      issues: this.issuesView,
      showingDetail: this.showingDetail,
      workspaceLabel: this.tabs.workspace?.label,
    });
  }
}
export const defineAppShell = (): void => {
  if (!customElements.get("app-shell")) {
    customElements.define("app-shell", AppShell);
  }
};
