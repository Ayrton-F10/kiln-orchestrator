import { mustQuery } from "../dom.js";
import { formatDuration } from "../format-run-time.js";
import type { OrchestrationGroupModel, TaskRowModel } from "../group-runs.js";
import type { OrchestrationHistoryEdit } from "../types.js";
import {
  agentPhases,
  deliverablesMarkup,
  headMarkup,
  preserveDisclosure,
  tagMarkup,
  taskNeedsAttention,
  titleMarkup,
} from "./orchestration-overview-markup.js";
import { overviewTemplate } from "./orchestration-overview-styles.js";

interface MarkupPatch {
  readonly selector: string;
  readonly markup: string;
  readonly previous: string;
  readonly disclosure?: string;
}

const orderTasks = (
  tasks: readonly TaskRowModel[],
): readonly TaskRowModel[] => [
  ...tasks.filter((task) => taskNeedsAttention(task)),
  ...tasks.filter((task) => !taskNeedsAttention(task)),
];

export class OrchestrationOverview extends HTMLElement {
  private readonly root: ShadowRoot;
  private groupModel: OrchestrationGroupModel | undefined;
  private titleMarkup = "";
  private headMarkup = "";
  private deliverablesMarkup = "";
  private phaseMarkup = "";
  private renderedTags = "";
  private editingHistory = false;
  saveHistory:
    | ((id: string, edit: OrchestrationHistoryEdit) => Promise<void>)
    | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor() {
    super();
    this.root = this.attachShadow({ mode: "open" });
    this.root.innerHTML = overviewTemplate;
    this.bindControls();
  }

  connectedCallback(): void {
    this.timer = setInterval(() => {
      this.updateDuration();
    }, 1000);
  }

  disconnectedCallback(): void {
    clearInterval(this.timer);
  }

  get group(): OrchestrationGroupModel | undefined {
    return this.groupModel;
  }

  set group(value: OrchestrationGroupModel | undefined) {
    if (this.groupModel?.orchestrationId !== value?.orchestrationId) {
      this.root.querySelector(".agent-phases")?.replaceChildren();
      this.phaseMarkup = "";
      this.root.querySelector(".deliverables")?.replaceChildren();
      this.deliverablesMarkup = "";
      this.openTagForm(false, false);
      this.setHistoryError("");
    }
    this.groupModel = value;
    this.render();
    this.renderHistory();
  }

  private bindControls(): void {
    const addTag = mustQuery(this.root, ".add-tag", HTMLButtonElement);
    addTag.addEventListener("click", () => {
      this.openTagForm(true);
    });
    const cancelTag = mustQuery(this.root, ".cancel-tag", HTMLButtonElement);
    cancelTag.addEventListener("click", () => {
      this.openTagForm(false);
    });
    const form = mustQuery(this.root, ".tag-form", HTMLFormElement);
    form.addEventListener("submit", (event) => {
      this.submitTag(event);
    });
    const archive = mustQuery(this.root, ".archive", HTMLButtonElement);
    archive.addEventListener("click", () => {
      this.archiveGroup();
    });
    this.root.addEventListener("click", (event) => {
      this.handleClick(event);
    });
  }

  private submitTag(event: SubmitEvent): void {
    event.preventDefault();
    const input = mustQuery(this.root, ".tag-form input", HTMLInputElement);
    const tag = input.value.trim();
    if (tag !== "") {
      void this.editHistory({ action: "add-tag", tag });
    }
  }

  private archiveGroup(): void {
    void this.editHistory({
      action: "set-archived",
      archived: this.groupModel?.history?.archived !== true,
    });
  }

  private handleClick(event: Event): void {
    const { target } = event;
    if (!(target instanceof Element)) {
      return;
    }
    const tag =
      target.closest<HTMLButtonElement>("[data-remove-tag]")?.dataset.removeTag;
    if (tag !== undefined) {
      void this.editHistory({ action: "remove-tag", tag });
      return;
    }
    const runId =
      target.closest<HTMLButtonElement>("[data-run-id]")?.dataset.runId;
    if (runId === undefined) {
      return;
    }
    this.dispatchEvent(
      new CustomEvent("select-run", {
        bubbles: true,
        composed: true,
        detail: { runId },
      }),
    );
  }

