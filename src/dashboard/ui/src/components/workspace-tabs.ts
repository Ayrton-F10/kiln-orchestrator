const styles = `
  * { box-sizing: border-box; }
  :host { display: block; }
  .bar { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
  .tab {
    display: flex; align-items: center; gap: 6px; background: var(--bg-elev);
    border: 1px solid var(--border); border-radius: var(--radius); padding: 4px 10px;
    cursor: pointer; font: inherit; font-size: 12px; color: var(--fg-muted);
  }
  .tab { max-width: 100%; }
  .label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .tab.active { color: var(--fg); border-color: var(--accent); }
  .tab .close { background: none; border: none; color: var(--fg-muted); cursor: pointer; padding: 0 2px; font-size: 14px; line-height: 1; }
  .tab .close:hover { color: var(--danger); }
  .add {
    background: transparent; color: var(--accent); border: 1px dashed var(--border);
    border-radius: var(--radius); padding: 4px 10px; cursor: pointer; font: inherit; font-size: 12px;
  }
  .dialog-backdrop {
    position: fixed; inset: 0; background: rgba(0,0,0,.5); display: flex;
    align-items: center; justify-content: center; z-index: 1000;
  }
  .dialog {
    background: var(--bg-elev); border: 1px solid var(--border); border-radius: var(--radius);
    padding: 20px; width: min(420px, calc(100% - 32px)); display: grid; gap: 12px;
  }
  .dialog h3 { margin: 0; font-size: 14px; }
  .dialog input {
    background: var(--bg); color: var(--fg); border: 1px solid var(--border);
    border-radius: var(--radius); padding: 8px 10px; font: inherit; font-size: 13px; width: 100%;
  }
  .dialog .actions { display: flex; gap: 8px; justify-content: flex-end; }
  .dialog .btn {
    background: var(--accent); color: var(--accent-fg); border: none;
    border-radius: var(--radius); padding: 6px 12px; cursor: pointer; font: inherit; font-size: 13px;
  }
  .dialog .btn.secondary {
    background: var(--bg); color: var(--fg); border: 1px solid var(--border);
  }
  .hidden { display: none; }
`;

interface Workspace {
  cwd: string;
  label: string;
}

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

  async loadWorkspaces(): Promise<void> {
    try {
      const res = await fetch("/api/workspaces");
      if (!res.ok) return;
      this.workspaces = (await res.json()) as Workspace[];
      if (this.activeCwd === "" && this.workspaces.length > 0) {
        this.activeCwd = this.workspaces[0].cwd;
      }
      this.render();
      this.notifyChange();
    } catch {
      // ignore
    }
  }

  private render(): void {
    const tabs = this.workspaces
      .map(
        (w) => `
        <button class="tab ${w.cwd === this.activeCwd ? "active" : ""}" data-cwd="${this.esc(w.cwd)}" title="${this.esc(w.cwd)}" aria-pressed="${w.cwd === this.activeCwd}">
          <span class="label">${this.esc(w.label)}</span>
          ${this.workspaces.length > 1 ? `<span class="close" data-close="${this.esc(w.cwd)}">&times;</span>` : ""}
        </button>`,
      )
      .join("");

    this.root.innerHTML = `<style>${styles}</style>
      <div class="bar">
        ${tabs}
        <button class="add" id="add-btn">+ Add workspace</button>
      </div>
      <div class="dialog-backdrop ${this.dialogOpen ? "" : "hidden"}" id="backdrop">
        <div class="dialog">
          <h3>Add workspace folder</h3>
          <input type="text" id="path-input" placeholder="/absolute/path/to/repo" />
          <div class="actions">
            <button class="btn secondary" id="browse-btn">Browse…</button>
            <button class="btn secondary" id="cancel-btn">Cancel</button>
            <button class="btn" id="confirm-btn">Add</button>
          </div>
        </div>
      </div>`;

    this.wire();
  }

  private wire(): void {
    this.root.querySelectorAll<HTMLButtonElement>(".tab").forEach((tab) => {
      tab.addEventListener("click", (e) => {
        const target = e.target as HTMLElement;
        const closeCwd = target.getAttribute("data-close");
        if (closeCwd !== null) {
          e.stopPropagation();
          void this.removeWorkspace(closeCwd);
          return;
        }
        const cwd = tab.dataset.cwd;
        if (cwd !== undefined && cwd !== this.activeCwd) {
          this.activeCwd = cwd;
          this.render();
          this.notifyChange();
        }
      });
    });

    this.root.querySelector("#add-btn")?.addEventListener("click", () => {
      this.dialogOpen = true;
      this.render();
      // focus input after render
      setTimeout(
        () => this.root.querySelector<HTMLInputElement>("#path-input")?.focus(),
        50,
      );
    });

    this.root.querySelector("#cancel-btn")?.addEventListener("click", () => {
      this.dialogOpen = false;
      this.render();
    });

    this.root.querySelector("#backdrop")?.addEventListener("click", (e) => {
      if (e.target === this.root.querySelector("#backdrop")) {
        this.dialogOpen = false;
        this.render();
      }
    });

    this.root
      .querySelector("#browse-btn")
      ?.addEventListener("click", async () => {
        try {
          const res = await fetch("/api/pick-folder");
          if (!res.ok) return;
          const data = (await res.json()) as { path: string | null };
          const input =
            this.root.querySelector<HTMLInputElement>("#path-input");
          if (input !== null && data.path !== null) input.value = data.path;
        } catch {
          // ignore
        }
      });

    this.root
      .querySelector("#confirm-btn")
      ?.addEventListener("click", async () => {
        const input = this.root.querySelector<HTMLInputElement>("#path-input");
        const cwd = input?.value.trim() ?? "";
        if (cwd === "") return;
        try {
          const res = await fetch("/api/workspaces", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ cwd }),
          });
          if (!res.ok) {
            const err = (await res.json()) as { error?: string };
            alert(err.error ?? "Failed to add workspace");
            return;
          }
          const ws = (await res.json()) as Workspace;
          this.workspaces.push(ws);
          this.activeCwd = ws.cwd;
          this.dialogOpen = false;
          this.render();
          this.notifyChange();
        } catch (error) {
          alert(String(error));
        }
      });
  }

  private async removeWorkspace(cwd: string): Promise<void> {
    try {
      const res = await fetch(
        `/api/workspaces?cwd=${encodeURIComponent(cwd)}`,
        { method: "DELETE" },
      );
      if (!res.ok) return;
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

  private esc(value: string): string {
    return value
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }
}

export const defineWorkspaceTabs = (): void => {
  if (!customElements.get("workspace-tabs")) {
    customElements.define("workspace-tabs", WorkspaceTabs);
  }
};
