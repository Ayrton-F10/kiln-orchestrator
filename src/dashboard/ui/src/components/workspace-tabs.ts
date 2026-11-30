import { readJson, isRecord, stringField } from "../dom.js";
import { dashboardApi } from "../dashboard-url.js";

const styles = `
  * { box-sizing: border-box; }
  :host { display: block; }
  details { position: relative; min-width: 0; }
  summary, .tab, .add, .remove { border: 0; border-radius: 8px; cursor: pointer; color: var(--fg); background: transparent; font: inherit; }
  summary { display: flex; align-items: center; gap: 8px; list-style: none; padding: 6px; }
  summary::-webkit-details-marker { display: none; }
  summary:hover, .tab:hover, .add:hover, .remove:hover { background: var(--hover); }
  summary .label { flex: 1; font-weight: 650; }
  .label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .project-icon { flex: 0 0 30px; height: 30px; display: grid; place-items: center; border-radius: 8px; background: var(--selected); color: var(--accent); font: 650 11px var(--mono); }
  .menu { position: absolute; z-index: 4; inset: calc(100% + 4px) auto auto 0; width: max(100%, 190px); max-width: calc(100vw - 32px); padding: 5px; border-radius: var(--radius); background: var(--bg-elev); box-shadow: 0 8px 24px #0003; }
  .option { display: flex; }
  .tab, .add { display: flex; flex: 1; min-width: 0; width: 100%; gap: 6px; padding: 7px 8px; text-align: start; }
  .tab.active { background: var(--selected); }
  .remove { padding-inline: 7px; color: var(--fg-muted); }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .dialog-backdrop { position: fixed; inset: 0; background: rgba(0,0,0,.5); display: flex; align-items: center; justify-content: center; z-index: 1000; }
  .dialog { background: var(--bg-elev); border-radius: var(--radius); padding: 20px; width: min(420px, calc(100% - 32px)); display: grid; gap: 12px; }
  .dialog h3 { margin: 0; font-size: 14px; }
  .dialog input { background: var(--bg); color: var(--fg); border: 0; border-radius: var(--radius); padding: 8px 10px; font: inherit; font-size: 13px; width: 100%; }
  .dialog .actions { display: flex; gap: 8px; justify-content: flex-end; }
  .dialog .btn { background: var(--accent); color: var(--accent-fg); border: none; border-radius: var(--radius); padding: 6px 12px; cursor: pointer; font: inherit; font-size: 13px; }
  .dialog .btn.secondary { background: var(--bg); color: var(--fg); border: 0; }
  .dialog-error { margin: 0; color: var(--danger); font-size: 12px; }
  .hidden { display: none; }
`;

export interface Workspace {
  cwd: string;
  label: string;
}

const isWorkspace = (value: unknown): value is Workspace =>
  isRecord(value) &&
  typeof value.cwd === "string" &&
  typeof value.label === "string";

const isWorkspaceList = (value: unknown): value is Workspace[] =>
  Array.isArray(value) && value.every((item: unknown) => isWorkspace(item));
const isFolderChoice = (
  value: unknown,
): value is { readonly path: string | null } =>
  isRecord(value) && (value.path === null || typeof value.path === "string");

const escapeHtml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const tabMarkup = (
  workspace: Workspace,
  index: number,
  activeCwd: string,
): string => `
      <div class="option">
        <button class="tab ${workspace.cwd === activeCwd ? "active" : ""}" type="button" data-cwd="${escapeHtml(workspace.cwd)}" aria-pressed="${workspace.cwd === activeCwd}">
          <span class="label">${escapeHtml(workspace.label)}</span></button>
        ${
          index === 0
            ? ""
            : `<button type="button" class="remove" data-close="${escapeHtml(workspace.cwd)}" aria-label="Remove ${escapeHtml(workspace.label)}">×</button>`
        }
      </div>`;

const shellMarkup = (
  label: string,
  tabs: string,
  dialogOpen: boolean,
): string => {
  const initials = label
    .split(/[\s_-]+/u)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
  return `<style>${styles}</style>
      <details class="workspace">
        <summary aria-label="Switch workspace, ${escapeHtml(label)}">
          <span class="project-icon" aria-hidden="true">${escapeHtml(initials)}</span>
          <span class="label">${escapeHtml(label)}</span><span aria-hidden="true">⌄</span>
        </summary>
        <div class="menu">
          ${tabs}
          <button class="add" id="add-btn" type="button">+ Add workspace</button>
        </div>
      </details>
      <div class="dialog-backdrop ${dialogOpen ? "" : "hidden"}" id="backdrop">
        <div class="dialog">
          <h3>Add workspace folder</h3><input type="text" id="path-input" placeholder="/absolute/path/to/repo" /><p class="dialog-error hidden" role="alert"></p>
          <div class="actions">
            <button class="btn secondary" id="browse-btn">Browse…</button><button class="btn secondary" id="cancel-btn">Cancel</button><button class="btn" id="confirm-btn">Add</button>
          </div>
        </div>
      </div>`;
};

export class WorkspaceTabs extends HTMLElement {
  private readonly root: ShadowRoot;
  private workspaces: Workspace[] = [];
  private activeCwd = "";
  private dialogOpen = false;

