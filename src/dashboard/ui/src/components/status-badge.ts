import type { RunStatus } from "../types.js";

const RUN_STATUSES: ReadonlySet<string> = new Set([
  "queued",
  "running",
  "completed",
  "failed",
  "aborted",
]);
const isRunStatus = (value: string): value is RunStatus =>
  RUN_STATUSES.has(value);

const statusOf = (raw: string | null): RunStatus =>
  raw !== null && isRunStatus(raw) ? raw : "queued";

const styles = `
  * { box-sizing: border-box; }
  :host { display: inline-flex; }
  .badge {
    font-size: 11px;
    border-radius: 999px;
    padding: 2px 8px;
    background: var(--bg-strong);
    color: var(--fg-muted);
    text-transform: capitalize;
    white-space: nowrap;
  }
  .badge.running { background: var(--accent); color: var(--accent-fg); }
  .badge.completed { background: var(--success); color: var(--bg); }
  .badge.failed { background: var(--danger); color: var(--bg); }
  .badge.aborted { background: var(--warn); color: var(--bg); }
`;

export class StatusBadge extends HTMLElement {
  static observedAttributes = ["status"] as const;

  private readonly root: ShadowRoot;

  constructor() {
    super();
    this.root = this.attachShadow({ mode: "open" });
    this.root.innerHTML = `<style>${styles}</style><span class="badge"></span>`;
  }

  connectedCallback(): void {
    this.render();
  }

  attributeChangedCallback(): void {
    this.render();
  }

  private render(): void {
    const status = statusOf(this.getAttribute("status"));
    const badge = this.root.querySelector<HTMLElement>(".badge");
    if (badge === null) {
      return;
    }
    badge.className = `badge ${status}`;
    badge.textContent = status;
  }
}

export const defineStatusBadge = (): void => {
  if (!customElements.get("status-badge")) {
    customElements.define("status-badge", StatusBadge);
  }
};
