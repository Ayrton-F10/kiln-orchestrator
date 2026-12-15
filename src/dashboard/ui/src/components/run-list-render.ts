import { icon } from "../dashboard-icons.js";
import { mustQuery } from "../dom.js";
import type { GroupedRuns, OrchestrationGroupModel } from "../group-runs.js";
import type { DashboardRun } from "../types.js";
import {
  countText,
  emptyMessage,
  groupItemsByStatus,
  isRunStatus,
  statusEntries,
} from "./run-list-view.js";
import type { ListItem, RunListModel } from "./run-list-view.js";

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

interface OrchestrationCardElement extends HTMLElement {
  group: OrchestrationGroupModel | null;
  selectedRunId: string | null;
  overviewActive: boolean;
}

interface RunCardElement extends HTMLElement {
  run: DashboardRun | null;
  active: boolean;
  abortPending: boolean;
}

const isOrchestrationCard = (
  element: HTMLElement,
): element is OrchestrationCardElement =>
  element.localName === "orchestration-card";

const isRunCard = (element: HTMLElement): element is RunCardElement =>
  element.localName === "run-card";

/** Cards already in the DOM, keyed by the identity they keep across renders. */
export const existingCards = (root: ParentNode): Map<string, HTMLElement> => {
  const cards = new Map<string, HTMLElement>();
  for (const entry of root.querySelectorAll<HTMLElement>("[data-key]")) {
    const { key } = entry.dataset;
    if (key !== undefined) {
      cards.set(key, entry);
    }
  }
  return cards;
};

export interface RenderItemsInput {
  readonly list: HTMLElement;
  readonly items: readonly ListItem[];
  readonly existing: Map<string, HTMLElement>;
  readonly selectedRunId: string | null;
  readonly selectedOrchestrationId: string | null;
  readonly abortingRunIds: ReadonlySet<string>;
  readonly compact: boolean;
}
const createCard = (item: ListItem, input: RenderItemsInput): HTMLElement => {
  const entry = document.createElement(
    item.kind === "orchestration" ? "orchestration-card" : "run-card",
  );
  entry.dataset.key = item.key;
  entry.toggleAttribute("compact", input.compact);
  return entry;
};
const showItem = (
  entry: HTMLElement,
  item: ListItem,
  input: RenderItemsInput,
): void => {
  if (item.kind === "orchestration") {
    if (isOrchestrationCard(entry)) {
      entry.group = item.group;
      entry.selectedRunId = input.selectedRunId;
      entry.overviewActive =
        item.group.orchestrationId === input.selectedOrchestrationId;
    }
    return;
  }
  if (isRunCard(entry)) {
    entry.run = item.run;
    entry.active = item.run.runId === input.selectedRunId;
    entry.abortPending = input.abortingRunIds.has(item.run.runId);
  }
};

const placeCard = (
  list: HTMLElement,
  entry: HTMLElement,
  position: number,
): void => {
  const current = list.children[position] ?? null;
  if (current === null) {
    list.append(entry);
  } else if (current !== entry) {
    current.before(entry);
  }
};

/** Keep card state when grouping changes or the server sends a new snapshot. */
export const renderItems = (input: RenderItemsInput): void => {
  let position = 0;
  for (const item of input.items) {
    const entry = input.existing.get(item.key) ?? createCard(item, input);
    input.existing.delete(item.key);
    showItem(entry, item, input);
    placeCard(input.list, entry, position);
    position += 1;
  }
};

export interface RenderHeaderInput {
  readonly root: ShadowRoot;
  readonly model: RunListModel;
  readonly grouped: GroupedRuns;
  readonly loading: boolean;
  readonly showArchived: boolean;
}

export const renderHeader = (input: RenderHeaderInput): void => {
  const archivedCount = input.grouped.orchestrations.filter(
    (group) => group.history?.archived === true,
  ).length;
  const activeCount =
    input.grouped.orchestrations.length +
    input.grouped.standalone.length -
    archivedCount;
  const active = mustQuery(input.root, ".active-filter", HTMLButtonElement);
  const archive = mustQuery(input.root, ".archive-filter", HTMLButtonElement);
  const count = mustQuery(input.root, ".count", HTMLElement);
  const empty = mustQuery(input.root, ".empty", HTMLElement);
  active.setAttribute("aria-pressed", String(!input.showArchived));
  archive.setAttribute("aria-pressed", String(input.showArchived));
  mustQuery(active, ".view-count", HTMLElement).textContent = input.loading
    ? ""
    : String(activeCount);
  mustQuery(archive, ".view-count", HTMLElement).textContent = input.loading
    ? ""
    : String(archivedCount);
  count.textContent = countText(
    input.loading,
    input.model.items.length,
    input.model.total,
  );
  empty.hidden = input.model.items.length > 0;
  empty.textContent = emptyMessage({
    loading: input.loading,
    total: input.model.total,
    showArchived: input.showArchived,
  });
};

export interface RenderSectionsInput {
  readonly root: ShadowRoot;
  readonly items: readonly ListItem[];
  readonly existing: Map<string, HTMLElement>;
  readonly groupByStatus: boolean;
  readonly selectedRunId: string | null;
  readonly selectedOrchestrationId: string | null;
  readonly abortingRunIds: ReadonlySet<string>;
  readonly compact: boolean;
}

const itemsInput = (
  input: RenderSectionsInput,
  list: HTMLElement,
  items: readonly ListItem[],
): RenderItemsInput => ({
  list,
  items,
  existing: input.existing,
  selectedRunId: input.selectedRunId,
  selectedOrchestrationId: input.selectedOrchestrationId,
  abortingRunIds: input.abortingRunIds,
  compact: input.compact,
});

export const renderSections = (input: RenderSectionsInput): void => {
  const flat = mustQuery(input.root, ".flat", HTMLElement);
  flat.hidden = input.groupByStatus;
  const sections = input.root.querySelectorAll<HTMLDetailsElement>(
    "details[data-group]",
  );
  if (!input.groupByStatus) {
    for (const section of sections) {
      section.hidden = true;
    }
    renderItems(itemsInput(input, flat, input.items));
    return;
  }
  const byStatus = groupItemsByStatus(input.items);
  for (const section of sections) {
    const status = section.dataset.group;
    const group = isRunStatus(status) ? (byStatus.get(status) ?? []) : [];
    section.hidden = group.length === 0;
    mustQuery(section, ".count", HTMLElement).textContent = String(
      group.length,
    );
    renderItems(
      itemsInput(input, mustQuery(section, ".list", HTMLElement), group),
    );
  }
};
