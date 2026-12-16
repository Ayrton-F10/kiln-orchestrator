import { mustQuery } from "../dom.js";
import type { GroupedRuns, OrchestrationGroupModel } from "../group-runs.js";
import type { DashboardRun } from "../types.js";
import {
  countText,
  emptyMessage,
  groupItemsByStatus,
  isRunStatus,
} from "./run-list-view.js";
import type { ListItem, RunListModel } from "./run-list-view.js";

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
