import type { DataSource, ProjectConfig } from "../data-source.js";
import { mustQuery } from "../dom.js";
import type { Workspace } from "./workspace-tabs.js";

const fields = [
  ["projectCode", "Project code"],
  ["agent", "Agent"],
  ["model", "Model"],
  ["sandboxProvider", "Sandbox provider"],
  ["reviewAgent", "Review engine"],
] as const satisfies readonly (readonly [keyof ProjectConfig, string])[];

const styles = `
  :host { display: block; max-width: 760px; }
  [hidden], :host([hidden]) { display: none; }
  h2 { margin: 12px 0 0; font-size: 24px; letter-spacing: -.025em; }
  h2:focus { outline: none; }
  h3 { margin: 0 0 14px; font-size: 15px; }
  p { margin: 0; }
  .workspace { color: var(--fg-muted); margin-top: 4px; overflow-wrap: anywhere; }
  .panel { background: var(--bg-elev); border-radius: var(--radius); margin-top: 20px; padding: 18px; }
  dl { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; margin: 0; }
  dt, .loading { color: var(--fg-muted); }
  dd { margin: 3px 0 0; overflow-wrap: anywhere; }
  .error { color: var(--danger); }
  button {
    border: 0; border-radius: 7px; background: var(--bg-elev); color: var(--accent);
    cursor: pointer; font: inherit; padding: 5px 8px;
  }
  .retry { background: var(--bg); margin-top: 8px; }
  button:hover { background: var(--hover); }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  @media (max-width: 480px) {
    dl { grid-template-columns: 1fr; gap: 12px; }
  }
`;

interface SettingsView {
  readonly loading: HTMLElement;
  readonly failure: HTMLElement;
  readonly defaults: HTMLDListElement;
}

const showLoading = (root: ParentNode): SettingsView => {
  const loading = mustQuery(root, ".loading", HTMLElement);
  const failure = mustQuery(root, ".failure", HTMLElement);
  const defaults = mustQuery(root, "dl", HTMLDListElement);
  loading.hidden = false;
  failure.hidden = true;
  defaults.hidden = true;
  return { loading, failure, defaults };
};

const valueText = (
  key: keyof ProjectConfig,
  value: string | undefined,
): string => {
  if (value !== undefined && value.trim() !== "") {
    return value;
  }
  return key === "projectCode" ? "RUN (default)" : "Uses default";
};

const renderConfig = (
  defaults: HTMLDListElement,
  config: ProjectConfig,
): void => {
  for (const [key] of fields) {
    mustQuery(defaults, `[data-key="${key}"]`, HTMLElement).textContent =
      valueText(key, config[key]);
  }
};

export class ProjectSettings extends HTMLElement {
  private readonly root: ShadowRoot;
  private request: AbortController | undefined;
  private source: Pick<DataSource, "getProjectConfig"> | undefined;

  constructor() {
    super();
    this.root = this.attachShadow({ mode: "open" });
    this.root.innerHTML = `<style>${styles}</style>
      <button class="back" type="button">← Back to runs</button>
      <h2 tabindex="-1">Project settings</h2>
      <p class="workspace"><strong></strong><br><span></span></p>
      <section class="panel" aria-labelledby="defaults-heading">
        <h3 id="defaults-heading">Saved defaults</h3>
        <p class="loading" role="status" hidden>Loading project settings…</p>
        <div class="failure" hidden>
          <p class="error" role="alert">Could not load project settings.</p>
          <button class="retry" type="button">Retry</button>
        </div>
        <dl hidden>${fields.map(([key, label]) => `<div><dt>${label}</dt><dd data-key="${key}"></dd></div>`).join("")}</dl>
      </section>`;
    this.root.querySelector(".back")?.addEventListener("click", () => {
      this.dispatchEvent(new Event("back-to-runs"));
    });
    this.root.querySelector(".retry")?.addEventListener("click", () => {
      this.focusHeading();
      void this.load();
    });
  }

  open(
    workspace: Workspace,
    source: Pick<DataSource, "getProjectConfig">,
  ): void {
    this.source = source;
    mustQuery(this.root, ".workspace strong", HTMLElement).textContent =
      workspace.label;
    mustQuery(this.root, ".workspace span", HTMLElement).textContent =
      workspace.cwd;
    this.hidden = false;
    this.focusHeading();
    void this.load();
  }

  close(): void {
    this.request?.abort();
    this.request = undefined;
    this.source = undefined;
    this.hidden = true;
  }

  private focusHeading(): void {
    this.root.querySelector("h2")?.focus({ preventScroll: true });
  }

  private async load(): Promise<void> {
    if (this.source === undefined) {
      return;
    }
    this.request?.abort();
    const request = new AbortController();
    this.request = request;
    const { loading, failure, defaults } = showLoading(this.root);
    try {
      const config = await this.source.getProjectConfig(request.signal);
      if (request.signal.aborted) {
        return;
      }
      renderConfig(defaults, config);
      defaults.hidden = false;
    } catch {
      if (!request.signal.aborted) {
        failure.hidden = false;
      }
    } finally {
      if (!request.signal.aborted) {
        loading.hidden = true;
        this.request = undefined;
      }
    }
  }
}

export const defineProjectSettings = (): void => {
  if (!customElements.get("project-settings")) {
    customElements.define("project-settings", ProjectSettings);
  }
};
