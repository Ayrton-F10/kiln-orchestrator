import { dashboardApi } from "../dashboard-url.js";
import { isRecord, readJson, stringField } from "../dom.js";

/** One agent advertised by the dashboard API. */
export interface AgentEntry {
  readonly name: string;
  readonly defaultModel: string;
}

/** The persisted form selections the config endpoint reports. */
export interface FormConfig {
  readonly agent?: string;
  readonly model?: string;
  readonly reviewAgent?: string;
}

/** The state the fields markup renders from. */
export interface FormView {
  readonly agents: readonly AgentEntry[];
  readonly selectedAgent: string;
  readonly selectedModel: string;
  readonly modelIsCustom: boolean;
  readonly selectedReviewAgent: string;
  readonly reviewAgentAvailable: boolean | undefined;
  readonly reviewAgentDetail: string;
}

/** The review engine preflight result. */
export interface ReviewAgentResult {
  readonly available: boolean;
  readonly output: string;
}

/** An error body from the launch endpoint. */
export interface LaunchErrorBody {
  readonly error?: string;
  readonly detail?: string;
}

export const styles = `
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

const isAgentEntry = (value: unknown): value is AgentEntry =>
  isRecord(value) &&
  stringField(value, "name") !== undefined &&
  stringField(value, "defaultModel") !== undefined;

const isAgentList = (value: unknown): value is AgentEntry[] =>
  Array.isArray(value) && value.every((entry) => isAgentEntry(entry));

const readAgents = async (response: Response): Promise<AgentEntry[]> => {
  if (!response.ok) {
    return [];
  }
  return readJson(response, isAgentList);
};

const readConfig = async (response: Response): Promise<FormConfig> => {
  if (!response.ok) {
    return {};
  }
  const record = await readJson(response, isRecord);
  return {
    agent: stringField(record, "agent"),
    model: stringField(record, "model"),
    reviewAgent: stringField(record, "reviewAgent"),
  };
};

/** Fetch the agent list and the persisted selections together. */
export const fetchSelections = async (
  query: string,
  signal: AbortSignal,
): Promise<{ agents: AgentEntry[]; config: FormConfig }> => {
  const [agents, config] = await Promise.all([
    fetch(dashboardApi("/api/agents"), { signal }).then(readAgents),
    fetch(dashboardApi(`/api/config${query}`), { signal }).then(readConfig),
  ]);
  return { agents, config };
};

const isReviewAgentPayload = (
  value: unknown,
): value is { available?: boolean; output?: string } =>
  isRecord(value) &&
  (value.available === undefined || typeof value.available === "boolean") &&
  (value.output === undefined || typeof value.output === "string");

/** Run the review engine preflight, or `undefined` when it is unavailable. */
export const fetchReviewAgent = async (
  query: string,
  signal: AbortSignal,
): Promise<ReviewAgentResult | undefined> => {
  const response = await fetch(dashboardApi(`/api/review-agent${query}`), {
    signal,
  });
  if (!response.ok) {
    return undefined;
  }
  const result = await readJson(response, isReviewAgentPayload);
  return { available: result.available !== false, output: result.output ?? "" };
};

const isErrorBody = (value: unknown): value is LaunchErrorBody =>
  isRecord(value) &&
  (value.error === undefined || typeof value.error === "string") &&
  (value.detail === undefined || typeof value.detail === "string");

/** Read an error body, treating a missing or non-JSON body as empty. */
export const readErrorBody = async (
  response: Response,
): Promise<LaunchErrorBody> =>
  readJson(response, isErrorBody).catch(() => ({}));

const esc = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const agentOptionsMarkup = (view: FormView): string =>
  view.agents
    .map(
      (agent) =>
        `<option value="${esc(agent.name)}" ${agent.name === view.selectedAgent ? "selected" : ""}>${esc(agent.name)}</option>`,
    )
    .join("");

const defaultModelOf = (view: FormView): string =>
  view.agents.find((agent) => agent.name === view.selectedAgent)
    ?.defaultModel ?? "";

const modelOptionsMarkup = (view: FormView, defaultModel: string): string => {
  if (defaultModel === "") {
    return `<option value="__custom__" selected>Custom…</option>`;
  }
  return `<option value="${esc(defaultModel)}" ${view.selectedModel === defaultModel ? "selected" : ""}>${esc(defaultModel)} (default)</option>
         <option value="__custom__" ${view.modelIsCustom ? "selected" : ""}>Custom…</option>`;
};

const runFieldsMarkup = (): string => `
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
        </div>`;

const customModelMarkup = (view: FormView): string =>
  view.modelIsCustom
    ? `<label class="custom-model">Custom model
          <input type="text" name="customModel" value="${esc(view.selectedModel)}" placeholder="provider/model-id" />
        </label>`
    : "";

const agentFieldsMarkup = (view: FormView): string => {
  const defaultModel = defaultModelOf(view);
  const agentOptions = agentOptionsMarkup(view);
  const modelOptions = modelOptionsMarkup(view, defaultModel);
  return `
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
        ${customModelMarkup(view)}`;
};

const reviewStatusMarkup = (view: FormView): string => {
  if (view.selectedReviewAgent !== "pr-agent") {
    return "";
  }
  if (view.reviewAgentAvailable === false) {
    return `<div class="status error" role="status">${esc(view.reviewAgentDetail)}</div>`;
  }
  if (view.reviewAgentAvailable === undefined) {
    return '<div class="status" role="status">Checking PR-Agent…</div>';
  }
  return "";
};

const reviewFieldsMarkup = (view: FormView): string => `
        <div class="row">
          <label>Review engine
            <select name="reviewAgent">
              <option value="pr-agent" ${view.selectedReviewAgent === "pr-agent" ? "selected" : ""}>PR-Agent (host)</option>
              <option value="builtin" ${view.selectedReviewAgent === "builtin" ? "selected" : ""}>Built-in</option>
            </select>
          </label>
        </div>
        ${reviewStatusMarkup(view)}`;

const executionFieldsMarkup = (): string => `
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
        </div>`;

/** The complete fields form for the current selections. */
export const fieldsMarkup = (
  view: FormView,
): string => `      <form class="form">${runFieldsMarkup()}
${agentFieldsMarkup(view)}
${reviewFieldsMarkup(view)}
${executionFieldsMarkup()}
      </form>`;
