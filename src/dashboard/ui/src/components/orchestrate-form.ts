import { dashboardApi } from "../dashboard-url.js";
import { reviewCheckFailure } from "../../../../orchestrate/review-check.js";
import { launchPayload, showLaunchParameters } from "./launch-summary.js";

interface AgentEntry {
  readonly name: string;
  readonly defaultModel: string;
}

const styles = `
  * { box-sizing: border-box; }
  :host { display: block; }
  .form { display: grid; gap: 14px; max-width: 760px; }
  label { display: grid; gap: 4px; font-size: 13px; color: var(--fg-muted); }
  textarea, input, select {
    background: var(--bg-elev); color: var(--fg); border: 0;
    border-radius: var(--radius); padding: 8px 10px; font: inherit; font-size: 13px;
  }
  textarea { min-height: 160px; resize: vertical; font-family: var(--mono); }
  .row { display: flex; gap: 12px; flex-wrap: wrap; }
  .row > label { flex: 1 1 180px; }
  .actions { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
  .btn {
    background: var(--accent); color: var(--accent-fg); border: none;
    border-radius: var(--radius); padding: 8px 16px; cursor: pointer; font: inherit; font-weight: 600;
  }
  .btn:disabled { opacity: .4; cursor: not-allowed; }
  .file-btn {
    background: var(--bg-elev); color: var(--fg); border: 0;
    border-radius: var(--radius); padding: 8px 12px; cursor: pointer; font: inherit; font-size: 13px;
  }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .status { font-size: 13px; }
  .status.error { color: var(--danger); }
  .status.success { color: var(--success); }
  .hidden { display: none; }
  .custom-model { margin-top: 4px; }
  [hidden] { display: none; }
  .launch h3 { margin: 0 0 6px; font-size: 16px; }
  .launch h3:focus { outline: none; }
  .launch p { margin: 0; color: var(--fg-muted); }
  .launch .error { color: var(--danger); }
  .launch-parameters {
    display: grid; grid-template-columns: repeat(auto-fit, minmax(125px, 1fr)); gap: 10px 16px;
    padding: 14px; border-radius: var(--radius); background: var(--bg-elev); margin: 14px 0;
  }
  .launch-parameters dt { color: var(--fg-muted); font-size: 12px; }
  .launch-parameters dd { margin: 2px 0 0; overflow-wrap: anywhere; }
  .launch-prompt { margin-bottom: 14px; }
  .launch-prompt summary { cursor: pointer; }
  .launch-prompt pre { white-space: pre-wrap; overflow-wrap: anywhere; margin: 8px 0; }

`;

export class OrchestrateForm extends HTMLElement {
  private readonly root: ShadowRoot;
  private submitting = false;
  private launchSucceeded = false;
  private workspace = "";
  private cwd = "";
  private workspaceLoad: AbortController | undefined;
  private agents: AgentEntry[] = [];
  private selectedAgent = "";
  private selectedModel = "";
  private modelIsCustom = false;
  private selectedReviewAgent = "pr-agent";
  private reviewAgentAvailable: boolean | undefined;
  private reviewAgentDetail = "";

  constructor() {
    super();
    this.root = this.attachShadow({ mode: "open" });
    this.root.innerHTML = `<style>${styles}</style>
      <div class="fields"></div>
      <section class="launch" aria-labelledby="launch-title" hidden>
        <h3 id="launch-title" tabindex="-1">Starting orchestration…</h3>
        <p class="launch-status" role="status"></p>
        <dl class="launch-parameters"></dl>
        <details class="launch-prompt"><summary>Prompt / task document</summary><pre></pre></details>
        <button class="btn launch-action" type="button" hidden></button>
      </section>`;
    this.root.querySelector(".launch-action")?.addEventListener("click", () => {
      if (this.launchSucceeded) {
        this.dispatchEvent(
          new Event("orchestrate-close", { bubbles: true, composed: true }),
        );
      } else {
        this.showForm();
        this.root
          .querySelector<HTMLButtonElement>('button[type="submit"]')
          ?.focus();
      }
    });
    this.render();
  }

