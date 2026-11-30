import { statusIconStyles } from "../dashboard-icons.js";

export const overviewStyles = `
  ${statusIconStyles}
  * { box-sizing: border-box; }
  :host { display: block; }
  :host([hidden]) { display: none; }
  .panel { border-radius: 14px; background: var(--bg-elev); }
  .head, .deliverables, .agent-phases { padding: clamp(16px, 2.4vw, 26px); }
  .title-row {
    display: flex; align-items: baseline; justify-content: space-between; gap: 12px;
    margin-block: 1px 10px;
  }
  .display-id { color: var(--fg-muted); font: 12px var(--mono); }
  .title-state { display: flex; flex-wrap: wrap; justify-content: end; align-items: center; gap: 5px; }
  .archived-label {
    border-radius: 999px; color: var(--fg-muted); background: var(--bg);
    padding: 2px 8px; font-size: 11px; white-space: nowrap;
  }
  h2 { margin: 0; font-size: 19px; letter-spacing: -.025em; overflow-wrap: anywhere; }
  h3 { margin: 0; font-size: 15px; }
  .agent-phases:empty { display: none; }
  .agent-phases h3 { margin-bottom: 8px; }
  .agent-phases summary, .task-brief summary { cursor: pointer; padding: 5px 0; }
  .agent-phases ul { padding-left: 24px; margin: 0 0 8px; list-style: none; }
  .agent-phases li, .task-brief p { margin: 3px 0; color: var(--fg-muted); }
  .agent-phases .hp-icon { width: 15px; height: 15px; margin-inline-end: 5px; vertical-align: middle; }
  .agent-phases [data-icon="failed"] { color: var(--danger); }
  .agent-phases [data-icon="running"] { color: var(--running, var(--accent)); }
  .agent-phases [data-icon="completed"] { color: var(--success); }
  .task-brief { grid-column: 1 / -1; font-size: 12px; }
  .task-brief p { white-space: pre-wrap; overflow-wrap: anywhere; }
  .facts, .outcomes { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px 16px; }
  .facts { margin: 24px 0 0; }
  .facts dt, .outcomes dt { color: var(--fg-muted); font-size: 11px; margin-bottom: 3px; }
  dd { margin: 0; font-size: 13px; overflow-wrap: anywhere; }
  .global-phases { display: flex; flex-wrap: wrap; gap: 6px 16px; margin-top: 14px; }
  .history {
    display: grid; gap: 8px;
  }
  .history-row, .tags, .tag-form { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  .history-row { justify-content: space-between; gap: 8px 16px; }
  .tags { min-width: 0; }
  .tag-label { color: var(--fg-muted); font-size: 12px; margin-right: 2px; }
  .tag {
    display: inline-flex; align-items: center; gap: 4px; padding: 2px 7px;
    max-width: 100%; overflow-wrap: anywhere;
    color: var(--fg); background: var(--bg); border-radius: 999px; font-size: 12px;
  }
  .tag button { color: var(--fg-muted); text-decoration: none; padding: 0 3px; }
  .tag-form input, .history button.control {
    color: var(--fg); background: var(--bg); border: 0;
    border-radius: 7px; font: inherit; font-size: 12px; text-decoration: none; padding: 5px 8px;
  }
  .history button.add-tag, .history button.archive { color: var(--fg-muted); }
  .history button.archive:hover, .history button.add-tag:hover { color: var(--fg); }
  .tag-form input { flex: 0 1 220px; min-width: 100px; }
  .history button.control:enabled:hover { background: var(--hover); }
  .history button:disabled { opacity: .6; cursor: wait; }
  .history-error { color: var(--danger); font-size: 12px; margin: 0; }
  [hidden] { display: none !important; }
  .section-heading { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin-bottom: 10px; }
  .count, .empty { color: var(--fg-muted); font-size: 12px; }
  .tasks { display: grid; gap: 6px; }
  .task {
    display: grid; grid-template-columns: minmax(0, 1.1fr) minmax(0, 2fr); gap: 10px 16px;
    padding: 13px 14px; border-radius: var(--radius); background: var(--bg);
  }
  .task.needs-attention { background: color-mix(in srgb, var(--danger) 5%, var(--bg)); }
  .task h4 { margin: 0; font-size: 14px; overflow-wrap: anywhere; }
  .task-status { color: var(--fg-muted); font-size: 12px; margin-block: 3px 0; }
  .outcomes { margin: 0; }
  .attention { color: var(--danger); }
  .note { grid-column: 1 / -1; margin: 0; font-size: 12px; overflow-wrap: anywhere; }
  .head .note { margin-top: 12px; }
  .task .note {
    display: flex; align-items: baseline; justify-content: space-between; gap: 6px 16px; flex-wrap: wrap;
  }
  progress {
    display: block; width: min(100%, 140px); height: 5px; margin-top: 7px;
    appearance: none; border: 0; border-radius: 99px; background: var(--bg-strong); overflow: hidden;
  }
  progress::-webkit-progress-bar { background: var(--bg-strong); }
  progress::-webkit-progress-value { background: var(--success); border-radius: 99px; }
  progress::-moz-progress-bar { background: var(--success); border-radius: 99px; }
  button {
    color: var(--accent); text-decoration: underline; text-underline-offset: 2px; text-align: start;
    border: 0; background: none; font: inherit; cursor: pointer; padding: 0;
  }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  @media (max-width: 1160px) {
    .task { grid-template-columns: minmax(0, 1fr); }
  }
  @media (max-width: 480px) {
    .facts, .outcomes { gap: 9px; }
    dd { font-size: 12px; }
  }
`;

export const overviewTemplate = `<style>${overviewStyles}</style>
      <div class="title-row"></div>
      <section class="panel" aria-label="Orchestration overview">
        <header class="head">
        <section class="history" aria-label="Tags and archive">
          <div class="history-row">
            <div class="tags"><span class="tag-label">Tags</span><span class="tags tag-values"></span>
              <button class="control add-tag" type="button" aria-expanded="false">+ Add tag</button>
            </div>
            <button class="control archive" type="button">Archive</button>
          </div>
          <form class="tag-form" hidden>
            <input aria-label="New tag" placeholder="Type a tag" required>
            <button class="control" type="submit">Add</button>
            <button class="control cancel-tag" type="button">Cancel</button>
          </form>
          <p class="history-error" role="alert" hidden></p>
        </section>
          <div class="facts-panel"></div>
        </header>
        <div class="deliverables"></div>
        <div class="agent-phases"></div>
      </section>`;
