import { mustQuery } from "../dom.js";
import type { GroupedRuns, OrchestrationGroupModel } from "../group-runs.js";
import { orchestrationTitle } from "../orchestration-presentation.js";
import type {
  DashboardRun,
  OrchestrationHistory,
  OrchestrationPlan,
  RunStatus,
} from "../types.js";

const STATUS_LABELS = {
  running: "Running",
  failed: "Failed",
  queued: "Queued",
  completed: "Completed",
  aborted: "Aborted",
} satisfies Record<RunStatus, string>;

/** The order the status filters and grouped sections use. */
export const STATUS_ORDER: readonly RunStatus[] = [
  "running",
  "failed",
  "queued",
  "completed",
  "aborted",
];

export const statusEntries: readonly (readonly [RunStatus, string])[] =
  STATUS_ORDER.map((status) => [status, STATUS_LABELS[status]]);

export const isRunStatus = (value: string | undefined): value is RunStatus =>
  value !== undefined && Object.hasOwn(STATUS_LABELS, value);

export type ListItem =
  | {
      readonly key: string;
      readonly kind: "orchestration";
      readonly group: OrchestrationGroupModel;
    }
  | { readonly key: string; readonly kind: "run"; readonly run: DashboardRun };

export interface ListFilter {
  readonly statuses: ReadonlySet<RunStatus>;
  readonly query: string;
  readonly selectedTag: string;
  readonly showArchived: boolean;
}

export interface RunListModel {
  readonly items: readonly ListItem[];
  readonly total: number;
}

export type UpdateArgs = readonly [
  runs: DashboardRun[],
  plans: OrchestrationPlan[],
  selectedId: string | null,
  loading: boolean,
  orchestrationId?: string | null,
  history?: readonly OrchestrationHistory[],
  abortingRunIds?: ReadonlySet<string>,
];

const itemStart = (item: ListItem): string =>
  item.kind === "orchestration" ? item.group.startedAt : item.run.startedAt;

const compareItems = (left: ListItem, right: ListItem): number =>
  itemStart(right).localeCompare(itemStart(left));

const matches = (
  filter: ListFilter,
  status: RunStatus,
  ...fields: readonly (string | undefined)[]
): boolean =>
  (filter.statuses.size === 0 || filter.statuses.has(status)) &&
  (filter.query === "" ||
    fields.some(
      (field) => field?.toLowerCase().includes(filter.query) === true,
    ));

const matchesGroup = (
  group: OrchestrationGroupModel,
  filter: ListFilter,
): boolean => {
  const tagged =
    filter.selectedTag === "" ||
    group.history?.tags.some(
      (tag) => tag.toLowerCase() === filter.selectedTag,
    ) === true;
  return (
    tagged &&
    matches(
      filter,
      group.status,
      group.displayId,
      group.name,
      orchestrationTitle(group.name, group.tasks),
      ...(group.history?.tags ?? []),
      ...group.tasks.flatMap((task) => [task.title, task.key]),
    )
  );
};

const matchesRun = (run: DashboardRun, filter: ListFilter): boolean =>
  matches(
    filter,
    run.status,
    run.displayId,
    run.label,
    run.issue?.title,
    run.issueRef,
    run.workspaceName,
  );

const groupItem = (group: OrchestrationGroupModel): ListItem => ({
  key: `orchestration:${group.orchestrationId}`,
  kind: "orchestration",
  group,
});

const runItem = (run: DashboardRun): ListItem => ({
  key: `run:${run.runId}`,
  kind: "run",
  run,
});

/** Filter the grouped runs into the visible list and the count the header shows. */
export const buildListModel = (
  grouped: GroupedRuns,
  filter: ListFilter,
): RunListModel => {
  const orchestrations = grouped.orchestrations.filter(
    (group) => (group.history?.archived === true) === filter.showArchived,
  );
  const standalone = filter.showArchived ? [] : grouped.standalone;
  const items: ListItem[] = [
    ...orchestrations
      .filter((group) => matchesGroup(group, filter))
      .map((group) => groupItem(group)),
    ...(filter.selectedTag === "" ? standalone : [])
      .filter((run) => matchesRun(run, filter))
      .map((run) => runItem(run)),
  ];
  return {
    items: items.toSorted(compareItems),
    total: orchestrations.length + standalone.length,
  };
};