  prepare(cwd: string, workspace: string): void {
    if (this.submitting) return;
    this.showForm();
    if (cwd !== this.cwd) {
      this.root.querySelector(".fields")?.replaceChildren();
      this.selectedAgent = "";
      this.selectedModel = "";
      this.modelIsCustom = false;
      this.selectedReviewAgent = "pr-agent";
    }
    this.cwd = cwd;
    this.workspace = workspace;
    this.workspaceLoad?.abort();
    const controller = new AbortController();
    this.workspaceLoad = controller;
    this.reviewAgentAvailable = undefined;
    this.reviewAgentDetail = "";
    this.render();
    const query = cwd === "" ? "" : `?cwd=${encodeURIComponent(cwd)}`;
    void this.loadSelections(query, controller.signal);
    void this.checkReviewAgent(query, controller.signal);
  }

  private async loadSelections(
    query: string,
    signal: AbortSignal,
  ): Promise<void> {
    try {
      const [agents, config] = (await Promise.all([
        fetch(dashboardApi("/api/agents"), { signal }).then((response) =>
          response.ok ? response.json() : [],
        ),
        fetch(dashboardApi(`/api/config${query}`), { signal }).then(
          (response) => (response.ok ? response.json() : {}),
        ),
      ])) as [
        AgentEntry[],
        { agent?: string; model?: string; reviewAgent?: string },
      ];
      if (signal.aborted) return;
      this.agents = agents;
      if (
        config.agent !== undefined &&
        agents.some(({ name }) => name === config.agent)
      ) {
        this.selectedAgent = config.agent;
      }
      this.selectedAgent ||= agents[0]?.name ?? "opencode";
      const defaultModel =
        agents.find(({ name }) => name === this.selectedAgent)?.defaultModel ??
        "";
      this.selectedModel = config.model ?? defaultModel;
      this.modelIsCustom = this.selectedModel !== defaultModel;
      if (
        config.reviewAgent === "builtin" ||
        config.reviewAgent === "pr-agent"
      ) {
        this.selectedReviewAgent = config.reviewAgent;
      }
      this.render();
    } catch {
      // The launch endpoint can still use the selected values.
    }
  }

  private async checkReviewAgent(
    query: string,
    signal: AbortSignal,
  ): Promise<void> {
    try {
      const response = await fetch(dashboardApi(`/api/review-agent${query}`), {
        signal,
      });
      if (!response.ok) return;
      const result = (await response.json()) as {
        available?: boolean;
        output?: string;
      };
      if (signal.aborted) return;
      this.reviewAgentAvailable = result.available !== false;
      this.reviewAgentDetail = this.reviewAgentAvailable
        ? ""
        : reviewCheckFailure(result.output ?? "");
    } catch {
      // The launch endpoint repeats preflight if the preview request fails.
    } finally {
      if (!signal.aborted) {
        this.reviewAgentAvailable ??= true;
        this.render();
      }
    }
  }

  private showForm(): void {
    this.root.querySelector<HTMLElement>(".fields")!.hidden = false;
    this.root.querySelector<HTMLElement>(".launch")!.hidden = true;
  }

