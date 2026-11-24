import type { RunStatus } from "../types.js";
import { sampleDisplayId } from "./fixtures.js";
import type { HistoryEntry, Workspace } from "./fixtures.js";
import { icon, statusBadge } from "../dashboard-icons.js";
import { displayDate, escapeRunText, tags } from "./views.js";

const statuses: readonly RunStatus[] = [
  "running",
  "failed",
  "queued",
  "completed",
  "aborted",
];

const runRow = (entry: HistoryEntry, displayId: string): string => `
  <li>
    <button type="button" class="hp-row" data-row="${entry.id}">
      ${icon(entry.status)}
      <span class="hp-row-content">
        <code class="hp-display-id">${displayId}</code>
        <strong>${escapeRunText(entry.title)}</strong>
        ${tags(entry.tags)}
      </span>
      ${displayDate(entry.date)}
    </button>
  </li>`;

export const renderRunGroups = (
  container: HTMLElement,
  matching: readonly HistoryEntry[],
  workspace: Workspace,
): void => {
  const previous = new Map(
    Array.from(
      container.querySelectorAll<HTMLDetailsElement>("[data-status-group]"),
      (group) => [group.dataset.statusGroup, group.open],
    ),
  );
  const groups = statuses.flatMap((status) => {
    const entries = matching.filter((entry) => entry.status === status);
    if (entries.length === 0) {
      return [];
    }
    const open = previous.get(status) ?? true;
    return [
      `<details class="hp-run-group" data-status-group="${status}"${open ? " open" : ""}>
      <summary>${statusBadge(status)} <span class="hp-count">${entries.length}</span></summary>
      <ul>${entries.map((entry) => runRow(entry, sampleDisplayId(workspace, entry))).join("")}</ul>
    </details>`,
    ];
  });
  container.innerHTML = `
    <p class="hp-visually-hidden" role="status">${matching.length} ${matching.length === 1 ? "run" : "runs"}</p>
    ${groups.join("") || '<p class="hp-empty">No runs match these filters.</p>'}`;
};
