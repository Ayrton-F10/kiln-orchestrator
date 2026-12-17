import { readJson, isRecord, stringField } from "../dom.js";
import { dashboardApi } from "../dashboard-url.js";
import { workspaceTabsMarkup } from "./workspace-tabs-markup.js";
import type { Workspace } from "./workspace-tabs-markup.js";

export type { Workspace } from "./workspace-tabs-markup.js";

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

const responseError = async (
  response: Response,
  fallback: string,
): Promise<string> => {
  const payload: unknown = await response.json().catch(() => null);
  const message = isRecord(payload) ? stringField(payload, "error") : undefined;
  return message ?? fallback;
};

export class WorkspaceTabs extends HTMLElement {
  private readonly root: ShadowRoot;
  private workspaces: Workspace[] = [];
  private activeCwd = "";
  private dialogOpen = false;
  private pendingRemoval: Workspace | undefined;
  private removeError = "";
  private removing = false;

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
    this.root.innerHTML = workspaceTabsMarkup({
      workspaces: this.workspaces,
      activeCwd: this.activeCwd,
      dialogOpen: this.dialogOpen,
      removal:
        this.pendingRemoval === undefined
          ? undefined
          : {
              workspace: this.pendingRemoval,
              error: this.removeError,
              busy: this.removing,
            },
    });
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
        this.openRemoveDialog(button.dataset.close);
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

  private openRemoveDialog(cwd: string | undefined): void {
    const workspace = this.workspaces.find((item) => item.cwd === cwd);
    if (workspace === undefined) {
      return;
    }
    this.pendingRemoval = workspace;
    this.removeError = "";
    this.removing = false;
    this.render();
  }

  private closeRemoveDialog(): void {
    if (this.removing) {
      return;
    }
    this.pendingRemoval = undefined;
    this.removeError = "";
    this.render();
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
      this.closeAddDialog();
    });
    this.root.querySelector("#backdrop")?.addEventListener("click", (event) => {
      if (event.target === this.root.querySelector("#backdrop")) {
        this.closeAddDialog();
      }
    });
    this.root.querySelector("#browse-btn")?.addEventListener("click", () => {
      void this.pickFolder();
    });
    this.root.querySelector("#confirm-btn")?.addEventListener("click", () => {
      void this.addWorkspace();
    });
    this.wireRemoveDialog();
  }

  private wireRemoveDialog(): void {
    this.root
      .querySelector("#remove-cancel-btn")
      ?.addEventListener("click", () => {
        this.closeRemoveDialog();
      });
    this.root
      .querySelector("#remove-backdrop")
      ?.addEventListener("click", (event) => {
        if (event.target === this.root.querySelector("#remove-backdrop")) {
          this.closeRemoveDialog();
        }
      });
    this.root
      .querySelector("#remove-confirm-btn")
      ?.addEventListener("click", () => {
        void this.confirmRemove();
      });
  }

  private closeAddDialog(): void {
    this.dialogOpen = false;
    this.render();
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
        this.showAddError(await responseError(res, "Failed to add workspace"));
        return;
      }
      const workspace = await readJson(res, isWorkspace);
      this.workspaces.push(workspace);
      this.activeCwd = workspace.cwd;
      this.dialogOpen = false;
      this.render();
      this.notifyChange();
    } catch (error) {
      this.showAddError(String(error));
    }
  }

  private showAddError(message: string): void {
    const error = this.root.querySelector<HTMLElement>("#add-error");
    if (error !== null) {
      error.textContent = message;
      error.classList.remove("hidden");
    }
  }

  private failRemoval(message: string): void {
    this.removeError = message;
    this.removing = false;
    this.render();
  }

  private applyRemoval(target: Workspace): void {
    this.workspaces = this.workspaces.filter(
      (workspace) => workspace.cwd !== target.cwd,
    );
    if (this.activeCwd === target.cwd) {
      const [first] = this.workspaces;
      if (first !== undefined) {
        this.activeCwd = first.cwd;
      }
    }
    this.pendingRemoval = undefined;
    this.removeError = "";
    this.removing = false;
    this.render();
    this.notifyChange();
  }

  private async confirmRemove(): Promise<void> {
    const target = this.pendingRemoval;
    if (target === undefined || this.removing) {
      return;
    }
    this.removing = true;
    this.removeError = "";
    this.render();
    try {
      const res = await fetch(
        dashboardApi(`/api/workspaces?cwd=${encodeURIComponent(target.cwd)}`),
        { method: "DELETE" },
      );
      if (!res.ok) {
        this.failRemoval(
          await responseError(res, "Failed to remove workspace"),
        );
        return;
      }
      this.applyRemoval(target);
    } catch (error) {
      this.failRemoval(error instanceof Error ? error.message : String(error));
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
