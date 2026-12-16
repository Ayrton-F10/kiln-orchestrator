import { icon } from "../dashboard-icons.js";
import { statusEntries } from "./run-list-view.js";

const styles = `
  * { box-sizing: border-box; }
  :host { display: block; min-width: 0; }
  .heading { font-size: 19px; letter-spacing: -.025em; margin: 0; }
  .header { display: flex; align-items: center; gap: 10px; margin-block: 1px 10px; }
  .header .count { margin-inline-start: auto; }
  .count, .empty { color: var(--fg-muted); font-size: 12px; }
  .views { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 3px; background: var(--bg-elev); border-radius: 10px; padding: 3px; margin-bottom: 10px; }
  .views button { display: flex; align-items: center; justify-content: center; gap: 7px; color: var(--fg-muted); border: 0; background: none; font-weight: 600; outline-offset: -2px; border-radius: 7px; padding: 5px 7px; }
  .views .view-count { min-width: 19px; padding-inline: 4px; border-radius: 99px; text-align: center; background: var(--bg); color: var(--fg-muted); font-size: 10px; font-variant-numeric: tabular-nums; }
  .toolbar { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; }
  .statuses { display: flex; flex-wrap: wrap; gap: 6px; margin-block: 8px; }
  input, button { width: 100%; min-width: 0; color: var(--fg); background: var(--bg-elev); border: 0; border-radius: 8px; padding: 7px 9px; font: inherit; font-size: 12px; }
  .tag-filter { margin: 0 0 10px; }
  .tag-trigger { display: inline-flex; align-items: center; gap: 7px; min-width: 0; max-width: 100%; padding: 5px 8px; list-style: none; cursor: pointer; color: var(--fg); background: var(--bg-elev); border-radius: 7px; font-size: 12px; }
  .tag-trigger::-webkit-details-marker { display: none; }
  .tag-filter[open] .tag-chevron { rotate: 180deg; }
  .tag-selection { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tag-options { display: grid; gap: 2px; padding: 4px; margin-top: 5px; max-height: 175px; overflow: auto; scrollbar-width: thin; background: var(--bg-elev); border-radius: 8px; }
  .tag-options button { display: flex; gap: 8px; align-items: center; justify-content: space-between; border-radius: 5px; text-align: start; white-space: normal; overflow-wrap: anywhere; border: 0; background: transparent; padding: 4px 7px; }
  .tag-options button:focus-visible { outline-offset: -2px; }
  button { width: auto; cursor: pointer; white-space: nowrap; }
  button:hover, .tag-trigger:hover { background: var(--hover); }
  button[aria-pressed="true"], .tag-trigger[data-active] { color: var(--accent); background: var(--selected); }
  .status { display: inline-flex; align-items: center; gap: 6px; border-radius: 999px; padding: 3px 8px; }
  .running { --status-color: var(--accent); }
  .completed { --status-color: var(--success); }
  .failed { --status-color: var(--danger); }
  .aborted { --status-color: var(--warn); }
  .dot { display: inline-block; width: 6px; height: 6px; border-radius: 50%; background: var(--status-color, var(--fg-muted)); }
  input::placeholder { color: var(--fg-muted); }
  .list { display: grid; gap: 8px; min-width: 0; }
  .empty { margin: 0; padding: 16px; background: var(--bg-elev); border-radius: var(--radius); }
  details[data-group] { margin-bottom: 8px; }
  details[data-group] > summary { --tint: var(--status-color, var(--fg-muted)); cursor: pointer; color: var(--fg); font-size: 13px; padding: 7px 10px; border-radius: 8px; background: color-mix(in srgb, var(--tint) 12%, var(--bg-elev)); }
  details[data-group] > summary:hover { background: color-mix(in srgb, var(--tint) 20%, var(--bg-elev)); }
  details[data-group] > summary::marker { color: var(--tint); }
  summary .dot { margin-inline: 4px 6px; vertical-align: 2px; }
  summary .count { float: inline-end; font-variant-numeric: tabular-nums; }
  details .list { margin-top: 7px; }
  .filter-controls > summary { display: none; }
  .hp-icon { width: 16px; height: 16px; vertical-align: middle; margin-inline: 4px 7px; }
  [data-icon="running"] { color: var(--running, var(--accent)); }
  [data-icon="failed"] { color: var(--danger); }
  [data-icon="completed"] { color: var(--success); }
  [data-icon="aborted"] { color: var(--warn); }
  [data-icon="queued"] { color: var(--fg-muted); }
  :host([pane]) .header, :host([pane]) .views, :host([pane]) .toolbar input, :host([pane]) .tag-trigger { display: none; }
  :host([pane]) .filter-controls { margin-bottom: 10px; }
  :host([pane]) .filter-controls > summary { display: list-item; cursor: pointer; color: var(--fg-muted); font-size: 12px; padding-block: 3px; }
  :host([pane]) .filter-controls .toolbar { display: block; margin-block-start: 5px; }
  :host([pane]) .tag-options { display: flex; flex-wrap: wrap; padding: 0; max-height: none; background: transparent; }
  :host([pane]) .tag-options button { border-radius: 999px; background: var(--bg-elev); padding: 4px 10px; }
  :host([pane]) .tag-options button[aria-pressed="true"] { color: var(--fg); background: var(--selected); }
  :host([pane]) details[data-group] > summary { background: var(--bg-elev); }
  :host([pane]) details[data-group] > summary:hover { background: var(--hover); }
  :host([pane]) details[data-group] > summary::marker { color: var(--fg-muted); }
  :host([pane]) summary .count { float: none; margin-inline-start: 8px; }
  :host([pane]) .list { gap: 1px; }
  [hidden] { display: none; }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
`;
/** The list's shadow-DOM content: header, filters and one section per status. */
export const RUN_LIST_MARKUP = `<style>${styles}</style>
  <div class="header"><h2 class="heading">Run history</h2><span class="count"></span><slot name="new-run"></slot></div>
  <div class="views" role="group" aria-label="Run history view">
    <button class="active-filter" type="button" aria-pressed="true">History <span class="view-count" aria-hidden="true"></span></button>
    <button class="archive-filter" type="button" aria-pressed="false">Archived <span class="view-count" aria-hidden="true"></span></button>
  </div>
  <details class="filter-controls" open><summary>Filters</summary>
  <div class="toolbar">
    <input type="search" aria-label="Search run history" placeholder="Search runs…">
    <button class="group-toggle" type="button" aria-pressed="false">Group by status</button>
  </div>
  <div class="statuses" role="group" aria-label="Filter by status">
    <button class="status" type="button" data-status="" aria-pressed="true">Any status</button>
    ${statusEntries
      .map(
        ([status, label]) => `
      <button class="status" type="button" data-status="${status}" aria-pressed="false">
        <span class="dot ${status}" aria-hidden="true"></span>${label}
      </button>`,
      )
      .join("")}
  </div>
  </details>
  <details class="tag-filter" hidden>
    <summary class="tag-trigger" aria-label="Filter by tag">
      <span class="tag-selection">All tags</span><span class="tag-chevron" aria-hidden="true">⌄</span>
    </summary>
    <div class="tag-options" role="group" aria-label="Available tags"></div>
  </details>
  <p class="empty" role="status"></p>
  <div class="list flat"></div>
  ${statusEntries
    .map(
      ([status, label]) => `
    <details data-group="${status}" open hidden>
      <summary class="${status}">${icon(status)}${label}<span class="count"></span></summary>
      <div class="list"></div>
    </details>`,
    )
    .join("")}`;
