import { reviewCheckFailure } from "../../../../orchestrate/review-check.js";
import { mustQuery } from "../dom.js";
import type { ListedIssue } from "../types.js";
import { issuePrompt, issueSlug } from "./issue-prefill.js";
import { launchPayload, showLaunchParameters } from "./launch-summary.js";
import {
  fetchReviewAgent,
  fetchSelections,
  styles,
} from "./orchestrate-form-support.js";
import type {
  AgentEntry,
  FormConfig,
  FormView,
} from "./orchestrate-form-support.js";
import {
  renderFields,
  runLaunch,
  wireForm,
} from "./orchestrate-form-wiring.js";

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

  prepare(cwd: string, workspace: string, issue?: ListedIssue): void {
    if (this.submitting) {
      return;
    }
    this.showForm();
    this.resetSelectionsOnWorkspaceChange(cwd);
    this.cwd = cwd;
    this.workspace = workspace;
    this.workspaceLoad?.abort();
    const controller = new AbortController();
    this.workspaceLoad = controller;
    this.reviewAgentAvailable = undefined;
    this.reviewAgentDetail = "";
    this.render();
    if (issue !== undefined) {
      this.applyIssue(issue);
    }
    const query = cwd === "" ? "" : `?cwd=${encodeURIComponent(cwd)}`;
    void this.loadSelections(query, controller.signal);
    void this.checkReviewAgent(query, controller.signal);
  }

  private resetSelectionsOnWorkspaceChange(cwd: string): void {
    if (cwd === this.cwd) {
      return;
    }
    this.root.querySelector(".fields")?.replaceChildren();
    this.selectedAgent = "";
    this.selectedModel = "";
    this.modelIsCustom = false;
    this.selectedReviewAgent = "pr-agent";
  }

  private applyIssue(issue: ListedIssue): void {
    mustQuery(this.root, 'input[name="name"]', HTMLInputElement).value =
      issueSlug(issue);
    mustQuery(this.root, 'input[name="issue"]', HTMLInputElement).value =
      issue.ref;
    mustQuery(this.root, 'textarea[name="prompt"]', HTMLTextAreaElement).value =
      issuePrompt(issue);
    this.syncSubmit();
  }

  private async loadSelections(
    query: string,
    signal: AbortSignal,
  ): Promise<void> {
    try {
      const { agents, config } = await fetchSelections(query, signal);
      if (signal.aborted) {
        return;
      }
      this.applySelections(agents, config);
    } catch {
      // The launch endpoint can still use the selected values.
    }
  }

  private applySelections(agents: AgentEntry[], config: FormConfig): void {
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
    if (config.reviewAgent === "builtin" || config.reviewAgent === "pr-agent") {
      this.selectedReviewAgent = config.reviewAgent;
    }
    this.render();
  }

  private async checkReviewAgent(
    query: string,
    signal: AbortSignal,
  ): Promise<void> {
    try {
      const result = await fetchReviewAgent(query, signal);
      if (signal.aborted) {
        return;
      }
      if (result !== undefined) {
        this.reviewAgentAvailable = result.available;
        this.reviewAgentDetail = result.available
          ? ""
          : reviewCheckFailure(result.output);
      }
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
    mustQuery(this.root, ".fields", HTMLElement).hidden = false;
    mustQuery(this.root, ".launch", HTMLElement).hidden = true;
  }

  private render(): void {
    renderFields(this.root, this.view());
    this.syncSubmit();
    this.wire();
  }

  private view(): FormView {
    return {
      agents: this.agents,
      selectedAgent: this.selectedAgent,
      selectedModel: this.selectedModel,
      modelIsCustom: this.modelIsCustom,
      selectedReviewAgent: this.selectedReviewAgent,
      reviewAgentAvailable: this.reviewAgentAvailable,
      reviewAgentDetail: this.reviewAgentDetail,
    };
  }

  private syncSubmit(): void {
    const button = this.root.querySelector<HTMLButtonElement>(
      'button[type="submit"]',
    );
    if (button !== null) {
      button.disabled = this.submitting || !this.canSubmit();
    }
  }

  private canSubmit(): boolean {
    const textarea = this.root.querySelector<HTMLTextAreaElement>(
      'textarea[name="prompt"]',
    );
    const prompt = textarea?.value.trim() ?? "";
    if (prompt.length === 0) {
      return false;
    }
    if (
      this.selectedReviewAgent === "pr-agent" &&
      this.reviewAgentAvailable !== true
    ) {
      return false;
    }
    return true;
  }

  private wire(): void {
    wireForm(this.root, {
      render: () => {
        this.render();
      },
      syncSubmit: () => {
        this.syncSubmit();
      },
      submit: (form) => this.submit(form),
      loadPromptFile: (file) => this.loadPromptFile(file),
      agentChanged: (name) => {
        this.applyAgent(name);
      },
      modelChanged: (value) => {
        this.applyModel(value);
      },
      reviewAgentChanged: (value) => {
        this.selectedReviewAgent = value;
        this.render();
      },
    });
  }

  private applyAgent(name: string): void {
    this.selectedAgent = name;
    const entry = this.agents.find((agent) => agent.name === name);
    this.selectedModel = entry?.defaultModel ?? "";
    this.modelIsCustom = false;
    this.render();
  }

  private applyModel(value: string): void {
    if (value === "__custom__") {
      this.modelIsCustom = true;
    } else {
      this.modelIsCustom = false;
      this.selectedModel = value;
    }
    this.render();
  }

  private async loadPromptFile(file: File): Promise<void> {
    try {
      const text = await file.text();
      const current = this.root.querySelector<HTMLTextAreaElement>(
        'textarea[name="prompt"]',
      );
      if (current !== null) {
        current.value = text;
        this.syncSubmit();
      }
    } catch {
      // Keep the current prompt when the file cannot be read.
    }
  }

  private async submit(form: HTMLFormElement): Promise<void> {
    if (this.submitting || !this.canSubmit()) {
      return;
    }
    const payload = launchPayload(form, this.cwd);
    this.submitting = true;
    this.launchSucceeded = false;
    showLaunchParameters(this.root, payload, this.workspace);
    try {
      this.launchSucceeded = await runLaunch(this.root, payload);
    } finally {
      this.submitting = false;
      this.syncSubmit();
    }
    if (this.launchSucceeded) {
      this.dispatchEvent(
        new Event("orchestrate-submitted", { bubbles: true, composed: true }),
      );
    }
  }
}

export const defineOrchestrateForm = (): void => {
  if (!customElements.get("orchestrate-form")) {
    customElements.define("orchestrate-form", OrchestrateForm);
  }
};
