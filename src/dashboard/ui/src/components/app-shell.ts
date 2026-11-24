import { createDataSource, type DataSource } from "../data-source.js";
import type { AppState, DashboardState } from "../types.js";
import { defineOrchestrateForm } from "./orchestrate-form.js";
import { defineRunDetail } from "./run-detail.js";
import { defineRunList, type RunList } from "./run-list.js";
import { defineThemeToggle } from "./theme-toggle.js";
import { defineWorkspaceTabs, type WorkspaceTabs } from "./workspace-tabs.js";

const styles = `
  * { box-sizing: border-box; }
  :host { display: block; }
  header { border-bottom: 1px solid var(--border); background: var(--bg-elev); }
  .topbar, .shell { max-width: 1680px; margin-inline: auto; padding-inline: clamp(16px, 3vw, 44px); }
  .topbar { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 20px; min-height: 64px; padding-block: 12px; }
  .brand { display: flex; align-items: center; gap: 9px; font-size: 19px; letter-spacing: -.04em; }
  .mark { width: 24px; height: 24px; display: grid; place-items: center; border-radius: 6px; background: var(--accent); color: var(--accent-fg); }
  .mark::before { content: ""; width: 9px; height: 10px; border: 2px solid currentColor; border-radius: 2px 2px 5px 5px; }
  workspace-tabs { flex: 1 1 220px; min-width: 0; }
  .actions { display: flex; align-items: center; gap: 12px; margin-inline-start: auto; }
  .connection { display: flex; gap: 6px; align-items: center; color: var(--fg-muted); font-size: 12px; white-space: nowrap; }
  .connection::before { content: ""; width: 7px; height: 7px; border-radius: 50%; background: var(--warn); }
  .connection[data-status="live"]::before { background: var(--success); }
  .shell { padding-block: 24px 40px; }
  .new-run-btn {
    background: var(--accent); color: var(--accent-fg); border: none;
    border-radius: 8px; padding: 8px 12px; cursor: pointer; font: inherit; font-weight: 650; font-size: 13px;
  }
  .new-run-btn:hover { filter: brightness(.92); }
  .banners:empty { display: none; }
  .banner { padding: 10px 14px; border-radius: var(--radius); margin-bottom: 14px; font-size: 13px; border: 1px solid; }
  .error { color: var(--danger); }
  .success { position: fixed; z-index: 1; right: 20px; bottom: 10px; background: var(--bg-elev); color: var(--accent); box-shadow: 0 8px 28px #0003; }
  .banner button { margin-inline-start: 6px; color: inherit; background: transparent; border: 0; font: inherit; text-decoration: underline; cursor: pointer; }
  .columns { display: grid; grid-template-columns: minmax(280px, 350px) minmax(0, 1fr); gap: clamp(16px, 2vw, 28px); align-items: start; }
  aside, run-detail { min-width: 0; }
  @media (min-width: 851px) {
    aside { position: sticky; top: 16px; max-height: calc(100dvh - 32px); overflow: auto; scrollbar-width: thin; }
  }
  @media (max-width: 850px) {
    .columns { grid-template-columns: 1fr; }
    aside { max-height: 45dvh; overflow: auto; }
  }
  @media (max-width: 600px) {
    workspace-tabs { flex-basis: 100%; order: 1; }
    .connection { font-size: 11px; }
    .actions { gap: 8px; }
  }
  dialog { color: var(--fg); background: var(--bg); border: 1px solid var(--border); border-radius: var(--radius); padding: 20px; width: min(800px, calc(100% - 32px)); max-height: 90dvh; }
  dialog::backdrop { background: rgba(0,0,0,.65); }
  .modal-header { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 14px; }
  .modal-header h2 { margin: 0; font-size: 18px; }
  .modal-close { background: transparent; color: var(--fg-muted); border: none; font-size: 22px; cursor: pointer; }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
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
  private successTimer: ReturnType<typeof setTimeout> | undefined;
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
      <header>
        <div class="topbar">
          <strong class="brand"><span class="mark" aria-hidden="true"></span>Kiln</strong>
          <workspace-tabs></workspace-tabs>
          <div class="actions">
            <span id="connection" class="connection" role="status">Connecting…</span>
            <theme-toggle></theme-toggle>
            <button class="new-run-btn" id="new-run-btn" type="button">+ New orchestration</button>
          </div>
        </div>
      </header>
      <div class="shell">
        <div class="banners" aria-live="polite"></div>
        <div class="columns">
          <aside aria-label="Run history"><run-list></run-list></aside>
          <run-detail tabindex="-1"></run-detail>
        </div>
      </div>
      <dialog id="modal" aria-labelledby="modal-title">
        <div class="modal-header">
          <h2 id="modal-title">New orchestration</h2>
          <button class="modal-close" id="modal-close" type="button" aria-label="Close">&times;</button>
        </div>
        <orchestrate-form></orchestrate-form>
      </dialog>`;

    this.root.addEventListener("workspace-change", (event) => {
      const { cwd } = (event as CustomEvent<{ cwd: string }>).detail;
      if (cwd !== this.activeWorkspace) this.switchWorkspace(cwd);
    });
    this.root.addEventListener("select-run", (event) => {
      const { runId } = (event as CustomEvent<{ runId: string }>).detail;
      this.state.selectedRunId = runId;
      this.render();
      if (window.matchMedia?.("(max-width: 850px)").matches) {
        const detail = this.root.querySelector<HTMLElement>("run-detail");
        detail?.focus({ preventScroll: true });
        detail?.scrollIntoView({ block: "start" });
      }
    });
    this.root.addEventListener("abort-run", (event) => {
      const { runId } = (event as CustomEvent<{ runId: string }>).detail;
      void this.source.abort(runId);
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
    const modal = this.root.querySelector<HTMLDialogElement>("#modal");
    this.root.addEventListener("orchestrate-submitted", () => {
      this.successBanner = "Orchestration started.";
      clearTimeout(this.successTimer);
      this.successTimer = setTimeout(() => {
        this.successBanner = "";
        this.renderBanners();
      }, 5000);
      modal?.close();
      this.renderBanners();
    });
    this.root
      .querySelector("#new-run-btn")
      ?.addEventListener("click", () => modal?.showModal());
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
    const tabs = this.root.querySelector<WorkspaceTabs>("workspace-tabs");
    void tabs?.loadWorkspaces().then(() => {
      if (this.isConnected && this.unsubscribe === null) {
        this.switchWorkspace(tabs.activeWorkspace);
      }
    });
  }

  disconnectedCallback(): void {
    clearTimeout(this.successTimer);
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  private switchWorkspace(cwd: string): void {
    this.unsubscribe?.();
    this.activeWorkspace = cwd;
    this.state.runs = [];
    this.state.plans = [];
    this.state.selectedRunId = null;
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
        this.renderHeader();
        this.renderBanners();
      },
    });
    this.loadState();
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
      const latest = state.runs.reduce<AppState["runs"][number] | null>(
        (current, run) =>
          current === null || run.startedAt > current.startedAt ? run : current,
        null,
      );
      this.state.selectedRunId = latest?.runId ?? null;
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
    this.root
      .querySelector<RunList>("run-list")
      ?.update(
        this.state.runs,
        this.state.plans,
        this.state.selectedRunId,
        this.state.loading,
      );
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
      detail.cwd = this.activeWorkspace;
      detail.run = selected ?? null;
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
