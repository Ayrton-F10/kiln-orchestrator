import type { StreamEvent } from "../types.js";

const styles = `
  * { box-sizing: border-box; }
  :host { display: block; overflow: auto; }
  .heading { font-size: 12px; text-transform: uppercase; letter-spacing: .1em; color: var(--fg-muted); margin: 0 0 10px; }
  .event { padding: 6px 8px; border-bottom: 1px solid var(--border); }
  .meta { color: var(--fg-muted); font-size: 11px; }
  .message { font-family: var(--mono); font-size: 12px; overflow-wrap: anywhere; white-space: pre-wrap; }
  .empty { color: var(--fg-muted); font-size: 12px; padding: 12px 0; }
`;

const escapeHtml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

export class AgentStream extends HTMLElement {
  private readonly root: ShadowRoot;
  private _events: StreamEvent[] = [];

  constructor() {
    super();
    this.root = this.attachShadow({ mode: "open" });
    this.root.innerHTML = `<style>${styles}</style>
      <h2 class="heading">Agent stream</h2>
      <div class="stream" aria-live="off"></div>`;
  }

  get events(): StreamEvent[] {
    return this._events;
  }

  set events(value: StreamEvent[]) {
    this._events = value;
    this.render();
  }

  private render(): void {
    const stream = this.root.querySelector<HTMLElement>(".stream");
    if (stream === null) return;
    if (this._events.length === 0) {
      stream.innerHTML = '<div class="empty">No stream events yet.</div>';
      return;
    }
    stream.innerHTML = this._events
      .map((event) => {
        const time = new Date(event.timestamp).toLocaleTimeString();
        const message = escapeHtml(event.message ?? event.name ?? event.type);
        return `<div class="event">
          <div class="meta">${escapeHtml(time)} · iteration ${String(event.iteration)} · ${escapeHtml(event.type)}</div>
          <div class="message">${message}</div>
        </div>`;
      })
      .join("");
  }
}

export const defineAgentStream = (): void => {
  if (!customElements.get("agent-stream")) {
    customElements.define("agent-stream", AgentStream);
  }
};
