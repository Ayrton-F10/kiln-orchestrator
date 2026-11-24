import type { StreamEvent } from "../types.js";

const styles = `
  * { box-sizing: border-box; }
  :host { display: block; min-width: 0; }
  .header { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; padding: 14px 20px; border-bottom: 1px solid var(--border); }
  .heading { font-size: 14px; margin: 0; }
  .filters { display: flex; align-items: center; gap: 12px; }
  .count, .empty { color: var(--fg-muted); font-size: 12px; }
  select {
    color: var(--fg); background: var(--bg); border: 1px solid var(--border);
    border-radius: 7px; font: inherit; font-size: 12px; padding: 5px 8px;
  }
  .stream { padding-inline: 20px; }
  .event { display: grid; grid-template-columns: 126px minmax(0, 1fr); gap: 8px 16px; padding-block: 14px; }
  .event + .event { border-top: 1px solid var(--border); }
  .meta { display: flex; flex-direction: column; gap: 2px; color: var(--fg-muted); font-size: 11px; }
  .timestamp { font-family: var(--mono); }
  .kind { color: var(--accent); font-weight: 600; }
  .raw .kind { color: var(--fg-muted); }
  .message { font-size: 13px; line-height: 1.6; overflow-wrap: anywhere; white-space: pre-wrap; }
  .raw .message, .toolCall .message { font-family: var(--mono); font-size: 12px; }
  .empty { margin: 0; padding-block: 24px; }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  @media (max-width: 580px) {
    .event { grid-template-columns: 1fr; gap: 5px; }
    .meta { flex-direction: row; flex-wrap: wrap; gap: 8px; }
  }
`;

const labels: Record<string, string> = {
  text: "Agent message",
  toolCall: "Tool call",
  raw: "Raw output",
};

const formatTime = new Intl.DateTimeFormat(undefined, { timeStyle: "medium" });

export class AgentStream extends HTMLElement {
  private readonly root: ShadowRoot;
  private readonly filter: HTMLSelectElement;
  private readonly stream: HTMLElement;
  private readonly count: HTMLElement;
  private _events: StreamEvent[] = [];
  private rendered: StreamEvent[] = [];
  private renderedMode = "";
  private hadEvents = false;

  constructor() {
    super();
    this.root = this.attachShadow({ mode: "open" });
    this.root.innerHTML = `<style>${styles}</style>
      <div class="header">
        <h3 class="heading">Agent activity</h3>
        <div class="filters">
          <span class="count"></span>
          <select aria-label="Filter agent activity">
            <option value="activity">Activity</option>
            <option value="text">Messages</option>
            <option value="toolCall">Tool calls</option>
            <option value="raw">Raw output</option>
          </select>
        </div>
      </div>
      <div class="stream"></div>`;
    this.filter = this.root.querySelector("select")!;
    this.stream = this.root.querySelector(".stream")!;
    this.count = this.root.querySelector(".count")!;
    this.filter.addEventListener("change", () => this.render());
  }

  get events(): StreamEvent[] {
    return this._events;
  }

  set events(events: StreamEvent[]) {
    this._events = events;
    this.render();
  }

  private render(): void {
    const mode = this.filter.value;
    const visible = this._events.filter((event) =>
      mode === "activity" ? event.type !== "raw" : event.type === mode,
    );
    if (
      mode === this.renderedMode &&
      this.hadEvents === this._events.length > 0 &&
      visible.length === this.rendered.length &&
      visible.every(
        (event, index) =>
          JSON.stringify(event) === JSON.stringify(this.rendered[index]),
      )
    )
      return;
    this.renderedMode = mode;
    this.hadEvents = this._events.length > 0;
    this.rendered = visible;
    this.count.textContent = `${visible.length} ${visible.length === 1 ? "event" : "events"}`;
    if (visible.length === 0) {
      const empty = document.createElement("p");
      empty.className = "empty";
      empty.textContent =
        this._events.length === 0
          ? "No events recorded for this run."
          : mode === "activity"
            ? "No parsed activity. Choose Raw output to inspect the log."
            : "No events match this filter.";
      this.stream.replaceChildren(empty);
      return;
    }
    this.stream.replaceChildren(
      ...visible.map((event) => this.eventRow(event)),
    );
  }

  private eventRow(event: StreamEvent): HTMLElement {
    const row = document.createElement("div");
    row.classList.add("event");
    if (event.type === "raw" || event.type === "toolCall")
      row.classList.add(event.type);
    row.innerHTML =
      '<div class="meta"><span class="kind"></span><time class="timestamp"></time><span class="iteration"></span></div><div class="message"></div>';
    row.querySelector(".kind")!.textContent =
      labels[event.type] ?? event.type.replaceAll("_", " ");
    const time = row.querySelector("time")!;
    time.dateTime = event.timestamp;
    const date = new Date(event.timestamp);
    time.textContent = Number.isFinite(date.getTime())
      ? formatTime.format(date)
      : "—";
    row.querySelector(".iteration")!.textContent =
      `Iteration ${event.iteration}`;
    row.querySelector(".message")!.textContent =
      event.line ??
      event.message ??
      [event.name, event.formattedArgs].filter(Boolean).join("\n");
    return row;
  }
}

export const defineAgentStream = (): void => {
  if (!customElements.get("agent-stream")) {
    customElements.define("agent-stream", AgentStream);
  }
};
