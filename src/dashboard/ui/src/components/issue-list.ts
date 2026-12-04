import { mustQuery } from "../dom.js";
import type { DataSource } from "../data-source.js";
import type {
  DashboardRun,
  ListedIssue,
  OrchestrationPlan,
  WorkGraph,
} from "../types.js";
import { wireIssueList } from "./issue-list-events.js";
import type { PublishPlan } from "./issue-list-publish.js";
import { publishPlans, topLevelIssues } from "./issue-list-publish.js";
import { PublishDialog } from "./issue-list-publish-dialog.js";
import { renderIssueList } from "./issue-list-render.js";
import { errorMessage, ISSUE_LIST_MARKUP } from "./issue-list-view.js";

const POLL_MS = 60_000;

const emit = (element: HTMLElement, type: string, detail: unknown): void => {
  element.dispatchEvent(
    new CustomEvent(type, { bubbles: true, composed: true, detail }),
  );
};

/**
 * The Issues view: lists the project's open issues, filters them locally, and
 * joins each row to an orchestration that already references it.
 */
export class IssueList extends HTMLElement {
  private readonly root: ShadowRoot;
  private source:
    | Pick<DataSource, "getIssues" | "getWorkGraph" | "publishWorkGraph">
    | undefined;
  private issues: readonly ListedIssue[] = [];
  private graph: WorkGraph | undefined;
  private publishable: ReadonlyMap<string, PublishPlan> = new Map();
  private canPublish = false;
  private readonly publishDialog: PublishDialog;
  private plans: readonly OrchestrationPlan[] = [];
  private runs: readonly DashboardRun[] = [];
  private query = "";
  private label = "";
  private error = "";
  private loading = false;
  private visible = false;
  private request: AbortController | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly finished = new Set<string>();
  private finishedInitialized = false;

  constructor() {
    super();
    this.root = this.attachShadow({ mode: "open" });
    this.root.innerHTML = ISSUE_LIST_MARKUP;
    this.publishDialog = new PublishDialog(this.root, {
      publish: (rootId, expectedRevision, signal) => {
        if (this.source === undefined) {
          throw new Error("The issues view is not loaded.");
        }
        return this.source.publishWorkGraph(rootId, expectedRevision, signal);
      },
      published: (result) => {
        this.graph = result.graph;
        this.render();
      },
    });
    this.wire();
  }

  connectedCallback(): void {
    window.addEventListener("focus", this.onWindowFocus);
    document.addEventListener("visibilitychange", this.onVisibilityChange);
  }

  disconnectedCallback(): void {
    window.removeEventListener("focus", this.onWindowFocus);
    document.removeEventListener("visibilitychange", this.onVisibilityChange);
    this.stopTimer();
    this.request?.abort();
  }

  /** Load a workspace's issues and start polling while the view is open. */
  open(
    source: Pick<DataSource, "getIssues" | "getWorkGraph" | "publishWorkGraph">,
    plans: readonly OrchestrationPlan[],
    runs: readonly DashboardRun[],
  ): void {
    this.source = source;
    this.plans = plans;
    this.runs = runs;
    this.visible = true;
    this.query = "";
    this.label = "";
    mustQuery(this.root, ".search input", HTMLInputElement).value = "";
    this.root
      .querySelector<HTMLElement>(".filter-controls > summary")
      ?.focus({ preventScroll: true });
    this.render();
    this.startTimer();
    void this.load(false);
  }

  /** Stop polling when the Issues view is left, but keep the loaded data. */
  close(): void {
    this.visible = false;
    this.stopTimer();
    this.request?.abort();
    this.publishDialog.close();
  }

  /** Drop the workspace's data when the active workspace changes. */
  reset(): void {
    this.close();
    this.source = undefined;
    this.issues = [];
    this.graph = undefined;
    this.publishable = new Map();
    this.canPublish = false;
    this.error = "";
    this.label = "";
    this.query = "";
    this.finished.clear();
    this.finishedInitialized = false;
    this.render();
  }

