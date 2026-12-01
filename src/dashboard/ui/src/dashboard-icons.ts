import type { RunStatus } from "./types.js";

const shapes = {
  history:
    '<rect x="3" y="4" width="14" height="12" rx="2"/><path d="M6 8h8M6 12h5"/>',
  archived: '<path d="M4 8v8h12V8M3 4h14v4H3zM8 11h4"/>',
  issues:
    '<path d="M7 6.5h9M7 10h9M7 13.5h6"/><path d="M3.5 6.5h.01M3.5 10h.01M3.5 13.5h.01"/>',
  settings:
    '<path d="M3 5h14M3 10h14M3 15h14"/><circle cx="7" cy="5" r="2"/><circle cx="13" cy="10" r="2"/><circle cx="9" cy="15" r="2"/>',
  search: '<circle cx="9" cy="9" r="4.5"/><path d="m12.5 12.5 3.5 3.5"/>',
  plus: '<path d="M10 4v12M4 10h12"/>',
  play: '<path d="M7.5 5.5v9l7-4.5z"/>',
  queued: '<circle cx="10" cy="10" r="7"/><path d="M10 6v4l2.5 1.5"/>',
  running: '<circle cx="10" cy="10" r="7"/><path d="M8.5 7v6l4.5-3z"/>',
  completed: '<circle cx="10" cy="10" r="7"/><path d="m7 10 2 2 4-4"/>',
  failed: '<circle cx="10" cy="10" r="7"/><path d="M10 6.5v4m0 3h.01"/>',
  aborted:
    '<circle cx="10" cy="10" r="7"/><rect x="8" y="8" width="4" height="4" rx=".4"/>',
};

export const icon = (name: keyof typeof shapes): string =>
  `<svg class="hp-icon" data-icon="${name}" aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${shapes[name]}</svg>`;

export const statusLabels: Record<RunStatus, string> = {
  queued: "Queued",
  running: "Running",
  completed: "Completed",
  failed: "Failed",
  aborted: "Aborted",
};

export const statusBadge = (status: RunStatus): string =>
  `<span class="hp-status">${icon(status)}${statusLabels[status]}</span>`;

export const statusIconStyles = `
  .hp-status { display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; color: var(--fg-muted); font-size: 12px; }
  .hp-icon { width: 16px; height: 16px; }
  [data-icon="running"] { color: var(--running, var(--accent)); }
  [data-icon="failed"] { color: var(--danger); }
  [data-icon="completed"] { color: var(--success); }
  [data-icon="aborted"] { color: var(--warn); }
`;
