import { mustQuery } from "../dom.js";
import { groupRuns } from "../group-runs.js";
import type { OrchestrationGroupModel } from "../group-runs.js";
import type {
  DashboardRun,
  OrchestrationHistory,
  OrchestrationPlan,
  RunStatus,
} from "../types.js";
import { defineOrchestrationCard } from "./orchestration-card.js";
import { defineRunCard } from "./run-card.js";
import { RUN_LIST_MARKUP } from "./run-list-markup.js";
import {
  existingCards,
  renderHeader,
  renderSections,
} from "./run-list-render.js";
import {
  buildListModel,
  renderTagOptions,
  STATUS_ORDER,
} from "./run-list-view.js";
import type { ListItem, UpdateArgs } from "./run-list-view.js";

export class RunList extends HTMLElement {
  private readonly root: ShadowRoot;
  private _runs: DashboardRun[] = [];
  private _plans: OrchestrationPlan[] = [];
  private history: readonly OrchestrationHistory[] | undefined;
  private selectedId: string | null = null;
  private loading = true;
  private selectedOrchestrationId: string | null = null;
  private grouped = groupRuns([], []);
  private readonly statuses = new Set<RunStatus>();
  private groupByStatus = false;
  private showArchived = false;
  private availableTags = "";
  private selectedTag = "";
  private abortingRunIds: ReadonlySet<string> = new Set();
  constructor() {
    super();
    defineOrchestrationCard();
    defineRunCard();
    this.root = this.attachShadow({ mode: "open" });
    this.root.innerHTML = RUN_LIST_MARKUP;
    this.wireSearch();
    this.wireGroupToggle();
    this.wireTagFilter();
    this.wireViews();
    this.wireStatusFilters();
  }
  private wireSearch(): void {
    mustQuery(this.root, "input", HTMLInputElement).addEventListener(
      "input",
      () => {
        this.render();
      },
    );
  }
  private wireGroupToggle(): void {
    mustQuery(this.root, ".group-toggle", HTMLButtonElement).addEventListener(
      "click",
      (event) => {
        this.groupByStatus = !this.groupByStatus;
        const { currentTarget } = event;
        if (currentTarget instanceof HTMLButtonElement) {
          currentTarget.setAttribute(
            "aria-pressed",
            String(this.groupByStatus),
          );
        }
        this.render();
      },
    );
  }
  private wireTagFilter(): void {
    const tagFilter = mustQuery(this.root, ".tag-filter", HTMLDetailsElement);
    const trigger = mustQuery(tagFilter, "summary", HTMLElement);
    const closeTags = (): void => {
      if (this.hasAttribute("pane")) {
        return;
      }
      tagFilter.open = false;
      trigger.focus();
    };
    tagFilter.addEventListener("click", (event) => {
      const { target } = event;
      if (!(target instanceof Element)) {
        return;
      }
      const button = target.closest("button[data-tag]");
      if (
        !(button instanceof HTMLButtonElement) ||
        button.dataset.tag === undefined
      ) {
        return;
      }
      this.selectedTag = button.dataset.tag;
      this.render();
      closeTags();
    });
    tagFilter.addEventListener("keydown", (event) => {
      if (
        event.key !== "Escape" ||
        !tagFilter.open ||
        this.hasAttribute("pane")
      ) {
        return;
      }
      event.preventDefault();
      closeTags();
    });
  }
  private wireViews(): void {
    mustQuery(this.root, ".active-filter", HTMLButtonElement).addEventListener(
      "click",
      () => {
        this.switchView(false);
      },
    );
    mustQuery(this.root, ".archive-filter", HTMLButtonElement).addEventListener(
      "click",
      () => {
        this.switchView(true);
      },
    );
  }
  private wireStatusFilters(): void {
    const clear = mustQuery(
      this.root,
      'button[data-status=""]',
      HTMLButtonElement,
    );
    const buttons = STATUS_ORDER.map((status) => ({
      status,
      element: mustQuery(
        this.root,
        `button[data-status="${status}"]`,
        HTMLButtonElement,
      ),
    }));
    const updateFilters = (): void => {
      clear.setAttribute("aria-pressed", String(this.statuses.size === 0));
      for (const { status, element } of buttons) {
        element.setAttribute("aria-pressed", String(this.statuses.has(status)));
      }
      this.render();
    };
    clear.addEventListener("click", () => {
      this.statuses.clear();
      updateFilters();
    });
    for (const { status, element } of buttons) {
      element.addEventListener("click", () => {
        if (!this.statuses.delete(status)) {
          this.statuses.add(status);
        }
        updateFilters();
      });
    }
  }
  connectedCallback(): void {
    if (!this.hasAttribute("pane")) {
      return;
    }
    this.groupByStatus = true;
    mustQuery(this.root, ".group-toggle", HTMLButtonElement).setAttribute(
      "aria-pressed",
      "true",
    );
    mustQuery(this.root, ".filter-controls", HTMLDetailsElement).open = false;
  }
  setSearch(value: string): void {
    mustQuery(this.root, "input", HTMLInputElement).value = value;
    this.render();
  }
  setArchived(archived: boolean): void {
    this.switchView(archived);
  }