  /** Re-render status chips when plans or runs arrive over SSE. */
  update(
    plans: readonly OrchestrationPlan[],
    runs: readonly DashboardRun[],
  ): void {
    this.plans = plans;
    this.runs = runs;
    this.render();
    this.refreshOnFinished(plans);
  }

  private readonly onWindowFocus = (): void => {
    if (this.source !== undefined) {
      void this.load(true);
    }
  };

  private readonly onVisibilityChange = (): void => {
    if (document.hidden) {
      this.stopTimer();
      return;
    }
    if (!this.visible) {
      return;
    }
    this.startTimer();
    void this.load(true);
  };

  private startTimer(): void {
    this.stopTimer();
    this.timer = setInterval(() => {
      void this.load(true);
    }, POLL_MS);
  }

  private stopTimer(): void {
    if (this.timer !== undefined) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  private refreshOnFinished(plans: readonly OrchestrationPlan[]): void {
    const finished = plans.filter((plan) => plan.outcome !== undefined);
    const justFinished = finished.some(
      (plan) => !this.finished.has(plan.orchestrationId),
    );
    for (const plan of finished) {
      this.finished.add(plan.orchestrationId);
    }
    const firstObservation = !this.finishedInitialized;
    this.finishedInitialized = true;
    if (!firstObservation && justFinished && this.source !== undefined) {
      void this.load(true);
    }
  }

  private async load(background: boolean): Promise<void> {
    const { source } = this;
    if (source === undefined) {
      return;
    }
    this.request?.abort();
    const controller = new AbortController();
    this.request = controller;
    if (!background) {
      this.loading = true;
      this.error = "";
      this.render();
    }
    try {
      const [result, graph] = await Promise.all([
        source.getIssues(controller.signal),
        source
          .getWorkGraph(controller.signal)
          .then((entry) => entry.graph)
          .catch(() => undefined),
      ]);
      if (!controller.signal.aborted) {
        this.applyResult(result, graph, background);
      }
    } catch (error) {
      if (!controller.signal.aborted && !background) {
        this.loading = false;
        this.error = errorMessage(error);
        this.render();
      }
    } finally {
      if (this.request === controller) {
        this.request = undefined;
      }
    }
  }

  private applyResult(
    result: {
      readonly issues: readonly ListedIssue[];
      readonly canPublish?: boolean;
      readonly error?: string;
    },
    graph: WorkGraph | undefined,
    background: boolean,
  ): void {
    if (background && result.error !== undefined) {
      return;
    }
    this.issues = result.issues;
    this.graph = graph;
    this.canPublish = result.canPublish === true;
    this.error = result.error ?? "";
    this.loading = false;
    this.render();
    emit(this, "issues-loaded", {
      count: topLevelIssues(this.issues, this.graph).length,
    });
  }

  private render(): void {
    this.publishable = publishPlans(this.graph);
    this.label = renderIssueList({
      root: this.root,
      issues: this.issues,
      graph: this.graph,
      plans: this.plans,
      runs: this.runs,
      query: this.query,
      label: this.label,
      error: this.error,
      loading: this.loading,
      canPublish: this.canPublish,
      publish: this.publishable,
    });
  }

  private wire(): void {
    wireIssueList(this.root, {
      search: (value) => {
        this.query = value.trim().toLowerCase();
        this.render();
      },
      refresh: () => {
        void this.load(false);
      },
      label: (label) => {
        this.label = this.label === label ? "" : label;
        this.render();
      },
      publish: (rootId) => {
        this.publishDialog.openFor(
          this.publishable,
          rootId,
          this.graph?.revision,
        );
      },
      orchestrate: (ref) => {
        const issue = this.issues.find((candidate) => candidate.ref === ref);
        if (issue !== undefined) {
          emit(this, "orchestrate-issue", issue);
        }
      },
      selectOrchestration: (orchestrationId) => {
        emit(this, "select-orchestration", { orchestrationId });
      },
    });
  }
}

export const defineIssueList = (): void => {
  if (!customElements.get("issue-list")) {
    customElements.define("issue-list", IssueList);
  }
};
