interface AgentEntry {
  readonly name: string;
  readonly defaultModel: string;
}

const styles = `
  * { box-sizing: border-box; }
  :host { display: block; }
  .form { display: grid; gap: 14px; max-width: 760px; padding-left: 16px; border-left: 3px solid var(--border); }
  label { display: grid; gap: 4px; font-size: 13px; color: var(--fg-muted); }
  textarea, input, select {
    background: var(--bg-elev); color: var(--fg); border: 1px solid var(--border);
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
    background: var(--bg-elev); color: var(--fg); border: 1px solid var(--border);
    border-radius: var(--radius); padding: 8px 12px; cursor: pointer; font: inherit; font-size: 13px;
  }
  .status { font-size: 13px; }
  .status.error { color: var(--danger); }
  .status.success { color: var(--success); }
  .hidden { display: none; }
  .custom-model { margin-top: 4px; }
`;

export class OrchestrateForm extends HTMLElement {
  private readonly root: ShadowRoot;
  private submitting = false;
  private statusMessage = "";
  private statusKind: "info" | "error" | "success" = "info";
  private agents: AgentEntry[] = [];
  private selectedAgent = "";
  private selectedModel = "";
  private modelIsCustom = false;
  private selectedReviewAgent = "pr-agent";
  private reviewAgentAvailable = true;
  private reviewAgentDetail = "";
  /** Workspace the dashboard is showing; a non-default one must be sent with the request. */
  cwd = "";

  constructor() {
    super();
    this.root = this.attachShadow({ mode: "open" });
    void this.loadAgents();
    this.render();
  }

  private async loadAgents(): Promise<void> {
    try {
      const response = await fetch("/api/agents");
      if (!response.ok) return;
      this.agents = (await response.json()) as AgentEntry[];
      // Preflight the review engine so the form can warn before submit.
      try {
        const review = (await (
          await fetch("/api/review-agent")
        ).json()) as { available?: boolean; output?: string };
        this.reviewAgentAvailable = review.available !== false;
        this.reviewAgentDetail = review.output ?? "";
      } catch {
        // leave defaults
      }
      // Pre-select from config if available
      try {
        const cfg = (await (await fetch("/api/config")).json()) as {
          agent?: string;
          model?: string;
          reviewAgent?: "builtin" | "pr-agent";
        };
        if (
          cfg.agent !== undefined &&
          this.agents.some((a) => a.name === cfg.agent)
        ) {
          this.selectedAgent = cfg.agent;
        }
        if (cfg.model !== undefined) this.selectedModel = cfg.model;
        if (
          cfg.reviewAgent === "builtin" ||
          cfg.reviewAgent === "pr-agent"
        ) {
          this.selectedReviewAgent = cfg.reviewAgent;
        }
      } catch {
        // ignore
      }
      if (this.selectedAgent === "" && this.agents.length > 0) {
        this.selectedAgent = this.agents[0].name;
      }
      if (this.selectedModel === "") {
        const entry = this.agents.find((a) => a.name === this.selectedAgent);
        if (entry !== undefined) this.selectedModel = entry.defaultModel;
      }
      this.render();
    } catch {
      // leave defaults
    }
  }

  private render(): void {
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

    const promptValue =
      this.root.querySelector<HTMLTextAreaElement>('textarea[name="prompt"]')
        ?.value ?? "";

    this.root.innerHTML = `<style>${styles}</style>
      <form class="form">
        <label>Run name
          <input type="text" name="name" placeholder="e.g. add-feature-flags" />
        </label>
        <label>Prompt / task document
          <textarea name="prompt" placeholder="Describe the task to orchestrate…">${this.esc(promptValue)}</textarea>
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
          <input type="text" name="customModel" placeholder="provider/model-id" />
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
          this.selectedReviewAgent === "pr-agent" && !this.reviewAgentAvailable
            ? `<div class="status error">PR-Agent unavailable: ${this.esc(this.reviewAgentDetail || "install with uv tool install --python 3.13 pr-agent")}</div>`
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
          <button type="submit" class="btn" ${this.submitting || !this.canSubmit() ? "disabled" : ""}>Run orchestration</button>
          ${this.statusMessage !== "" ? `<span class="status ${this.statusKind}">${this.esc(this.statusMessage)}</span>` : ""}
        </div>
      </form>`;
    this.wire();
  }

  private canSubmit(): boolean {
    const textarea = this.root.querySelector<HTMLTextAreaElement>(
      'textarea[name="prompt"]',
    );
    const prompt = textarea?.value.trim() ?? "";
    if (prompt.length === 0) return false;
    if (
      this.selectedReviewAgent === "pr-agent" &&
      !this.reviewAgentAvailable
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
        textarea.value = String(reader.result ?? "");
        this.render();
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

    textarea.addEventListener("input", () => {
      const btn = this.root.querySelector<HTMLButtonElement>(
        'button[type="submit"]',
      );
      if (btn !== null) btn.disabled = this.submitting || !this.canSubmit();
    });

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      void this.submit(form);
    });
  }

  private async submit(form: HTMLFormElement): Promise<void> {
    const data = new FormData(form);
    const prompt = String(data.get("prompt") ?? "").trim();
    if (prompt === "") {
      this.statusMessage = "Prompt is required.";
      this.statusKind = "error";
      this.render();
      return;
    }
    this.submitting = true;
    this.statusMessage = "Starting…";
    this.statusKind = "info";
    this.render();

    const modelSelect = this.root.querySelector<HTMLSelectElement>(
      'select[name="model"]',
    );
    const modelValue =
      modelSelect?.value === "__custom__"
        ? String(data.get("customModel") ?? "").trim()
        : (modelSelect?.value ?? String(data.get("model") ?? ""));

    const name = String(data.get("name") ?? "").trim();
    const payload = {
      name: name !== "" ? name : undefined,
      prompt,
      agents: Number(data.get("agents")) || 4,
      agent: String(data.get("agent") ?? "opencode"),
      model: modelValue,
      sandbox: String(data.get("sandbox") ?? "bwrap"),
      vcs: String(data.get("vcs") ?? "") || undefined,
      maxIterations: Number(data.get("maxIterations")) || 10,
      reviewAgent: this.selectedReviewAgent,
      ...(this.cwd === "" ? {} : { cwd: this.cwd }),
    };

    try {
      const response = await fetch("/api/orchestrate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        const err = (await response.json()) as {
          error?: string;
          install?: string;
          detail?: string;
        };
        const headline = err.error ?? `HTTP ${String(response.status)}`;
        const hint = err.install;
        throw new Error(
          hint === undefined || hint === ""
            ? headline
            : `${headline} — ${hint}`,
        );
      }
      this.statusMessage = "Orchestration started — see Runs tab.";
      this.statusKind = "success";
      this.dispatchEvent(
        new CustomEvent("orchestrate-submitted", {
          bubbles: true,
          composed: true,
        }),
      );
    } catch (error) {
      this.statusMessage = `Failed: ${String(error)}`;
      this.statusKind = "error";
    } finally {
      this.submitting = false;
      this.render();
    }
  }

  private esc(value: string): string {
    return value
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
  }
}

export const defineOrchestrateForm = (): void => {
  if (!customElements.get("orchestrate-form")) {
    customElements.define("orchestrate-form", OrchestrateForm);
  }
};
