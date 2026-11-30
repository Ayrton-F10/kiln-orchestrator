import { formatDuration, formatRunDate } from "../format-run-time.js";
import type {
  OrchestrationGroupModel,
  PhaseChipModel,
  TaskRowModel,
} from "../group-runs.js";
import type { RunStatus } from "../types.js";

const styles = `
  * { box-sizing: border-box; }
  :host { display: block; min-width: 0; }
  .orch { border-radius: var(--radius); background: var(--bg-elev); }
  :host([compact]) .orch { background: transparent; }
  :host([compact]) .overview { width: 100%; border-radius: 7px; padding: 6px 10px 6px 22px; min-height: 40px; }
  :host([compact]) .overview[aria-current] .name { color: var(--fg); }
  :host([compact]) .identity { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 7px; }
  :host([compact]) .facts { display: none; }
  :host([compact]) .history-tag { background: var(--bg-elev); padding-inline: 7px; font-size: 11px; }
  :host([compact]) issue-link { display: none; }
  issue-link { font-size: 11px; }
  .issue-row { padding: 8px 12px 0; }
  .hp-icon { width: 16px; height: 16px; flex: 0 0 16px; align-self: center; color: var(--fg-muted); }
  [data-icon="running"] { color: var(--running, var(--accent)); }
  [data-icon="completed"] { color: var(--success); }
  [data-icon="failed"] { color: var(--danger); }
  [data-icon="aborted"] { color: var(--warn); }
  .row-date { flex: 0 0 auto; font-size: 12px; color: var(--fg-muted); }
  .orch.active { background: var(--selected); }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
  .parent { display: flex; align-items: stretch; }
  .overview, .disclosure { background: transparent; border: 0; color: var(--fg); font: inherit; cursor: pointer; }
  .overview { flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; padding: 10px 6px 10px 12px; text-align: left; border-radius: 9px 0 0 0; }
  .overview[aria-current="true"] .name { color: var(--accent); }
  .disclosure { min-width: 38px; padding: 0 10px; color: var(--fg-muted); border-radius: 0 9px 0 0; }
  .overview:hover, .disclosure:hover, .task-row:hover { background: color-mix(in srgb, var(--fg) 8%, transparent); }
  .identity { flex: 1; min-width: 0; display: grid; gap: 3px; }
  .display-id { color: var(--fg-muted); font: 11px var(--mono); margin-inline-end: 5px; }
  .facts { display: flex; flex-wrap: wrap; gap: 2px 8px; }
  .name { min-width: 0; overflow-wrap: anywhere; font-weight: 650; }
  .count, .elapsed, .wave, .index { color: var(--fg-muted); font-size: 11px; white-space: nowrap; }
  .history-tags { display: flex; flex-wrap: wrap; gap: 4px; }
  .history-tag { max-width: 100%; overflow-wrap: anywhere; color: var(--fg-muted); background: var(--bg); border-radius: 999px; padding: 0 5px; font-size: 10px; }
  .index { font-family: var(--mono); min-width: 2ch; }
  .global-chips { display: flex; flex-wrap: wrap; gap: 6px; padding: 0 12px 10px; }
  .tasks { display: grid; gap: 4px; padding: 0 4px 4px; }
  .task { min-width: 0; background: var(--bg); border-radius: 7px; }
  .task-row { border-radius: 7px; width: 100%; display: flex; align-items: center; gap: 8px; padding: 8px 12px; background: transparent; border: 0; color: var(--fg); font: inherit; text-align: left; cursor: pointer; }
  .brief-toggle { color: var(--fg-muted); width: 10px; text-align: center; }
  .task-row.static { cursor: default; }
  .task-row.static:hover { background: transparent; }
  .task-title { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; font-size: 13px; }
  .blocked-badge { color: var(--fg-muted); background: var(--bg-strong); border-radius: 999px; font-size: 10px; padding: 1px 6px; text-transform: uppercase; letter-spacing: .04em; }
  .chips { display: flex; flex-wrap: wrap; gap: 6px; padding: 0 12px 10px 36px; }
  .description { margin: 0; padding: 0 12px 12px 36px; color: var(--fg-muted); font-size: 12px; white-space: pre-wrap; overflow-wrap: anywhere; }
  .hidden, [hidden] { display: none; }
  .dot { width: 8px; height: 8px; border-radius: 999px; flex: 0 0 auto; background: var(--fg-muted); }
  .dot.running { background: var(--accent); }
  .dot.completed { background: var(--success); }
  .dot.failed { background: var(--danger); }
  .dot.aborted { background: var(--warn); }
`;
export interface CardView {
  readonly selectedRunId: string | null;
  readonly openTaskKey: string | null;
  readonly onToggleTask: (key: string) => void;
}

export const span = (className: string, text: string): HTMLSpanElement => {
  const element = document.createElement("span");
  element.className = className;
  element.textContent = text;
  return element;
};

export const statusDot = (status: RunStatus): HTMLSpanElement =>
  span(`dot ${status}`, "");

export const element = (tag: string, className: string): HTMLElement => {
  const created = document.createElement(tag);
  created.className = className;
  return created;
};

export const button = (className: string): HTMLButtonElement => {
  const created = document.createElement("button");
  created.className = className;
  return created;
};

const chipSignature = (entry: PhaseChipModel): string =>
  `${entry.phase}:${entry.status}:${entry.runId ?? ""}:${entry.partial === true ? "p" : ""}`;

const chipsSignature = (chips: readonly PhaseChipModel[]): string[] =>
  chips.map((chip) => chipSignature(chip));

