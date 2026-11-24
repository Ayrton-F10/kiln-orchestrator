import { icon } from "../dashboard-icons.js";
import styles from "./app-shell.css?inline";
import { createDataSource, type DataSource } from "../data-source.js";
import type {
  AppState,
  DashboardState,
  OrchestrationHistoryEdit,
} from "../types.js";
import { orchestrationTitle } from "../orchestration-presentation.js";
import {
  defineOrchestrateForm,
  type OrchestrateForm,
} from "./orchestrate-form.js";
import {
  defineOrchestrationOverview,
  type OrchestrationOverview,
} from "./orchestration-overview.js";
import {
  defineProjectSettings,
  type ProjectSettings,
} from "./project-settings.js";
import { defineRunDetail, type RunDetail } from "./run-detail.js";
import { defineRunList, type RunList } from "./run-list.js";
import { defineThemeToggle } from "./theme-toggle.js";
import {
  defineWorkspaceTabs,
  type Workspace,
  type WorkspaceTabs,
} from "./workspace-tabs.js";

const escapeHtml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

export class AppShell extends HTMLElement {
  private readonly root: ShadowRoot;
  private readonly settings: ProjectSettings;
  private readonly tabs: WorkspaceTabs;
  private readonly history: HTMLElement;
  private source: DataSource;
  private readonly state: AppState = {
    runs: [],
    plans: [],
    orchestrationHistory: [],
    selectedRunId: null,
    theme: "dark",
    connectionStatus: "connecting",
    loading: true,
    error: null,
  };
  private successBanner = "";
  private successTimer: ReturnType<typeof setTimeout> | undefined;
  private activeWorkspace = "";
  private selectedOrchestrationId: string | null = null;
  private unsubscribe: (() => void) | null = null;
  private listScroll = 0;
  private settingsScroll = 0;
  private showingDetail = false;
  private opener: HTMLElement | null = null;