  private render(): void {
    const fields = this.root.querySelector<HTMLElement>(".fields")!;
    const previous = fields.querySelector("form");
    const draft = previous === null ? null : new FormData(previous);
    const agentOptions = this.agents
      .map(
        (a) =>
          `<option value="${this.esc(a.name)}" ${a.name === this.selectedAgent ? "selected" : ""}>${this.esc(a.name)}</option>`,
      )
      .join("");
    const entry = this.agents.find((a) => a.name === this.selectedAgent);
    const defaultModel = entry?.defaultModel ?? "";
    const modelOptions =
      defaultModel !== ""
        ? `<option value="${this.esc(defaultModel)}" ${this.selectedModel === defaultModel ? "selected" : ""}>${this.esc(defaultModel)} (default)</option>
         <option value="__custom__" ${this.modelIsCustom ? "selected" : ""}>Custom…</option>`
        : `<option value="__custom__" selected>Custom…</option>`;

    fields.innerHTML = `      <form class="form">
        <label>Run name
          <input type="text" name="name" placeholder="e.g. add-feature-flags" />
        </label>
        <label>Issue
          <input type="text" name="issue" placeholder="owner/repo#123" />
        </label>
        <label>Prompt / task document
          <textarea name="prompt" placeholder="Describe the task to orchestrate…"></textarea>
        </label>
        <div class="actions">
          <label class="file-btn">Upload .md
            <input type="file" accept=".md,.txt" class="hidden" />
          </label>
        </div>
        <div class="row">
          <label>Max agents
            <input type="number" name="agents" value="4" min="1" max="16" />
          </label>
          <label>Agent
            <select name="agent">${agentOptions || '<option value="opencode">opencode</option>'}</select>
          </label>
          <label>Model
            <select name="model">${modelOptions}</select>
          </label>
        </div>
        ${
          this.modelIsCustom
            ? `<label class="custom-model">Custom model
          <input type="text" name="customModel" value="${this.esc(this.selectedModel)}" placeholder="provider/model-id" />
        </label>`
            : ""
        }
        <div class="row">
          <label>Review engine
            <select name="reviewAgent">
              <option value="pr-agent" ${this.selectedReviewAgent === "pr-agent" ? "selected" : ""}>PR-Agent (host)</option>
              <option value="builtin" ${this.selectedReviewAgent === "builtin" ? "selected" : ""}>Built-in</option>
            </select>
          </label>
        </div>
        ${
          this.selectedReviewAgent === "pr-agent" &&
          this.reviewAgentAvailable === false
            ? `<div class="status error" role="status">${this.esc(this.reviewAgentDetail)}</div>`
            : this.selectedReviewAgent === "pr-agent" &&
                this.reviewAgentAvailable === undefined
              ? '<div class="status" role="status">Checking PR-Agent…</div>'
              : ""
        }
        <div class="row">
          <label>Sandbox
            <select name="sandbox">
              <option value="bwrap">bwrap</option>
              <option value="docker">docker</option>
              <option value="podman">podman</option>
            </select>
          </label>
          <label>VCS
            <select name="vcs">
              <option value="">auto</option>
              <option value="git">git</option>
              <option value="jj">jj</option>
            </select>
          </label>
          <label>Max iterations
            <input type="number" name="maxIterations" value="10" min="1" max="100" />
          </label>
        </div>
        <div class="actions">
          <button type="submit" class="btn" disabled>Run orchestration</button>
        </div>
      </form>`;
    for (const name of [
      "name",
      "issue",
      "prompt",
      "agents",
      "sandbox",
      "vcs",
      "maxIterations",
      "customModel",
    ]) {
      const value = draft?.get(name);
      const control = fields.querySelector<
        HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
      >(`[name="${name}"]`);
      if (control !== null && typeof value === "string") control.value = value;
    }
    this.syncSubmit();
    this.wire();
  }

  private syncSubmit(): void {
    const button = this.root.querySelector<HTMLButtonElement>(
      'button[type="submit"]',
    );
    if (button !== null) button.disabled = this.submitting || !this.canSubmit();
  }

  private canSubmit(): boolean {
    const textarea = this.root.querySelector<HTMLTextAreaElement>(
      'textarea[name="prompt"]',
    );
    const prompt = textarea?.value.trim() ?? "";
    if (prompt.length === 0) return false;
    if (
      this.selectedReviewAgent === "pr-agent" &&
      this.reviewAgentAvailable !== true
    ) {
      return false;
    }
    return true;
  }