const taskSignature = (task: TaskRowModel): string[] => [
  task.key,
  task.title,
  task.body,
  String(task.index),
  String(task.wave),
  task.status,
  task.blocked ? "blocked" : "",
  ...chipsSignature(task.chips),
];

export const groupSignature = (
  group: OrchestrationGroupModel | null,
  collapsed: boolean,
  openTaskKey: string | null,
): string => {
  if (group === null) {
    return "";
  }
  return [
    group.orchestrationId,
    group.displayId ?? "",
    group.name,
    group.status,
    group.startedAt,
    group.finishedAt ?? "",
    group.issue?.url ?? group.issueRef ?? "",
    group.issue?.title ?? "",
    JSON.stringify(group.history?.tags ?? []),
    collapsed ? "collapsed" : "open",
    openTaskKey ?? "",
    ...chipsSignature(group.globalChips),
    ...group.tasks.flatMap((task) => taskSignature(task)),
  ].join("|");
};

export const chipElement = (
  chip: PhaseChipModel,
  selectedRunId: string | null,
): HTMLElement => {
  const created = document.createElement("phase-chip");
  created.setAttribute("phase", chip.phase);
  created.setAttribute("status", chip.status);
  created.setAttribute("label", chip.label);
  if (chip.runId !== undefined) {
    created.setAttribute("run-id", chip.runId);
  }
  if (chip.partial === true) {
    created.setAttribute("partial", "");
  }
  if (chip.runId !== undefined && chip.runId === selectedRunId) {
    created.setAttribute("active", "");
  }
  return created;
};

export const taskBodyId = (
  group: OrchestrationGroupModel | null,
  key: string,
): string => {
  const prefix = group?.orchestrationId ?? "orchestration";
  return `${prefix}-${key}`.replaceAll(/[^\w-]+/gu, "-");
};

export const buildIdentity = (
  group: OrchestrationGroupModel,
  title: string,
): HTMLElement => {
  const identity = element("span", "identity");
  const facts = element("span", "facts");
  facts.append(
    span("count", group.status[0].toUpperCase() + group.status.slice(1)),
    span("count", formatRunDate(group.startedAt)),
  );
  if (group.finishedAt !== undefined) {
    facts.append(
      span("elapsed", formatDuration(group.startedAt, group.finishedAt)),
    );
  }
  const name = span("name", "");
  if (group.displayId !== undefined) {
    name.append(span("display-id", group.displayId), " ");
  }
  name.append(title);
  identity.append(name, facts);
  const tags = group.history?.tags ?? [];
  if (tags.length > 0) {
    const labels = element("span", "history-tags");
    labels.append(...tags.map((tag) => span("history-tag", tag)));
    identity.append(labels);
  }
  return identity;
};

const buildTaskBody = (
  bodyId: string,
  open: boolean,
  description: string,
): HTMLElement => {
  const taskBody = element("div", "task-body");
  taskBody.id = bodyId;
  taskBody.hidden = !open;
  if (description !== "") {
    const text = element("p", "description");
    text.textContent = description;
    taskBody.append(text);
  }
  return taskBody;
};

const buildTaskButton = (
  bodyId: string,
  open: boolean,
  activate: () => void,
): HTMLButtonElement => {
  const toggle = button("task-row");
  toggle.type = "button";
  toggle.id = `toggle-${bodyId}`;
  toggle.setAttribute("aria-expanded", String(open));
  toggle.setAttribute("aria-controls", bodyId);
  toggle.title = open ? "Hide deliverable brief" : "Show deliverable brief";
  toggle.addEventListener("click", () => {
    activate();
  });
  return toggle;
};

interface ToggleContent {
  readonly open: boolean;
  readonly description: string;
}

const buildToggleContent = (
  toggle: HTMLElement,
  task: TaskRowModel,
  { open, description }: ToggleContent,
): void => {
  toggle.append(span("index", `${String(task.index)}.`));
  toggle.append(statusDot(task.status));
  toggle.append(span("task-title", task.title));
  if (task.blocked) {
    toggle.append(span("blocked-badge", "blocked"));
  }
  toggle.append(span("wave", `Wave ${String(task.wave)}`));
  if (description !== "") {
    const chevron = span("brief-toggle", open ? "⌄" : "›");
    chevron.setAttribute("aria-hidden", "true");
    toggle.append(chevron);
  }
};

const buildChips = (
  chips: readonly PhaseChipModel[],
  selectedRunId: string | null,
): HTMLElement => {
  const container = element("div", "chips");
  for (const chip of chips) {
    container.append(chipElement(chip, selectedRunId));
  }
  return container;
};

const buildTask = (
  group: OrchestrationGroupModel,
  task: TaskRowModel,
  view: CardView,
): HTMLElement => {
  const row = element("div", "task");
  const open = view.openTaskKey === task.key;
  const bodyId = taskBodyId(group, task.key);
  const description = task.body.trim();
  const toggle =
    description === ""
      ? element("div", "task-row static")
      : buildTaskButton(bodyId, open, () => {
          view.onToggleTask(task.key);
        });
  buildToggleContent(toggle, task, { open, description });
  row.append(toggle, buildChips(task.chips, view.selectedRunId));
  row.append(buildTaskBody(bodyId, open, description));
  return row;
};

export const buildTaskList = (
  group: OrchestrationGroupModel,
  view: CardView,
): HTMLElement => {
  const tasks = element("div", "tasks");
  for (const task of group.tasks) {
    tasks.append(buildTask(group, task, view));
  }
  return tasks;
};

export { styles };