  constructor() {
    super();
    defineRunList();
    defineRunDetail();
    defineOrchestrationOverview();
    defineThemeToggle();
    defineOrchestrateForm();
    defineWorkspaceTabs();
    defineProjectSettings();
    this.source = createDataSource();
    this.root = this.attachShadow({ mode: "open" });
    this.root.innerHTML = `<style>${styles}</style>
      <aside class="sidebar">
        <workspace-tabs></workspace-tabs>
        <nav aria-label="Workspace">
          <div class="runs-nav">
            <button type="button" id="runs-nav">${icon("history")} Runs</button>
            <button class="new-run-btn" id="new-run-btn" type="button"
              aria-label="New run" title="New run" aria-haspopup="dialog">${icon("plus")}</button>
          </div>
          <button type="button" id="archived-nav">${icon("archived")} Archived</button>
          <button type="button" id="settings-nav">${icon("settings")} Project settings</button>
        </nav>
        <div class="sidebar-foot">
          <span id="connection" class="connection" role="status">Connecting…</span>
          <theme-toggle></theme-toggle>
        </div>
      </aside>
      <section class="main-panel" aria-label="Workspace content">
        <header class="topbar">
          <div class="path" aria-label="Current view">
            <span id="workspace-name">Kiln</span><span aria-hidden="true">›</span><span id="view-name" aria-current="page">Runs</span>
          </div>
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
        <div class="modal-header">
          <h2 id="modal-title">New orchestration</h2>
          <button class="modal-close" id="modal-close" type="button" aria-label="Close">&times;</button>
        </div>
        <orchestrate-form></orchestrate-form>
      </dialog>`;

    this.settings =
      this.root.querySelector<ProjectSettings>("project-settings")!;
    this.tabs = this.root.querySelector<WorkspaceTabs>("workspace-tabs")!;
    this.history = this.root.querySelector<HTMLElement>(".history")!;
    const list = this.root.querySelector<RunList>("run-list")!;
    const search = this.root.querySelector<HTMLInputElement>(".search input")!;
    search.addEventListener("input", () => list.setSearch(search.value));
    this.root.querySelector("#settings-nav")!.addEventListener("click", () => {
      const workspace = this.tabs.workspace;
      if (workspace !== undefined) this.openProjectSettings(workspace);
    });
    this.settings.addEventListener("back-to-runs", () => {
      this.closeProjectSettings();
      this.scroller.scrollTop = this.settingsScroll;
      this.root
        .querySelector<HTMLElement>("#settings-nav")
        ?.focus({ preventScroll: true });
    });
    const navigate = (archived: boolean): void => {
      this.showingDetail = false;
      this.closeProjectSettings();
      list.setArchived(archived);
      this.scroller.scrollTop = 0;
      this.render();
    };
    this.root
      .querySelector("#runs-nav")!
      .addEventListener("click", () => navigate(false));
    this.root
      .querySelector("#archived-nav")!
      .addEventListener("click", () => navigate(true));
    this.root.querySelector("#back-to-runs")!.addEventListener("click", () => {
      this.showingDetail = false;
      this.render();
      this.scroller.scrollTop = this.listScroll;
      const row =
        this.opener?.isConnected === true
          ? this.opener.shadowRoot?.querySelector<HTMLElement>(
              ".overview, .card",
            )
          : undefined;
      (row ?? this.root.querySelector<HTMLElement>("#runs-nav"))?.focus({
        preventScroll: true,
      });
    });

    const overview = this.root.querySelector<OrchestrationOverview>(
      "orchestration-overview",
    );
    if (overview !== null) {
      overview.saveHistory = (id, edit) =>
        this.saveOrchestrationHistory(id, edit);
    }

    const detail = this.root.querySelector<RunDetail>("run-detail");
    if (detail !== null) {
      detail.rerun = (runId) => this.source.rerun(runId);
    }

    this.root.addEventListener("workspace-change", (event) => {
      const { cwd } = (event as CustomEvent<{ cwd: string }>).detail;
      if (cwd !== this.activeWorkspace) this.switchWorkspace(cwd);
    });
    this.root.addEventListener("select-run", (event) => {
      this.captureListPosition(event);
      const { runId } = (event as CustomEvent<{ runId: string }>).detail;
      this.selectedOrchestrationId = null;
      this.state.selectedRunId = runId;
      this.render();
      this.revealPane("run-detail");
    });
    this.root.addEventListener("select-orchestration", (event) => {
      this.captureListPosition(event);
      const { orchestrationId } = (
        event as CustomEvent<{ orchestrationId: string }>
      ).detail;
      this.selectedOrchestrationId = orchestrationId;
      this.state.selectedRunId = null;
      this.render();
      this.revealPane("orchestration-overview");
    });
    this.root.addEventListener("history-view-change", (event) => {
      const { orchestrationId, runId } = (
        event as CustomEvent<{
          orchestrationId: string | null;
          runId: string | null;
        }>
      ).detail;
      this.selectedOrchestrationId = orchestrationId;
      this.state.selectedRunId = runId;
      this.render();
    });
    this.root.addEventListener("abort-run", (event) => {
      const { runId } = (event as CustomEvent<{ runId: string }>).detail;
      void this.source.abort(runId);
    });
    this.root.addEventListener("theme-toggle", () => {
      this.state.theme = this.state.theme === "dark" ? "light" : "dark";
      document.documentElement.setAttribute("data-theme", this.state.theme);
      this.setAttribute("theme", this.state.theme);
      try {
        localStorage.setItem("sandcastle-theme", this.state.theme);
      } catch {
        // Persistence is best-effort.
      }
    });
    const modal = this.root.querySelector<HTMLDialogElement>("#modal");
    this.root.addEventListener("orchestrate-submitted", () => {
      if (modal?.open) return;
      this.successBanner = "Orchestration started.";
      clearTimeout(this.successTimer);
      this.successTimer = setTimeout(() => {
        this.successBanner = "";
        this.renderBanners();
      }, 5000);
      this.renderBanners();
    });
    this.root.querySelector("#new-run-btn")?.addEventListener("click", () => {
      this.root
        .querySelector<OrchestrateForm>("orchestrate-form")
        ?.prepare(this.activeWorkspace, this.tabs.workspace?.label ?? "");
      modal?.showModal();
    });
    this.root.addEventListener("orchestrate-close", () => modal?.close());
    this.root
      .querySelector("#modal-close")
      ?.addEventListener("click", () => modal?.close());
    this.root.querySelector(".banners")?.addEventListener("click", (event) => {
      if ((event.target as HTMLElement).hasAttribute("data-retry")) {
        this.loadState();
      }
    });
  }

  connectedCallback(): void {
    this.initTheme();
    this.render();
    void this.tabs.loadWorkspaces().then(() => {
      if (this.isConnected && this.unsubscribe === null) {
        this.switchWorkspace(this.tabs.activeWorkspace);
      }
    });
  }