  private openTagForm(open: boolean, focus = true): void {
    const form = mustQuery(this.root, ".tag-form", HTMLFormElement);
    const input = mustQuery(form, "input", HTMLInputElement);
    const toggle = mustQuery(this.root, ".add-tag", HTMLButtonElement);
    const wasOpen = form.hidden === false;
    form.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
    if (!open) {
      form.reset();
    }
    if (focus && (open || wasOpen)) {
      (open ? input : toggle).focus();
    }
  }

  private setHistoryError(message: string): void {
    const error = mustQuery(this.root, ".history-error", HTMLElement);
    error.textContent = message;
    error.hidden = message === "";
  }

  private isCurrent(group: OrchestrationGroupModel): boolean {
    return this.groupModel?.orchestrationId === group.orchestrationId;
  }

  private async editHistory(edit: OrchestrationHistoryEdit): Promise<void> {
    const group = this.groupModel;
    const { saveHistory } = this;
    if (
      group === undefined ||
      saveHistory === undefined ||
      this.editingHistory
    ) {
      return;
    }
    this.editingHistory = true;
    this.setHistoryError("");
    this.renderHistory();
    try {
      await saveHistory(group.orchestrationId, edit);
      if (this.isCurrent(group) && edit.action === "add-tag") {
        this.openTagForm(false, false);
      }
    } catch (error) {
      if (this.isCurrent(group)) {
        this.setHistoryError(
          error instanceof Error ? error.message : String(error),
        );
      }
    } finally {
      this.editingHistory = false;
      this.renderHistory();
      if (this.isCurrent(group) && edit.action === "add-tag") {
        this.focusTagControl();
      }
    }
  }

  private focusTagControl(): void {
    const form = mustQuery(this.root, ".tag-form", HTMLFormElement);
    const control =
      form.hidden === true
        ? mustQuery(this.root, ".add-tag", HTMLButtonElement)
        : mustQuery(form, "input", HTMLInputElement);
    control.focus();
  }

  private renderHistory(): void {
    const metadata = this.groupModel?.history;
    const archive = mustQuery(this.root, ".archive", HTMLButtonElement);
    archive.textContent =
      metadata?.archived === true ? "Restore from archive" : "Archive";
    const tags = metadata?.tags ?? [];
    const signature = JSON.stringify(tags);
    if (signature !== this.renderedTags) {
      this.renderedTags = signature;
      mustQuery(this.root, ".tag-values", HTMLElement).innerHTML =
        tagMarkup(tags);
    }
    for (const button of this.root.querySelectorAll<HTMLButtonElement>(
      ".history button",
    )) {
      button.disabled = this.editingHistory || this.saveHistory === undefined;
    }
  }

  private updateDuration(): void {
    const group = this.groupModel;
    const duration = this.root.querySelector(".duration");
    if (group === undefined || duration === null) {
      return;
    }
    const value =
      group.status === "queued" && group.runIds.length === 0
        ? "—"
        : formatDuration(group.startedAt, group.finishedAt);
    if (duration.textContent !== value) {
      duration.textContent = value;
    }
  }

  private patchMarkup(patch: MarkupPatch): string {
    if (patch.markup === patch.previous) {
      return patch.previous;
    }
    const container = mustQuery(this.root, patch.selector, HTMLElement);
    if (patch.disclosure === undefined) {
      container.innerHTML = patch.markup;
    } else {
      preserveDisclosure(container, patch.markup, patch.disclosure);
    }
    return patch.markup;
  }

  private render(): void {
    const group = this.groupModel;
    if (group === undefined) {
      return;
    }
    const tasks = orderTasks(group.tasks);
    const merger = group.globalChips.find((chip) => chip.phase === "merger");
    this.titleMarkup = this.patchMarkup({
      selector: ".title-row",
      markup: titleMarkup(group),
      previous: this.titleMarkup,
    });
    this.headMarkup = this.patchMarkup({
      selector: ".facts-panel",
      markup: headMarkup(group, tasks),
      previous: this.headMarkup,
    });
    this.deliverablesMarkup = this.patchMarkup({
      selector: ".deliverables",
      markup: deliverablesMarkup(group, tasks, merger),
      previous: this.deliverablesMarkup,
      disclosure: "data-brief",
    });
    this.phaseMarkup = this.patchMarkup({
      selector: ".agent-phases",
      markup: agentPhases(group),
      previous: this.phaseMarkup,
      disclosure: "data-phase",
    });
    this.updateDuration();
  }
}

export const defineOrchestrationOverview = (): void => {
  if (!customElements.get("orchestration-overview")) {
    customElements.define("orchestration-overview", OrchestrationOverview);
  }
};