  constructor() {
    super();
    this.root = this.attachShadow({ mode: "open" });
    this.render();
  }

  get activeWorkspace(): string {
    return this.activeCwd;
  }

  get workspace(): Workspace | undefined {
    return this.workspaces.find(({ cwd }) => cwd === this.activeCwd);
  }

  async loadWorkspaces(): Promise<void> {
    try {
      const res = await fetch(dashboardApi("/api/workspaces"));
      if (!res.ok) {
        return;
      }
      this.workspaces = await readJson(res, isWorkspaceList);
      const [first] = this.workspaces;
      if (this.activeCwd === "" && first !== undefined) {
        this.activeCwd = first.cwd;
      }
      this.render();
      this.notifyChange();
    } catch {
      // ignore
    }
  }

  private render(): void {
    const active = this.workspace;
    const label = active?.label ?? "Workspace";
    const tabs = this.workspaces
      .map((workspace, index) => tabMarkup(workspace, index, this.activeCwd))
      .join("");
    this.root.innerHTML = shellMarkup(label, tabs, this.dialogOpen);
    this.wire();
  }

  private wire(): void {
    for (const tab of this.root.querySelectorAll<HTMLButtonElement>(".tab")) {
      tab.addEventListener("click", () => {
        this.selectTab(tab.dataset.cwd);
      });
    }
    for (const button of this.root.querySelectorAll<HTMLButtonElement>(
      ".remove",
    )) {
      button.addEventListener("click", () => {
        const { close } = button.dataset;
        if (close !== undefined) {
          void this.removeWorkspace(close);
        }
      });
    }
    this.wireDialog();
  }

  private selectTab(cwd: string | undefined): void {
    if (cwd !== undefined && cwd !== this.activeCwd) {
      this.activeCwd = cwd;
      this.render();
      this.notifyChange();
    }
    const menu = this.root.querySelector<HTMLDetailsElement>(".workspace");
    if (menu !== null) {
      menu.open = false;
      menu.querySelector("summary")?.focus();
    }
  }

  private wireDialog(): void {
    this.root.querySelector("#add-btn")?.addEventListener("click", () => {
      this.dialogOpen = true;
      this.render();
      setTimeout(() => {
        this.root.querySelector<HTMLInputElement>("#path-input")?.focus();
      }, 50);
    });
    this.root.querySelector("#cancel-btn")?.addEventListener("click", () => {
      this.dialogOpen = false;
      this.render();
    });
    this.root.querySelector("#backdrop")?.addEventListener("click", (event) => {
      if (event.target === this.root.querySelector("#backdrop")) {
        this.dialogOpen = false;
        this.render();
      }
    });
    this.root.querySelector("#browse-btn")?.addEventListener("click", () => {
      void this.pickFolder();
    });
    this.root.querySelector("#confirm-btn")?.addEventListener("click", () => {
      void this.addWorkspace();
    });
  }

  private async pickFolder(): Promise<void> {
    try {
      const res = await fetch(dashboardApi("/api/pick-folder"));
      if (!res.ok) {
        return;
      }
      const choice = await readJson(res, isFolderChoice);
      const input = this.root.querySelector<HTMLInputElement>("#path-input");
      if (input !== null && choice.path !== null) {
        input.value = choice.path;
      }
    } catch {
      // ignore
    }
  }

  private async addWorkspace(): Promise<void> {
    const input = this.root.querySelector<HTMLInputElement>("#path-input");
    const cwd = input?.value.trim() ?? "";
    if (cwd === "") {
      return;
    }
    try {
      const res = await fetch(dashboardApi("/api/workspaces"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cwd }),
      });
      if (!res.ok) {
        const payload: unknown = await res.json().catch(() => null);
        const message = isRecord(payload)
          ? stringField(payload, "error")
          : undefined;
        this.showError(message ?? "Failed to add workspace");
        return;
      }
      const workspace = await readJson(res, isWorkspace);
      this.workspaces.push(workspace);
      this.activeCwd = workspace.cwd;
      this.dialogOpen = false;
      this.render();
      this.notifyChange();
    } catch (error) {
      this.showError(String(error));
    }
  }

  private showError(message: string): void {
    const error = this.root.querySelector<HTMLElement>(".dialog-error");
    if (error !== null) {
      error.textContent = message;
      error.classList.remove("hidden");
    }
  }

  private async removeWorkspace(cwd: string): Promise<void> {
    try {
      const res = await fetch(
        dashboardApi(`/api/workspaces?cwd=${encodeURIComponent(cwd)}`),
        { method: "DELETE" },
      );
      if (!res.ok) {
        return;
      }
      this.workspaces = this.workspaces.filter((w) => w.cwd !== cwd);
      if (this.activeCwd === cwd && this.workspaces.length > 0) {
        this.activeCwd = this.workspaces[0].cwd;
      }
      this.render();
      this.notifyChange();
    } catch {
      // ignore
    }
  }

  private notifyChange(): void {
    this.dispatchEvent(
      new CustomEvent("workspace-change", {
        bubbles: true,
        composed: true,
        detail: { cwd: this.activeCwd },
      }),
    );
  }
}

export const defineWorkspaceTabs = (): void => {
  if (!customElements.get("workspace-tabs")) {
    customElements.define("workspace-tabs", WorkspaceTabs);
  }
};
