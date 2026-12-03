import { mustQuery } from "../dom.js";
import type { DataSource } from "../data-source.js";
import type {
  DashboardRun,
  ListedIssue,
  OrchestrationPlan,
  WorkGraph,
} from "../types.js";
import { wireIssueList } from "./issue-list-events.js";
import { renderIssueList } from "./issue-list-render.js";
import { errorMessage, ISSUE_LIST_MARKUP } from "./issue-list-view.js";

const POLL_MS = 60_000;

/**
 * The Issues view: lists the project's open issues, filters them locally, and
 * joins each row to an orchestration that already references it.
 */
export class IssueList extends HTMLElement {
  private readonly root: ShadowRoot;
  private source: Pick<DataSource, "getIssues" | "getWorkGraph"> | undefined;
  private issues: readonly ListedIssue[] = [];
  private graph: WorkGraph | undefined;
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
    source: Pick<DataSource, "getIssues" | "getWorkGraph">,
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
  }

  /** Drop the workspace's data when the active workspace changes. */
  reset(): void {
    this.close();
    this.source = undefined;
    this.issues = [];
    this.graph = undefined;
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
    this.error = result.error ?? "";
    this.loading = false;
    this.render();
    this.dispatchEvent(
      new CustomEvent("issues-loaded", {
        bubbles: true,
        composed: true,
        detail: { count: this.issues.length },
      }),
    );
  }

  private render(): void {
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
      orchestrate: (ref) => {
        const issue = this.issues.find((candidate) => candidate.ref === ref);
        if (issue !== undefined) {
          this.dispatchEvent(
            new CustomEvent("orchestrate-issue", {
              bubbles: true,
              composed: true,
              detail: issue,
            }),
          );
        }
      },
      selectOrchestration: (orchestrationId) => {
        this.dispatchEvent(
          new CustomEvent("select-orchestration", {
            bubbles: true,
            composed: true,
            detail: { orchestrationId },
          }),
        );
      },
    });
  }
}

export const defineIssueList = (): void => {
  if (!customElements.get("issue-list")) {
    customElements.define("issue-list", IssueList);
  }
};
