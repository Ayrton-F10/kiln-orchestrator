import { defineOrchestrateForm } from "./orchestrate-form.js";
import type { OrchestrateForm } from "./orchestrate-form.js";
import { defineOrchestrationOverview } from "./orchestration-overview.js";
import type { OrchestrationOverview } from "./orchestration-overview.js";
import { defineProjectSettings, ProjectSettings } from "./project-settings.js";
import { defineRunDetail } from "./run-detail.js";
import type { RunDetail } from "./run-detail.js";
import { defineRunList, RunList } from "./run-list.js";
import { defineWorkspaceTabs, WorkspaceTabs } from "./workspace-tabs.js";
import type { Workspace } from "./workspace-tabs.js";
import { mustQuery } from "../dom.js";
import type { AppState, OrchestrationHistoryEdit } from "../types.js";
import {
  APP_SHELL_TEMPLATE,
  focusListReturn,
  hasRetryTarget,
  historyViewDetail,
  listOpener,
  orchestrationSelectDetail,
  renderShellBanners,
  runSelectDetail,
  workspaceChangeDetail,
} from "./app-shell-view.js";
/** Register every custom element the shell composes. */
const defineShellElements = (): void => {
  defineRunList();
  defineRunDetail();
  defineOrchestrationOverview();
  defineOrchestrateForm();
  defineWorkspaceTabs();
  defineProjectSettings();
};
/**
 * The shell's DOM wiring: element registration, navigation, modal and
 * custom events. Data, selection and rendering live in AppShell.
 */