  private wire(): void {
    const form = this.root.querySelector<HTMLFormElement>("form");
    const fileInput =
      this.root.querySelector<HTMLInputElement>('input[type="file"]');
    const textarea = this.root.querySelector<HTMLTextAreaElement>(
      'textarea[name="prompt"]',
    );
    const agentSelect = this.root.querySelector<HTMLSelectElement>(
      'select[name="agent"]',
    );
    const modelSelect = this.root.querySelector<HTMLSelectElement>(
      'select[name="model"]',
    );
    if (form === null || fileInput === null || textarea === null) return;

    fileInput.addEventListener("change", () => {
      const file = fileInput.files?.[0];
      if (file === undefined) return;
      const reader = new FileReader();
      reader.onload = () => {
        const current = this.root.querySelector<HTMLTextAreaElement>(
          'textarea[name="prompt"]',
        );
        if (current === null) return;
        current.value = String(reader.result ?? "");
        this.syncSubmit();
      };
      reader.readAsText(file);
    });

    agentSelect?.addEventListener("change", () => {
      this.selectedAgent = agentSelect.value;
      const entry = this.agents.find((a) => a.name === this.selectedAgent);
      this.selectedModel = entry?.defaultModel ?? "";
      this.modelIsCustom = false;
      this.render();
    });

    modelSelect?.addEventListener("change", () => {
      if (modelSelect.value === "__custom__") {
        this.modelIsCustom = true;
      } else {
        this.modelIsCustom = false;
        this.selectedModel = modelSelect.value;
      }
      this.render();
    });

    const reviewAgentSelect = this.root.querySelector<HTMLSelectElement>(
      'select[name="reviewAgent"]',
    );
    reviewAgentSelect?.addEventListener("change", () => {
      this.selectedReviewAgent =
        reviewAgentSelect.value === "builtin" ? "builtin" : "pr-agent";
      this.render();
    });

    textarea.addEventListener("input", () => this.syncSubmit());

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      void this.submit(form);
    });
  }

  private async submit(form: HTMLFormElement): Promise<void> {
    if (this.submitting || !this.canSubmit()) return;
    const payload = launchPayload(form, this.cwd);
    this.submitting = true;
    this.launchSucceeded = false;
    showLaunchParameters(this.root, payload, this.workspace);
    const title = this.root.querySelector<HTMLElement>("#launch-title")!;
    const status = this.root.querySelector<HTMLElement>(".launch-status")!;
    const action =
      this.root.querySelector<HTMLButtonElement>(".launch-action")!;
    title.textContent = "Starting orchestration…";
    status.textContent = "";
    status.classList.remove("error");
    action.hidden = true;
    this.root.querySelector<HTMLElement>(".fields")!.hidden = true;
    this.root.querySelector<HTMLElement>(".launch")!.hidden = false;
    title.focus();

    try {
      const response = await fetch(dashboardApi("/api/orchestrate"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        const error = (await response.json().catch(() => ({}))) as {
          error?: string;
          detail?: string;
        };
        const message =
          error.error === "PR-Agent is not available"
            ? reviewCheckFailure(error.detail ?? "")
            : response.status === 409
              ? "An orchestration is already running in this workspace."
              : `Kiln could not start the orchestration (HTTP ${response.status}).`;
        throw new Error(message);
      }
      this.launchSucceeded = true;
      title.textContent = "Orchestration started";
      status.textContent = "Follow its progress in Runs.";
      this.dispatchEvent(
        new Event("orchestrate-submitted", { bubbles: true, composed: true }),
      );
    } catch (error) {
      title.textContent = "Orchestration could not start";
      status.textContent =
        error instanceof Error ? error.message : "The launch request failed.";
      status.classList.add("error");
    } finally {
      this.submitting = false;
      action.textContent = this.launchSucceeded ? "Done" : "Back to form";
      action.hidden = false;
      this.syncSubmit();
    }
  }

  private esc(value: string): string {
    return value
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }
}

export const defineOrchestrateForm = (): void => {
  if (!customElements.get("orchestrate-form")) {
    customElements.define("orchestrate-form", OrchestrateForm);
  }
};
