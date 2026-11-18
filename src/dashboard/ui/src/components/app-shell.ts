import { createDataSource, type DataSource } from "../data-source.js";
import type { AppState, DashboardState } from "../types.js";
import { defineOrchestrateForm } from "./orchestrate-form.js";
import { defineRunDetail } from "./run-detail.js";
import { defineRunList } from "./run-list.js";
import { defineThemeToggle } from "./theme-toggle.js";
import { defineWorkspaceTabs } from "./workspace-tabs.js";

const styles = `
  * { box-sizing: border-box; }
  :host { display: block; }
  .shell { padding: 16px 18px; }
  .toolbar { display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px; }
  .new-run-btn {
    background: var(--accent); color: var(--accent-fg); border: none;
    border-radius: var(--radius); padding: 8px 16px; cursor: pointer; font: inherit; font-weight: 600; font-size: 13px;
  }
  .banners { margin-bottom: 12px; }
  .banner { padding: 10px 12px; border-radius: var(--radius); margin-bottom: 8px; font-size: 13px; }
  .banner.error { background: rgba(255,107,107,.12); border: 1px solid var(--danger); color: var(--danger); }
  .banner.warn { background: rgba(240,180,41,.12); border: 1px solid var(--warn); color: var(--warn); }
  .banner.success { background: rgba(62,207,178,.12); border: 1px solid var(--accent); color: var(--accent); }
  .columns { display: grid; grid-template-columns: 280px minmax(0, 1fr); gap: 18px; }
  aside, .detail { overflow: auto; max-height: calc(100vh - 180px); min-width: 0; }
  .detail { display: grid; grid-template-rows: minmax(0, 1fr) auto; gap: 18px; }
  .skeleton { background: linear-gradient(90deg, var(--bg-elev), var(--border), var(--bg-elev)); background-size: 200% 100%; animation: shimmer 1.4s infinite; border-radius: 6px; height: 14px; margin: 8px 0; }
  @keyframes shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
  .header-row { display: flex; justify-content: flex-end; padding-bottom: 10px; }
  /* modal */
  .modal-backdrop {
    position: fixed; inset: 0; background: rgba(0,0,0,.55); display: flex;
    align-items: center; justify-content: center; z-index: 2000; padding: 24px;
  }
  .modal-backdrop.hidden { display: none; }
  .modal {
    background: var(--bg); border: 1px solid var(--border); border-radius: var(--radius);
    padding: 20px; max-width: 800px; width: 100%; max-height: 90vh; overflow: auto;
  }
  .modal-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; }
  .modal-header h2 { margin: 0; font-size: 16px; }
  .modal-close { background: transparent; color: var(--fg-muted); border: none; font-size: 20px; cursor: pointer; padding: 0 4px; }
  @media (max-width: 900px) {
    .columns { grid-template-columns: 1fr; }
    aside, .detail { max-height: none; }
  }
`;

const escapeHtml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

export class AppShell extends HTMLElement {
  private readonly root: ShadowRoot;
  private source: DataSource;
  private readonly state: AppState = {
    runs: [],
    plans: [],
    selectedRunId: null,
    theme: "dark",
    connectionStatus: "connecting",
    loading: true,
    error: null,
  };
  private successBanner = "";
  private activeWorkspace = "";
  private unsubscribe: (() => void) | null = null;

  constructor() {
    super();
    defineRunList();
    defineRunDetail();
    defineThemeToggle();
    defineOrchestrateForm();
    defineWorkspaceTabs();
    this.source = createDataSource();
    this.root = this.attachShadow({ mode: "open" });
    this.root.innerHTML = `<style>${styles}</style>
      <div class="header-row"><theme-toggle></theme-toggle></div>
      <workspace-tabs></workspace-tabs>
      <div class="toolbar">
        <h2 style="margin:0;font-size:14px;text-transform:uppercase;letter-spacing:.1em;color:var(--fg-muted)">Runs</h2>
        <button class="new-run-btn" id="new-run-btn">+ New orchestration</button>
      </div>
      <div class="banners" aria-live="polite"></div>
      <div class="columns">
        <aside><run-list></run-list></aside>
        <div class="detail">
          <run-detail></run-detail>
        </div>
      </div>
      <div class="modal-backdrop hidden" id="modal">
        <div class="modal">
          <div class="modal-header">
            <h2>New orchestration</h2>
            <button class="modal-close" id="modal-close">&times;</button>
          </div>
          <orchestrate-form></orchestrate-form>
        </div>
      </div>`;
  }