export abstract class ShellElement extends HTMLElement {
  protected readonly root: ShadowRoot;
  protected readonly settings: ProjectSettings;
  protected readonly tabs: WorkspaceTabs;
  protected readonly history: HTMLElement;
  protected readonly state: AppState = {
    runs: [],
    plans: [],
    orchestrationHistory: [],
    selectedRunId: null,
    theme: "dark",
    connectionStatus: "connecting",
    loading: true,
    error: null,
  };
  protected successBanner = "";
  private successTimer: ReturnType<typeof setTimeout> | undefined;
  protected activeWorkspace = "";
  protected selectedOrchestrationId: string | null = null;
  protected unsubscribe: (() => void) | null = null;
  protected listScroll = 0;
  protected settingsScroll = 0;
  protected showingDetail = false;
  protected opener: HTMLElement | null = null;
  constructor() {
    super();
    defineShellElements();
    this.root = this.attachShadow({ mode: "open" });
    this.root.innerHTML = APP_SHELL_TEMPLATE;
    this.settings = mustQuery(this.root, "project-settings", ProjectSettings);
    this.tabs = mustQuery(this.root, "workspace-tabs", WorkspaceTabs);
    this.history = mustQuery(this.root, ".history", HTMLElement);
    this.wireNavigation();
    this.wireWorkspaceEvents();
    this.wireModal();
  }
  connectedCallback(): void {
    this.initTheme();
    this.render();
    void this.tabs.loadWorkspaces().then(() => {
      if (this.isConnected && this.unsubscribe === null) {
        this.switchWorkspace(this.tabs.activeWorkspace);
      }
      return undefined;
    });
  }
  disconnectedCallback(): void {
    this.closeProjectSettings();
    clearTimeout(this.successTimer);
    this.unsubscribe?.();
    this.unsubscribe = null;
  }
  protected abstract abortRun(runId: string): void;
  protected abstract closeProjectSettings(): void;
  protected abstract initTheme(): void;
  protected abstract loadState(): void;
  protected abstract openProjectSettings(workspace: Workspace): void;
  protected abstract render(): void;
  protected abstract revealPane(selector: string): void;
  protected abstract saveOrchestrationHistory(
    id: string,
    edit: OrchestrationHistoryEdit,
  ): Promise<void>;
  protected abstract switchWorkspace(cwd: string): void;
  protected abstract toggleTheme(): void;
  protected abstract wirePanels(): void;
  protected get scroller(): HTMLElement {
    return mustQuery(this.root, ".shell", HTMLElement);
  }
  protected archivedView(): boolean {
    return mustQuery(this.root, "run-list", RunList).archivedView;
  }
  protected retryReviewReport(): void {
    this.root.querySelector<RunDetail>("run-detail")?.retryReviewReport();
  }
  protected setRerun(handler: (runId: string) => Promise<void>): void {
    const detail = this.root.querySelector<RunDetail>("run-detail");
    if (detail !== null) {
      detail.rerun = handler;
    }
  }
  protected setSaveHistory(
    handler: (id: string, edit: OrchestrationHistoryEdit) => Promise<void>,
  ): void {
    const overview = this.root.querySelector<OrchestrationOverview>(
      "orchestration-overview",
    );
    if (overview !== null) {
      overview.saveHistory = handler;
    }
  }
  private wireNavigation(): void {
    const list = mustQuery(this.root, "run-list", RunList);
    const search = mustQuery(this.root, ".search input", HTMLInputElement);
    search.addEventListener("input", () => {
      list.setSearch(search.value);
    });
    const settingsNav = mustQuery(
      this.root,
      "#settings-nav",
      HTMLButtonElement,
    );
    settingsNav.addEventListener("click", () => {
      const { workspace } = this.tabs;
      if (workspace !== undefined) {
        this.openProjectSettings(workspace);
      }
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
    const onNav = (selector: string, archived: boolean): void => {
      mustQuery(this.root, selector, HTMLButtonElement).addEventListener(
        "click",
        () => {
          navigate(archived);
        },
      );
    };
    onNav("#runs-nav", false);
    onNav("#archived-nav", true);
    mustQuery(this.root, "#back-to-runs", HTMLButtonElement).addEventListener(
      "click",
      () => {
        this.backToRuns();
      },
    );
  }
  private wireWorkspaceEvents(): void {
    this.root.addEventListener("workspace-change", (event) => {
      this.onWorkspaceChange(event);
    });
    this.root.addEventListener("select-run", (event) => {
      this.onSelectRun(event);
    });
    this.root.addEventListener("select-orchestration", (event) => {
      this.onSelectOrchestration(event);
    });
    this.root.addEventListener("history-view-change", (event) => {
      this.onHistoryViewChange(event);
    });
    this.root.addEventListener("abort-run", (event) => {
      this.onAbortRun(event);
    });
    this.root.addEventListener("theme-toggle", () => {
      this.toggleTheme();
    });
  }
  private wireModal(): void {
    const modal = this.root.querySelector<HTMLDialogElement>("#modal");
    this.root.addEventListener("orchestrate-submitted", () => {
      this.showSuccess("Orchestration started.", modal);
    });
    this.root.querySelector("#new-run-btn")?.addEventListener("click", () => {
      this.openOrchestrateForm(modal);
    });
    this.root.addEventListener("orchestrate-close", () => {
      modal?.close();
    });
    this.root.querySelector("#modal-close")?.addEventListener("click", () => {
      modal?.close();
    });
    this.root.querySelector(".banners")?.addEventListener("click", (event) => {
      if (hasRetryTarget(event)) {
        this.loadState();
      }
    });
  }
  private openOrchestrateForm(modal: HTMLDialogElement | null): void {
    this.root
      .querySelector<OrchestrateForm>("orchestrate-form")
      ?.prepare(this.activeWorkspace, this.tabs.workspace?.label ?? "");
    modal?.showModal();
  }
  private showSuccess(message: string, modal: HTMLDialogElement | null): void {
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
  private onWorkspaceChange(event: Event): void {
    const detail = workspaceChangeDetail(event);
    if (detail === undefined) {
      return;
    }
    const { cwd } = detail;
    if (cwd !== this.activeWorkspace) {
      this.switchWorkspace(cwd);
    }
  }
  private onSelectRun(event: Event): void {
    this.captureListPosition(event);
    const detail = runSelectDetail(event);
    if (detail === undefined) {
      return;
    }
    this.selectedOrchestrationId = null;
    this.state.selectedRunId = detail.runId;
    this.render();
    this.revealPane("run-detail");
  }
  private onSelectOrchestration(event: Event): void {
    this.captureListPosition(event);
    const detail = orchestrationSelectDetail(event);
    if (detail === undefined) {
      return;
    }
    this.selectedOrchestrationId = detail.orchestrationId;
    this.state.selectedRunId = null;
    this.render();
    this.revealPane("orchestration-overview");
  }
  private onHistoryViewChange(event: Event): void {
    const detail = historyViewDetail(event);
    if (detail === undefined) {
      return;
    }
    this.selectedOrchestrationId = detail.orchestrationId;
    this.state.selectedRunId = detail.runId;
    this.render();
  }
  private onAbortRun(event: Event): void {
    const detail = runSelectDetail(event);
    if (detail !== undefined) {
      this.abortRun(detail.runId);
    }
  }
  private captureListPosition(event: Event): void {
    if (this.showingDetail) {
      return;
    }
    this.listScroll = this.scroller.scrollTop;
    this.opener = listOpener(event);
    this.showingDetail = true;
  }
  private backToRuns(): void {
    this.showingDetail = false;
    this.render();
    this.scroller.scrollTop = this.listScroll;
    focusListReturn(this.root, this.opener);
  }
  protected renderBanners(): void {
    renderShellBanners(this.root, this.state.error, this.successBanner);
  }
}