  update(...args: UpdateArgs): void {
    const [
      runs,
      plans,
      selectedId,
      loading,
      orchestrationId = null,
      history,
      abortingRunIds = new Set(),
    ] = args;
    this.abortingRunIds = abortingRunIds;
    if (
      this._runs !== runs ||
      this._plans !== plans ||
      this.history !== history
    ) {
      this.grouped = groupRuns(runs, plans, history);
      this.history = history;
      this._runs = runs;
      this._plans = plans;
    }
    this.selectedId = selectedId;
    this.selectedOrchestrationId = orchestrationId;
    this.loading = loading;
    this.render();
  }

  getOrchestration(id: string): OrchestrationGroupModel | undefined {
    return this.grouped.orchestrations.find(
      (group) => group.orchestrationId === id,
    );
  }

  get archivedView(): boolean {
    return this.showArchived;
  }
  private switchView(archived: boolean): void {
    if (this.showArchived === archived) {
      return;
    }
    this.showArchived = archived;
    mustQuery(this.root, ".tag-filter", HTMLDetailsElement).open = false;
    const first = this.render();
    this.dispatchEvent(
      new CustomEvent("history-view-change", {
        bubbles: true,
        composed: true,
        detail: {
          runId: first?.kind === "run" ? first.run.runId : null,
          orchestrationId:
            first?.kind === "orchestration"
              ? first.group.orchestrationId
              : null,
        },
      }),
    );
  }

  private buildModel(): ReturnType<typeof buildListModel> {
    const query = mustQuery(this.root, "input", HTMLInputElement)
      .value.trim()
      .toLowerCase();
    const orchestrations = this.grouped.orchestrations.filter(
      (group) => (group.history?.archived === true) === this.showArchived,
    );
    const selectedTag = this.syncTagFilter(orchestrations);
    return buildListModel(this.grouped, {
      statuses: this.statuses,
      query,
      selectedTag,
      showArchived: this.showArchived,
    });
  }

  private syncTagFilter(groups: readonly OrchestrationGroupModel[]): string {
    const filter = mustQuery(this.root, ".tag-filter", HTMLDetailsElement);
    const result = renderTagOptions({
      filter,
      groups,
      selectedTag: this.selectedTag,
      availableTags: this.availableTags,
      pane: this.hasAttribute("pane"),
    });
    this.selectedTag = result.selectedTag;
    this.availableTags = result.signature;
    return result.selectedTag;
  }

  private render(): ListItem | undefined {
    const model = this.buildModel();
    const existing = existingCards(this.root);
    renderHeader({
      root: this.root,
      model,
      grouped: this.grouped,
      loading: this.loading,
      showArchived: this.showArchived,
    });
    renderSections({
      root: this.root,
      items: model.items,
      existing,
      groupByStatus: this.groupByStatus,
      selectedRunId: this.selectedId,
      selectedOrchestrationId: this.selectedOrchestrationId,
      abortingRunIds: this.abortingRunIds,
      compact: this.hasAttribute("pane"),
    });
    for (const entry of existing.values()) {
      entry.remove();
    }
    return model.items[0];
  }
}

export const defineRunList = (): void => {
  if (!customElements.get("run-list")) {
    customElements.define("run-list", RunList);
  }
};