export const groupItemsByStatus = (
  items: readonly ListItem[],
): Map<RunStatus, ListItem[]> => {
  const byStatus = new Map<RunStatus, ListItem[]>();
  for (const item of items) {
    const status =
      item.kind === "orchestration" ? item.group.status : item.run.status;
    const group = byStatus.get(status);
    if (group === undefined) {
      byStatus.set(status, [item]);
    } else {
      group.push(item);
    }
  }
  return byStatus;
};

export const countText = (
  loading: boolean,
  shown: number,
  total: number,
): string =>
  loading || shown === total ? "" : `${String(shown)} of ${String(total)}`;

export interface EmptyMessageInput {
  readonly loading: boolean;
  readonly total: number;
  readonly showArchived: boolean;
}

export const emptyMessage = (input: EmptyMessageInput): string => {
  if (input.loading) {
    return "Loading runs…";
  }
  if (input.total > 0) {
    return "No runs match these filters.";
  }
  return input.showArchived
    ? "No archived orchestrations."
    : "No runs in active history.";
};

const collectTags = (
  groups: readonly OrchestrationGroupModel[],
): Map<string, string> => {
  const tags = new Map<string, string>();
  for (const group of groups) {
    for (const tag of group.history?.tags ?? []) {
      const key = tag.toLowerCase();
      if (!tags.has(key)) {
        tags.set(key, tag);
      }
    }
  }
  return tags;
};

const allTagsOption: readonly [string, string] = ["", "All tags"];

const createTagButton = (input: {
  readonly key: string;
  readonly name: string;
  readonly selectedTag: string;
  readonly pane: boolean;
}): HTMLButtonElement => {
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.tag = input.key;
  button.setAttribute("aria-pressed", String(input.key === input.selectedTag));
  button.textContent = input.name;
  if (!input.pane && input.key === input.selectedTag) {
    const check = document.createElement("span");
    check.setAttribute("aria-hidden", "true");
    check.textContent = "✓";
    button.append(check);
  }
  return button;
};

const renderTagButtons = (input: {
  readonly filter: HTMLDetailsElement;
  readonly options: readonly (readonly [string, string])[];
  readonly selectedTag: string;
  readonly pane: boolean;
}): void => {
  const buttons = [allTagsOption, ...input.options].map(([key, name]) =>
    createTagButton({
      key,
      name,
      selectedTag: input.selectedTag,
      pane: input.pane,
    }),
  );
  mustQuery(input.filter, ".tag-options", HTMLElement).replaceChildren(
    ...buttons,
  );
};

const applyTagVisibility = (
  filter: HTMLDetailsElement,
  empty: boolean,
  pane: boolean,
): void => {
  filter.hidden = empty;
  if (empty) {
    filter.open = false;
  } else if (pane) {
    filter.open = true;
  }
};

export interface TagOptionsInput {
  readonly filter: HTMLDetailsElement;
  readonly groups: readonly OrchestrationGroupModel[];
  readonly selectedTag: string;
  readonly availableTags: string;
  readonly pane: boolean;
}

export interface TagOptionsResult {
  readonly selectedTag: string;
  readonly signature: string;
}

/** Sync the tag dropdown and report the tag and signature now in effect. */
export const renderTagOptions = (input: TagOptionsInput): TagOptionsResult => {
  const tags = collectTags(input.groups);
  const selectedTag = tags.has(input.selectedTag) ? input.selectedTag : "";
  const label = tags.get(selectedTag) ?? "All tags";
  const trigger = mustQuery(input.filter, "summary", HTMLElement);
  mustQuery(trigger, ".tag-selection", HTMLElement).textContent = label;
  trigger.setAttribute("aria-label", `Filter by tag, ${label}`);
  trigger.toggleAttribute("data-active", selectedTag !== "");
  const options = [...tags].toSorted(([, left], [, right]) =>
    left.localeCompare(right),
  );
  const signature = JSON.stringify([selectedTag, options]);
  if (signature !== input.availableTags) {
    renderTagButtons({
      filter: input.filter,
      options,
      selectedTag,
      pane: input.pane,
    });
  }
  applyTagVisibility(input.filter, tags.size === 0, input.pane);
  return { selectedTag, signature };
};