  connectedCallback(): void {
    this.initTheme();
    const tabs = this.root.querySelector<HTMLElement>("workspace-tabs") as
      | (HTMLElement & {
          loadWorkspaces(): Promise<void>;
          activeWorkspace: string;
        })
      | null;
    if (tabs !== null) {
      tabs.addEventListener("workspace-change", (event) => {
        const cwd = (event as CustomEvent<{ cwd: string }>).detail.cwd;
        if (cwd !== this.activeWorkspace) {
          this.switchWorkspace(cwd);
        }
      });
      void tabs.loadWorkspaces().then(() => {
        this.activeWorkspace = tabs.activeWorkspace;
        this.source = createDataSource(this.activeWorkspace);
        this.subscribeSource();
        void this.source
          .getState()
          .then((s) => this.onState(s))
          .catch((e) => {
            this.state.loading = false;
            this.state.error = String(e);
            this.renderBanners();
          });
      });
    } else {
      this.activeWorkspace = "";
      this.source = createDataSource("");
      this.subscribeSource();
      void this.source
        .getState()
        .then((s) => this.onState(s))
        .catch((e) => {
          this.state.loading = false;
          this.state.error = String(e);
          this.renderBanners();
        });
    }

    this.root.addEventListener("select-run", (event) => {
      const detail = (event as CustomEvent<{ runId: string }>).detail;
      this.state.selectedRunId = detail.runId;
      this.render();
    });
    this.root.addEventListener("abort-run", (event) => {
      const detail = (event as CustomEvent<{ runId: string }>).detail;
      void this.source.abort(detail.runId);
    });
    this.root.addEventListener("theme-toggle", () => {
      this.state.theme = this.state.theme === "dark" ? "light" : "dark";
      document.documentElement.setAttribute("data-theme", this.state.theme);
      try {
        localStorage.setItem("sandcastle-theme", this.state.theme);
      } catch {
        // Persistence is best-effort.
      }
    });
    this.root.addEventListener("orchestrate-submitted", () => {
      this.successBanner = "Orchestration started — see Runs list.";
      this.closeModal();
      this.renderBanners();
    });

    this.root.querySelector("#new-run-btn")?.addEventListener("click", () => {
      this.openModal();
    });
    this.root.querySelector("#modal-close")?.addEventListener("click", () => {
      this.closeModal();
    });
    this.root.querySelector("#modal")?.addEventListener("click", (e) => {
      if (e.target === this.root.querySelector("#modal")) {
        this.closeModal();
      }
    });
  }

  disconnectedCallback(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  private openModal(): void {
    this.root.querySelector("#modal")?.classList.remove("hidden");
  }

  private closeModal(): void {
    this.root.querySelector("#modal")?.classList.add("hidden");
  }

  private switchWorkspace(cwd: string): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.activeWorkspace = cwd;
    this.state.runs = [];
    this.state.plans = [];
    this.state.selectedRunId = null;
    this.state.loading = true;
    this.state.error = null;
    this.source = createDataSource(cwd);
    this.subscribeSource();
    void this.source
      .getState()
      .then((s) => this.onState(s))
      .catch((e) => {
        this.state.loading = false;
        this.state.error = String(e);
        this.renderBanners();
      });
  }

  private subscribeSource(): void {
    this.unsubscribe = this.source.subscribe({
      onState: (state) => this.onState(state),
      onStatus: (status) => {
        this.state.connectionStatus = status;
        this.renderHeader();
        this.renderBanners();
      },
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
  }

  private onState(state: DashboardState): void {
    this.state.runs = state.runs;
    this.state.plans = state.plans ?? [];
    this.state.loading = false;
    this.state.error = null;
    if (
      this.state.selectedRunId === null ||
      !state.runs.some((run) => run.runId === this.state.selectedRunId)
    ) {
      this.state.selectedRunId = state.runs[0]?.runId ?? null;
    }
    const repo = document.querySelector<HTMLElement>("#repo");
    if (repo !== null) repo.textContent = state.cwd ?? this.activeWorkspace;
    this.render();
  }

  private renderHeader(): void {
    const connection = document.querySelector<HTMLElement>("#connection");
    if (connection === null) return;
    const labels: Record<AppState["connectionStatus"], string> = {
      connecting: "Connecting…",
      live: "Live",
      reconnecting: "Reconnecting…",
      error: "Offline",
    };
    connection.textContent = labels[this.state.connectionStatus];
    connection.style.color =
      this.state.connectionStatus === "live" ? "var(--success)" : "var(--warn)";
  }

  private renderBanners(): void {
    const banners = this.root.querySelector<HTMLElement>(".banners");
    if (banners === null) return;
    const parts: string[] = [];
    if (this.state.error !== null) {
      parts.push(
        `<div class="banner error">Failed to load runs: ${escapeHtml(this.state.error)}. <a href="#" data-retry>Retry</a></div>`,
      );
    }
    if (
      this.state.connectionStatus === "reconnecting" ||
      this.state.connectionStatus === "error"
    ) {
      parts.push(
        '<div class="banner warn">Reconnecting to live updates…</div>',
      );
    }
    if (this.successBanner !== "") {
      parts.push(
        `<div class="banner success">${escapeHtml(this.successBanner)}</div>`,
      );
    }
    if (this.state.loading) {
      parts.push(
        '<div class="skeleton" style="width:60%"></div><div class="skeleton" style="width:40%"></div>',
      );
    }
    banners.innerHTML = parts.join("");
  }

  private render(): void {
    const list = this.root.querySelector<
      HTMLElement & {
        runs: AppState["runs"];
        plans: AppState["plans"];
        selectedRunId: string | null;
      }
    >("run-list");
    if (list !== null) {
      list.runs = this.state.runs;
      list.plans = this.state.plans;
      list.selectedRunId = this.state.selectedRunId;
    }
    const detail = this.root.querySelector<
      HTMLElement & {
        run: AppState["runs"][number] | null;
        cwd: string;
      }
    >("run-detail");
    const selected = this.state.runs.find(
      (run) => run.runId === this.state.selectedRunId,
    );
    if (detail !== null) {
      detail.run = selected ?? null;
      detail.cwd = this.activeWorkspace;
    }
    const form = this.root.querySelector<HTMLElement & { cwd: string }>(
      "orchestrate-form",
    );
    if (form !== null) form.cwd = this.activeWorkspace;
    this.renderHeader();
    this.renderBanners();
  }
}

export const defineAppShell = (): void => {
  if (!customElements.get("app-shell")) {
    customElements.define("app-shell", AppShell);
  }
};
