export const ISSUE_LIST_STYLES = `
  * { box-sizing: border-box; }
  :host { display: block; max-width: 980px; }
  [hidden], :host([hidden]) { display: none; }
  button {
    border: 0; border-radius: 7px; background: var(--bg-elev); color: var(--fg);
    cursor: pointer; font: inherit; padding: 6px 10px; font-size: 13px;
  }
  button:hover { background: var(--hover); }
  button:focus-visible, a:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .filter-controls { margin: 0 0 10px; }
  .filter-controls > summary { cursor: pointer; color: var(--fg-muted); font-size: 12px; padding-block: 3px; }
  .filter-controls > summary .summary { float: inline-end; font-variant-numeric: tabular-nums; }
  .toolbar { display: flex; gap: 8px; margin-block-start: 5px; }
  .search { flex: 1 1 auto; min-width: 0; }
  .search input {
    width: 100%; background: var(--bg-elev); color: var(--fg); border: 0;
    border-radius: var(--radius); padding: 8px 10px; font: inherit; font-size: 13px;
  }
  .search input::placeholder { color: var(--fg-muted); }
  .refresh { flex: 0 0 auto; color: var(--accent); }
  .label-filter { display: flex; flex-wrap: wrap; gap: 6px; margin-block: 8px; }
  .label-chip { background: var(--bg); color: var(--fg-muted); }
  .label-chip[aria-pressed="true"] { background: var(--selected); color: var(--fg); }
  .status, .empty { color: var(--fg-muted); font-size: 12px; }
  .empty { margin: 0; padding: 16px; background: var(--bg-elev); border-radius: var(--radius); }
  .failure { display: grid; gap: 8px; justify-items: start; }
  .failure p { color: var(--danger); margin: 0; overflow-wrap: anywhere; }
  .issues { display: grid; gap: 8px; min-width: 0; }
  details[data-group] { margin-bottom: 8px; }
  details[data-group] > summary {
    --tint: var(--status-color, var(--fg-muted));
    cursor: pointer; color: var(--fg); font-size: 13px; padding: 7px 10px;
    border-radius: 8px; background: color-mix(in srgb, var(--tint) 12%, var(--bg-elev));
  }
  details[data-group] > summary:hover { background: color-mix(in srgb, var(--tint) 20%, var(--bg-elev)); }
  details[data-group] > summary::marker { color: var(--tint); }
  .running { --status-color: var(--accent); }
  .completed { --status-color: var(--success); }
  .failed { --status-color: var(--danger); }
  .queued { --status-color: var(--fg-muted); }
  summary .hp-icon { width: 16px; height: 16px; vertical-align: middle; margin-inline: 4px 7px; }
  summary .count { float: inline-end; font-variant-numeric: tabular-nums; color: var(--fg-muted); }
  details .list { margin-top: 7px; display: grid; gap: 1px; list-style: none; padding: 0; }
  .issue { padding: 7px 10px 7px 20px; border-radius: 7px; min-width: 0; }
  .issue:hover { background: var(--hover); }
  .row { display: flex; align-items: center; gap: 8px; flex-wrap: nowrap; min-width: 0; }
  .row-icon { display: inline-flex; color: var(--fg-muted); flex: 0 0 auto; }
  .row-icon .hp-icon { width: 16px; height: 16px; }
  [data-icon="running"] { color: var(--running, var(--accent)); }
  [data-icon="completed"] { color: var(--success); }
  [data-icon="failed"] { color: var(--danger); }
  [data-icon="queued"] { color: var(--fg-muted); }
  .number { color: var(--fg-muted); font: 11px var(--mono); flex: 0 0 auto; }
  .title {
    color: var(--fg); font-weight: 600; text-decoration: none; flex: 1 1 auto;
    min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .title:hover { color: var(--accent); }
  .labels { display: flex; flex: 0 1 auto; gap: 6px; min-width: 0; overflow: hidden; }
  .label {
    flex: 0 0 auto; background: var(--bg); color: var(--fg-muted);
    border-radius: 999px; padding: 2px 8px; font-size: 12px; white-space: nowrap;
  }
  .chip { flex: 0 0 auto; font-size: 12px; padding: 3px 9px; border-radius: 999px; }
  .chip.running { background: color-mix(in srgb, var(--running) 18%, var(--bg)); color: var(--running); }
  .chip.completed { background: color-mix(in srgb, var(--success) 18%, var(--bg)); color: var(--success); }
  .chip.failed { background: color-mix(in srgb, var(--danger) 18%, var(--bg)); color: var(--danger); }
  .sub-issues {
    flex: 0 0 auto; font-size: 12px; color: var(--fg-muted); background: var(--bg);
    border-radius: 999px; padding: 3px 9px; white-space: nowrap;
  }
  .row-date { color: var(--fg-muted); font-size: 12px; flex: 0 0 auto; }
  .orchestrate {
    display: inline-flex; align-items: center; justify-content: center;
    flex: 0 0 auto; padding: 4px; background: transparent; color: var(--accent);
  }
  .orchestrate:hover { background: var(--hover); }
  .orchestrate .hp-icon { width: 16px; height: 16px; }
  .publish-drafts {
    flex: 0 0 auto; font-size: 12px; padding: 3px 9px; border-radius: 999px;
    background: color-mix(in srgb, var(--accent) 16%, var(--bg)); color: var(--accent);
  }
  .publish-drafts:hover { background: color-mix(in srgb, var(--accent) 26%, var(--bg)); }
  .publish-dialog {
    border: 0; border-radius: var(--radius); padding: 0;
    background: var(--bg-elev); color: var(--fg);
    width: min(560px, calc(100vw - 32px));
    box-shadow: 0 24px 64px rgb(0 0 0 / 35%);
  }
  .publish-dialog::backdrop { background: rgb(0 0 0 / 45%); }
  .publish-panel { display: grid; gap: 12px; padding: 18px; }
  .publish-panel h2 { margin: 0; font-size: 16px; }
  .publish-intro { margin: 0; color: var(--fg-muted); font-size: 13px; }
  .publish-list, .publish-results ul {
    list-style: none; margin: 0; padding: 0; display: grid; gap: 4px;
    max-height: 40vh; overflow: auto;
  }
  .publish-draft, .publish-result {
    display: flex; flex-wrap: wrap; gap: 8px; align-items: baseline;
    padding: 6px 8px; border-radius: 7px; background: var(--bg); font-size: 13px;
  }
  .publish-kind, .publish-status {
    flex: 0 0 auto; font-size: 11px; text-transform: uppercase;
    letter-spacing: .04em; color: var(--fg-muted);
  }
  .publish-result.published .publish-status { color: var(--success); }
  .publish-result.failed .publish-status { color: var(--danger); }
  .publish-draft-title, .publish-result-title { flex: 1 1 auto; min-width: 0; }
  .publish-result a { color: var(--accent); }
  .publish-failure {
    flex: 1 1 100%; margin: 0; color: var(--danger); font-size: 12px;
    overflow-wrap: anywhere;
  }
  .publish-error { margin: 0; color: var(--danger); font-size: 13px; overflow-wrap: anywhere; }
  .publish-panel menu { display: flex; justify-content: end; gap: 8px; margin: 0; padding: 0; }
  .publish-close { background: var(--bg); color: var(--fg-muted); }
  .publish-confirm { background: var(--accent); color: var(--accent-fg); }
  .publish-confirm:disabled { opacity: .6; cursor: default; }
`;
