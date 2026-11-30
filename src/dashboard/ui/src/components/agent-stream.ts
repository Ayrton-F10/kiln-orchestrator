import { mustQuery } from "../dom.js";
import { renderReviewText, reviewTextStyles } from "../review-text.js";
import type { StreamEvent } from "../types.js";

const styles = `
  * { box-sizing: border-box; }
  :host { display: block; min-width: 0; }
  .header { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; padding: 14px 20px; }
  .heading { font-size: 14px; margin: 0; }
  .filters { display: flex; align-items: center; gap: 12px; }
  .count, .empty { color: var(--fg-muted); font-size: 12px; }
  select {
    color: var(--fg); background: var(--bg); border: 0;
    border-radius: 7px; font: inherit; font-size: 12px; padding: 5px 8px;
  }
  .stream { display: grid; gap: 4px; padding: 0 20px 14px; }
  .event {
    display: grid; grid-template-columns: 126px minmax(0, 1fr); gap: 8px 16px;
    padding: 12px; border-radius: 8px; background: var(--bg);
  }
  .meta { display: flex; flex-direction: column; gap: 2px; color: var(--fg-muted); font-size: 11px; }
  .timestamp { font-family: var(--mono); }
  .kind { color: var(--accent); font-weight: 600; }
  .raw .kind { color: var(--fg-muted); }
  .message { font-size: 13px; line-height: 1.6; overflow-wrap: anywhere; white-space: pre-wrap; }
  .raw .message, .toolCall .message { font-family: var(--mono); font-size: 12px; }
  .empty { margin: 0; padding-block: 24px; }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  ${reviewTextStyles}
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

const emptyMessage = (eventCount: number, mode: string): string => {
  if (eventCount === 0) {
    return "No events recorded for this run.";
  }
  return mode === "activity"
    ? "No parsed activity. Choose Raw output to inspect the log."
    : "No events match this filter.";
};

export class AgentStream extends HTMLElement {
  private readonly root: ShadowRoot;
  private readonly filter: HTMLSelectElement;
  private readonly stream: HTMLElement;
  private readonly count: HTMLElement;
  private _events: StreamEvent[] = [];
  private rendered: StreamEvent[] = [];
  private renderedMode = "";
  private formattedReview = false;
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
    this.filter = mustQuery(this.root, "select", HTMLSelectElement);
    this.stream = mustQuery(this.root, ".stream", HTMLElement);
    this.count = mustQuery(this.root, ".count", HTMLElement);
    this.filter.addEventListener("change", () => {
      this.render();
    });
  }

  get events(): StreamEvent[] {
    return this._events;
  }

  set events(events: StreamEvent[]) {
    this._events = events;
    this.render();
  }

  get formatReview(): boolean {
    return this.formattedReview;
  }

  set formatReview(value: boolean) {
    if (this.formattedReview === value) {
      return;
    }
    this.formattedReview = value;
    this.renderedMode = "";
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
    ) {
      return;
    }
    this.renderedMode = mode;
    this.hadEvents = this._events.length > 0;
    this.rendered = visible;
    this.count.textContent = `${visible.length} ${visible.length === 1 ? "event" : "events"}`;
    if (visible.length === 0) {
      const empty = document.createElement("p");
      empty.className = "empty";
      empty.textContent = emptyMessage(this._events.length, mode);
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
    if (event.type === "raw" || event.type === "toolCall") {
      row.classList.add(event.type);
    }
    row.innerHTML =
      '<div class="meta"><span class="kind"></span><time class="timestamp"></time><span class="iteration"></span></div><div class="message"></div>';
    mustQuery(row, ".kind", HTMLElement).textContent =
      labels[event.type] ?? event.type.replaceAll("_", " ");
    const time = mustQuery(row, "time", HTMLTimeElement);
    time.dateTime = event.timestamp;
    const date = new Date(event.timestamp);
    time.textContent = Number.isFinite(date.getTime())
      ? formatTime.format(date)
      : "—";
    mustQuery(row, ".iteration", HTMLElement).textContent =
      `Iteration ${event.iteration}`;
    const message = mustQuery(row, ".message", HTMLElement);
    const text =
      event.line ??
      event.message ??
      [event.name, event.formattedArgs].filter(Boolean).join("\n");
    if (this.formattedReview && event.type === "text") {
      message.append(renderReviewText(text));
    } else {
      message.textContent = text;
    }
    return row;
  }
}

export const defineAgentStream = (): void => {
  if (!customElements.get("agent-stream")) {
    customElements.define("agent-stream", AgentStream);
  }
};