  disconnectedCallback(): void {
    this.closeProjectSettings();
    clearTimeout(this.successTimer);
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  private get scroller(): HTMLElement {
    return this.root.querySelector<HTMLElement>(".shell")!;
  }

  private captureListPosition(event: Event): void {
    if (this.showingDetail) return;
    this.listScroll = this.scroller.scrollTop;
    const card = event.composedPath()[0];
    this.opener = card instanceof HTMLElement ? card : null;
    this.showingDetail = true;
  }

  private openProjectSettings(workspace: Workspace): void {
    if (!this.settings.hidden || workspace.cwd !== this.activeWorkspace) return;
    this.settingsScroll = this.scroller.scrollTop;
    this.history.hidden = true;
    this.settings.open(workspace, this.source);
    this.scroller.scrollTop = 0;
    this.renderNavigation();
  }

  private closeProjectSettings(): void {
    this.settings.close();
    this.history.hidden = false;
    this.renderNavigation();
  }

  private revealPane(selector: string): void {
    this.scroller.scrollTop = 0;
    this.root
      .querySelector<HTMLElement>(selector)
      ?.focus({ preventScroll: true });
  }

  private switchWorkspace(cwd: string): void {
    this.closeProjectSettings();
    this.unsubscribe?.();
    this.activeWorkspace = cwd;
    this.showingDetail = false;
    this.scroller.scrollTop = 0;
    this.state.runs = [];
    this.state.plans = [];
    this.state.orchestrationHistory = [];
    this.state.selectedRunId = null;
    this.selectedOrchestrationId = null;
    this.state.loading = true;
    this.state.error = null;
    this.successBanner = "";
    const source = createDataSource(cwd);
    this.source = source;
    this.render();
    this.unsubscribe = source.subscribe({
      onState: (state) => {
        if (this.isConnected && this.source === source) this.onState(state);
      },
      onStatus: (status) => {
        if (!this.isConnected || this.source !== source) return;
        this.state.connectionStatus = status;
        if (status === "live") {
          this.root.querySelector<RunDetail>("run-detail")?.retryReviewReport();
        }
        this.renderHeader();
        this.renderBanners();
      },
    });
    this.loadState();
  }

  private async saveOrchestrationHistory(
    id: string,
    edit: OrchestrationHistoryEdit,
  ): Promise<void> {
    const source = this.source;
    const entry = await source.editHistory(id, edit);
    if (this.source !== source || !this.isConnected) return;
    this.state.orchestrationHistory = [
      ...this.state.orchestrationHistory.filter(
        (item) => item.orchestrationId !== id,
      ),
      entry,
    ];
    if (edit.action === "set-archived") this.showingDetail = false;
    this.render();
  }

  private loadState(): void {
    const source = this.source;
    void source
      .getState()
      .then((state) => {
        if (this.isConnected && this.source === source) this.onState(state);
      })
      .catch((error: unknown) => {
        if (!this.isConnected || this.source !== source) return;
        this.state.loading = false;
        this.state.error = String(error);
        this.render();
      });
  }

  private initTheme(): void {
    let stored: string | null = null;
    try {
      stored = localStorage.getItem("sandcastle-theme");
    } catch {
      // Persistence is best-effort.
    }
    const preferred =
      stored ??
      (window.matchMedia?.("(prefers-color-scheme: light)").matches
        ? "light"
        : "dark");
    this.state.theme = preferred === "light" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", this.state.theme);
    this.setAttribute("theme", this.state.theme);
  }

  private onState(state: DashboardState): void {
    this.state.runs = state.runs;
    this.state.plans = state.plans ?? [];
    this.state.orchestrationHistory = state.orchestrationHistory ?? [];
    this.state.loading = false;
    this.state.error = null;
    const overviewExists =
      this.selectedOrchestrationId !== null &&
      (this.state.plans.some(
        (plan) => plan.orchestrationId === this.selectedOrchestrationId,
      ) ||
        state.runs.some(
          (run) => run.meta?.orchestrationId === this.selectedOrchestrationId,
        ));
    if (
      !overviewExists &&
      !state.runs.some((run) => run.runId === this.state.selectedRunId)
    ) {
      const archived = new Set(
        this.state.orchestrationHistory
          .filter((entry) => entry.archived)
          .map((entry) => entry.orchestrationId),
      );
      const archiveView =
        this.root.querySelector<RunList>("run-list")?.archivedView === true;
      const latest = state.runs.reduce<AppState["runs"][number] | null>(
        (current, run) =>
          archived.has(run.meta?.orchestrationId ?? "") === archiveView &&
          (current === null || run.startedAt > current.startedAt)
            ? run
            : current,
        null,
      );
      this.selectedOrchestrationId =
        latest?.meta?.orchestrationId ??
        (latest === null
          ? (this.state.plans
              .filter(
                (plan) => archived.has(plan.orchestrationId) === archiveView,
              )
              .at(-1)?.orchestrationId ?? null)
          : null);
      this.state.selectedRunId =
        this.selectedOrchestrationId === null ? (latest?.runId ?? null) : null;
    }
    this.render();
  }

  private renderHeader(): void {
    const connection = this.root.querySelector<HTMLElement>("#connection");
    if (connection === null) return;
    const labels: Record<AppState["connectionStatus"], string> = {
      connecting: "Connecting…",
      live: "Live",
      reconnecting: "Reconnecting…",
      error: "Offline",
    };
    connection.textContent = labels[this.state.connectionStatus];
    connection.dataset.status = this.state.connectionStatus;
  }

  private renderNavigation(): void {
    const archived =
      this.root.querySelector<RunList>("run-list")?.archivedView === true;
    const inSettings = !this.settings.hidden;
    const current = inSettings
      ? "settings-nav"
      : archived
        ? "archived-nav"
        : "runs-nav";
    this.root.querySelector("#workspace-name")!.textContent =
      this.tabs.workspace?.label ?? "Kiln";
    this.root.querySelector("#view-name")!.textContent = inSettings
      ? "Project settings"
      : archived
        ? "Archived"
        : "Runs";
    this.root.querySelector<HTMLElement>(".search")!.hidden =
      inSettings || this.showingDetail;
    this.root.querySelector<HTMLElement>("#back-to-runs")!.textContent =
      archived ? "← Back to archived" : "← Back to runs";
    for (const button of this.root.querySelectorAll("nav button[id$='-nav']")) {
      if (button.id === current) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    }
  }

  private renderBanners(): void {
    const banners = this.root.querySelector<HTMLElement>(".banners");
    if (banners === null) return;
    const parts: string[] = [];
    if (this.state.error !== null) {
      parts.push(
        `<div class="banner error">Failed to load runs. ${escapeHtml(this.state.error)} <button type="button" data-retry>Retry</button></div>`,
      );
    }
    if (this.successBanner !== "") {
      parts.push(
        `<div class="banner success">${escapeHtml(this.successBanner)}</div>`,
      );
    }
    banners.innerHTML = parts.join("");
  }

  private render(): void {
    const list = this.root.querySelector<RunList>("run-list");
    list?.update(
      this.state.runs,
      this.state.plans,
      this.state.selectedRunId,
      this.state.loading,
      this.selectedOrchestrationId,
      this.state.orchestrationHistory,
    );
    const group =
      this.selectedOrchestrationId === null
        ? undefined
        : list?.getOrchestration(this.selectedOrchestrationId);
    const overview = this.root.querySelector<OrchestrationOverview>(
      "orchestration-overview",
    );
    if (overview !== null) {
      overview.hidden = !this.showingDetail || group === undefined;
      overview.group = group;
    }
    const detail = this.root.querySelector<
      HTMLElement & {
        run: AppState["runs"][number] | null;
        cwd: string;
        orchestrationTitle: string | undefined;
      }
    >("run-detail");
    const selected = this.state.runs.find(
      (run) => run.runId === this.state.selectedRunId,
    );
    if (detail !== null) {
      detail.hidden = !this.showingDetail || group !== undefined;
      detail.cwd = this.activeWorkspace;
      const parent =
        selected?.meta === undefined
          ? undefined
          : list?.getOrchestration(selected.meta.orchestrationId);
      detail.orchestrationTitle =
        parent === undefined
          ? undefined
          : orchestrationTitle(parent.name, parent.tasks);
      detail.run = selected ?? null;
    }
    this.root.querySelector<HTMLElement>(".run-library")!.hidden =
      this.showingDetail;
    this.root.querySelector<HTMLElement>("#back-to-runs")!.hidden =
      !this.showingDetail;
    this.renderNavigation();
    this.renderHeader();
    this.renderBanners();
  }
}

export const defineAppShell = (): void => {
  if (!customElements.get("app-shell")) {
    customElements.define("app-shell", AppShell);
  }
};
