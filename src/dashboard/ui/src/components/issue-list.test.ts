import { fireEvent, waitFor } from "@testing-library/dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isListedIssue } from "../data-source.js";
import type { DataSource } from "../data-source.js";
import type {
  DashboardRun,
  ListedIssue,
  OrchestrationPlan,
  PublishWorkGraphResult,
  WorkGraph,
} from "../types.js";
import { defineIssueList, IssueList } from "./issue-list.js";

defineIssueList();

// jsdom has the element but not the modal methods.
HTMLDialogElement.prototype.showModal = function showModal(
  this: HTMLDialogElement,
): void {
  this.setAttribute("open", "");
};
HTMLDialogElement.prototype.close = function close(
  this: HTMLDialogElement,
): void {
  this.removeAttribute("open");
};

const issue = (overrides: Partial<ListedIssue> = {}): ListedIssue => ({
  ref: "o/r#7",
  title: "Fix login",
  body: "The form sends users to the wrong page.",
  url: "https://github.com/o/r/issues/7",
  state: "open",
  labels: ["bug"],
  ...overrides,
});

const plan = (
  overrides: Partial<OrchestrationPlan> = {},
): OrchestrationPlan => ({
  orchestrationId: "orch-1",
  name: "fix-login",
  issueRef: "o/r#7",
  createdAt: new Date().toISOString(),
  globalPhases: ["planner"],
  taskPhases: [],
  tasks: [],
  ...overrides,
});

const plannedRun = (status: DashboardRun["status"]): DashboardRun => ({
  runId: "orch-1:planner",
  label: "planner",
  status,
  iteration: 0,
  startedAt: new Date().toISOString(),
  latestChanges: [],
  events: [],
  meta: {
    orchestrationId: "orch-1",
    orchestrationName: "fix-login",
    phase: "planner",
  },
});

const issueSource = (
  issues: readonly ListedIssue[],
  error?: string,
  graph?: WorkGraph,
): Pick<DataSource, "getIssues" | "getWorkGraph" | "publishWorkGraph"> => ({
  getIssues: vi.fn<DataSource["getIssues"]>(async () => ({
    tracker: "github-issues",
    issues,
    canPublish: true,
    ...(error === undefined ? {} : { error }),
  })),
  getWorkGraph: vi.fn<DataSource["getWorkGraph"]>(async () => ({
    graph: graph ?? { version: 1, revision: 0, nodes: [] },
  })),
  publishWorkGraph: vi.fn<DataSource["publishWorkGraph"]>(
    async (_rootId, _revision, _signal) => ({
      graph: graph ?? { version: 1, revision: 0, nodes: [] },
      results: [],
    }),
  ),
});

interface MountOptions {
  readonly issues: readonly ListedIssue[];
  readonly plans?: readonly OrchestrationPlan[];
  readonly runs?: readonly DashboardRun[];
  readonly graph?: WorkGraph;
  readonly error?: string;
}

const mount = ({
  issues,
  plans = [],
  runs = [],
  graph,
  error,
}: MountOptions): {
  list: IssueList;
  source: Pick<DataSource, "getIssues" | "getWorkGraph" | "publishWorkGraph">;
} => {
  const source = issueSource(issues, error, graph);
  const list = new IssueList();
  document.body.append(list);
  list.open(source, plans, runs);
  return { list, source };
};

const listedIssueDetail = (event: Event): ListedIssue | undefined => {
  if (!(event instanceof CustomEvent)) {
    return undefined;
  }
  const detail: unknown = event.detail;
  return isListedIssue(detail) ? detail : undefined;
};

const collectIssues =
  (target: ListedIssue[]) =>
  (event: Event): void => {
    const detail = listedIssueDetail(event);
    if (detail !== undefined) {
      target.push(detail);
    }
  };

const orchestrationIdOf = (event: Event): string | undefined => {
  if (!(event instanceof CustomEvent)) {
    return undefined;
  }
  const detail: unknown = event.detail;
  return typeof detail === "object" &&
    detail !== null &&
    "orchestrationId" in detail &&
    typeof detail.orchestrationId === "string"
    ? detail.orchestrationId
    : undefined;
};

const collectOrchestration =
  (target: string[]) =>
  (event: Event): void => {
    const orchestrationId = orchestrationIdOf(event);
    if (orchestrationId !== undefined) {
      target.push(orchestrationId);
    }
  };

const rootOf = (element: HTMLElement): ShadowRoot => {
  if (element.shadowRoot === null) {
    throw new Error("missing shadow root");
  }
  return element.shadowRoot;
};

const query = <T extends Element>(
  root: ParentNode,
  selector: string,
  kind: abstract new () => T,
): T => {
  const element = root.querySelector(selector);
  if (!(element instanceof kind)) {
    throw new TypeError(`missing ${selector}`);
  }
  return element;
};

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
});

describe("issue-list", () => {
  it("renders each issue's number, title, labels and link", async () => {
    const { list } = mount({ issues: [issue()] });
    const root = rootOf(list);
    await waitFor(() => {
      expect(root.querySelectorAll(".issue")).toHaveLength(1);
    });
    expect(query(root, ".number", HTMLElement).textContent).toBe("#7");
    expect(query(root, ".title", HTMLAnchorElement).getAttribute("href")).toBe(
      "https://github.com/o/r/issues/7",
    );
    expect(query(root, ".labels", HTMLElement).textContent).toContain("bug");
    expect(query(root, ".summary", HTMLElement).textContent).toBe(
      "1 open issue",
    );
    const orchestrate = query(root, ".orchestrate", HTMLButtonElement);
    expect(orchestrate.getAttribute("aria-label")).toBe(
      "Orchestrate #7 Fix login",
    );
    expect(orchestrate.querySelector('[data-icon="play"]')).not.toBeNull();
  });

  it("groups by linked status and shows the updated date", async () => {
    const { list } = mount({
      issues: [
        issue({ updatedAt: "2026-12-01T00:00:00.000Z" }),
        issue({
          ref: "o/r#8",
          title: "Add tests",
          url: "https://github.com/o/r/issues/8",
          labels: ["tests"],
        }),
      ],
      plans: [plan()],
      runs: [plannedRun("running")],
    });
    const root = rootOf(list);
    await waitFor(() => {
      expect(root.querySelectorAll(".issue")).toHaveLength(2);
    });

    const group = (status: string) =>
      query(root, `details[data-group="${status}"]`, HTMLDetailsElement);
    expect(group("running").hidden).toBe(false);
    expect(query(group("running"), ".count", HTMLElement).textContent).toBe(
      "1",
    );
    expect(group("queued").hidden).toBe(false);
    expect(query(group("queued"), ".count", HTMLElement).textContent).toBe("1");
    expect(group("failed").hidden).toBe(true);
    expect(group("completed").hidden).toBe(true);

    expect(
      query(root, ".row-date", HTMLTimeElement).getAttribute("datetime"),
    ).toBe("2026-12-01T00:00:00.000Z");
    expect(
      query(root, '.row-icon [data-icon="running"]', SVGElement),
    ).not.toBeNull();
  });

  it("narrows by one label at a time and by text search", async () => {
    const { list } = mount({
      issues: [
        issue(),
        issue({
          ref: "o/r#8",
          title: "Add tests",
          labels: ["tests"],
          url: "https://github.com/o/r/issues/8",
        }),
      ],
    });
    const root = rootOf(list);
    await waitFor(() => {
      expect(root.querySelectorAll(".issue")).toHaveLength(2);
    });

    fireEvent.click(query(root, '[data-label="tests"]', HTMLButtonElement));
    expect(root.querySelectorAll(".issue")).toHaveLength(1);
    expect(query(root, ".summary", HTMLElement).textContent).toBe(
      "1 of 2 open issues",
    );

    fireEvent.click(query(root, '[data-label="tests"]', HTMLButtonElement));
    expect(root.querySelectorAll(".issue")).toHaveLength(2);

    fireEvent.input(query(root, ".search input", HTMLInputElement), {
      target: { value: "login" },
    });
    expect(root.querySelectorAll(".issue")).toHaveLength(1);
    expect(query(root, ".title", HTMLAnchorElement).textContent).toBe(
      "Fix login",
    );
  });

  it("dispatches orchestrate-issue with the selected issue", async () => {
    const { list } = mount({ issues: [issue()] });
    const root = rootOf(list);
    const dispatched: ListedIssue[] = [];
    list.addEventListener("orchestrate-issue", collectIssues(dispatched));
    await waitFor(() => {
      expect(root.querySelectorAll(".issue")).toHaveLength(1);
    });
    query(root, '[data-action="orchestrate"]', HTMLButtonElement).click();
    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]?.ref).toBe("o/r#7");
  });

  it("shows an issue's sub-issue count from the work graph", async () => {
    const graph: WorkGraph = {
      version: 1,
      revision: 1,
      nodes: [
        {
          id: "issue:o/r#7",
          issueRef: "o/r#7",
          contentSource: "tracker",
          title: "Fix login",
          acceptance: [],
          dependsOn: [],
        },
        {
          id: "issue:o/r#7/a",
          parentId: "issue:o/r#7",
          contentSource: "local",
          title: "A",
          acceptance: [],
          dependsOn: [],
        },
        {
          id: "issue:o/r#7/b",
          parentId: "issue:o/r#7/a",
          contentSource: "local",
          title: "B",
          acceptance: [],
          dependsOn: [],
        },
        {
          id: "issue:o/r#7/c",
          parentId: "issue:o/r#7/a",
          contentSource: "local",
          title: "C",
          acceptance: [],
          dependsOn: [],
        },
      ],
    };
    const { list } = mount({ issues: [issue()], graph });
    const root = rootOf(list);
    await waitFor(() => {
      expect(query(root, ".sub-issues", HTMLElement).textContent).toBe(
        "3 sub-issues",
      );
    });
  });

  it("joins a linked orchestration and updates its status", async () => {
    const running = plan();
    const { list } = mount({
      issues: [issue()],
      plans: [running],
      runs: [plannedRun("running")],
    });
    const root = rootOf(list);
    await waitFor(() => {
      expect(query(root, ".chip", HTMLButtonElement).textContent).toBe(
        "Running",
      );
    });
    const selected: string[] = [];
    list.addEventListener(
      "select-orchestration",
      collectOrchestration(selected),
    );
    query(root, ".chip", HTMLButtonElement).click();
    expect(selected).toStrictEqual(["orch-1"]);

    list.update(
      [
        plan({
          outcome: {
            status: "completed",
            finishedAt: new Date().toISOString(),
          },
        }),
      ],
      [plannedRun("completed")],
    );
    await waitFor(() => {
      expect(query(root, ".chip", HTMLButtonElement).textContent).toBe(
        "Completed",
      );
    });
  });

  it("shows a failed pre-plan launch linked to the issue", async () => {
    const failed: DashboardRun = {
      ...plannedRun("failed"),
      issueRef: "o/r#7",
    };
    const { list } = mount({ issues: [issue()], runs: [failed] });
    const root = rootOf(list);
    await waitFor(() => {
      expect(query(root, ".chip", HTMLButtonElement).textContent).toBe(
        "Failed",
      );
    });
    expect(query(root, ".chip", HTMLButtonElement).className).toContain(
      "failed",
    );
  });

  it("shows the backend's explanation for an unsupported tracker", async () => {
    const { list } = mount({
      issues: [],
      error:
        "The linear issue tracker has no list adapter yet. Kiln can list GitHub Issues.",
    });
    const root = rootOf(list);
    await waitFor(() => {
      expect(query(root, ".failure", HTMLElement).hidden).toBe(false);
    });
    expect(query(root, ".error", HTMLElement).textContent).toMatch(
      /GitHub Issues/u,
    );
    expect(query(root, ".empty", HTMLElement).hidden).toBe(true);
  });

  it("stops polling when closed and refreshes on focus", async () => {
    vi.useFakeTimers();
    const { list, source } = mount({ issues: [issue()] });
    const getIssues = vi.mocked(source.getIssues);
    await vi.advanceTimersByTimeAsync(0);
    expect(getIssues).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(getIssues).toHaveBeenCalledTimes(2);

    list.close();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(getIssues).toHaveBeenCalledTimes(2);

    globalThis.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(0);
    expect(getIssues).toHaveBeenCalledTimes(3);
  });

  it("publishes drafts and shows the resulting links", async () => {
    const graph: WorkGraph = {
      version: 1,
      revision: 3,
      nodes: [
        {
          id: "issue:o/r#7",
          issueRef: "o/r#7",
          contentSource: "tracker",
          title: "Fix login",
          acceptance: [],
          dependsOn: [],
        },
        {
          id: "issue:o/r#7/a",
          parentId: "issue:o/r#7",
          contentSource: "local",
          title: "API",
          acceptance: [],
          dependsOn: [],
        },
        {
          id: "issue:o/r#7/b",
          parentId: "issue:o/r#7",
          contentSource: "local",
          title: "UI",
          acceptance: [],
          dependsOn: ["issue:o/r#7/a"],
        },
      ],
    };
    const { list, source } = mount({ issues: [issue()], graph });
    const root = rootOf(list);
    await waitFor(() => {
      expect(root.querySelector(".publish-drafts")).not.toBeNull();
    });
    const button = query(root, ".publish-drafts", HTMLButtonElement);
    expect(button.textContent).toBe("Publish 2");
    fireEvent.click(button);

    const dialog = query(root, ".publish-dialog", HTMLDialogElement);
    expect(dialog.open).toBe(true);
    expect(dialog.querySelectorAll(".publish-draft")).toHaveLength(2);

    const published: PublishWorkGraphResult = {
      graph: {
        version: 1,
        revision: 4,
        nodes: [
          {
            id: "issue:o/r#7",
            issueRef: "o/r#7",
            contentSource: "tracker",
            title: "Fix login",
            acceptance: [],
            dependsOn: [],
          },
          {
            id: "issue:o/r#7/a",
            parentId: "issue:o/r#7",
            issueRef: "o/r#8",
            contentSource: "tracker",
            title: "API",
            acceptance: [],
            dependsOn: [],
          },
          {
            id: "issue:o/r#7/b",
            parentId: "issue:o/r#7",
            issueRef: "o/r#9",
            contentSource: "tracker",
            title: "UI",
            acceptance: [],
            dependsOn: ["issue:o/r#7/a"],
          },
        ],
      },
      results: [
        {
          id: "issue:o/r#7/a",
          title: "API",
          status: "published",
          issueRef: "o/r#8",
          url: "https://github.com/o/r/issues/8",
        },
        {
          id: "issue:o/r#7/b",
          title: "UI",
          status: "published",
          issueRef: "o/r#9",
          url: "https://github.com/o/r/issues/9",
        },
      ],
    };
    vi.mocked(source.publishWorkGraph).mockResolvedValue(published);

    fireEvent.click(query(dialog, ".publish-confirm", HTMLButtonElement));
    await waitFor(() => {
      expect(dialog.querySelectorAll(".publish-result")).toHaveLength(2);
    });
    expect(vi.mocked(source.publishWorkGraph)).toHaveBeenCalledWith(
      "issue:o/r#7",
      3,
      expect.any(AbortSignal),
    );
    expect(
      query(dialog, ".publish-result a", HTMLAnchorElement).getAttribute(
        "href",
      ),
    ).toBe("https://github.com/o/r/issues/8");
    await waitFor(() => {
      expect(root.querySelector(".publish-drafts")).toBeNull();
    });
  });

  it("hides published sub-issues and counts top-level issues", async () => {
    const graph: WorkGraph = {
      version: 1,
      revision: 1,
      nodes: [
        {
          id: "issue:o/r#7",
          issueRef: "o/r#7",
          contentSource: "tracker",
          title: "Fix login",
          acceptance: [],
          dependsOn: [],
        },
        {
          id: "issue:o/r#7/a",
          parentId: "issue:o/r#7",
          issueRef: "o/r#8",
          contentSource: "tracker",
          title: "Child",
          acceptance: [],
          dependsOn: [],
        },
      ],
    };
    const { list } = mount({
      issues: [
        issue(),
        issue({
          ref: "o/r#8",
          title: "Child",
          url: "https://github.com/o/r/issues/8",
        }),
      ],
      graph,
    });
    const root = rootOf(list);
    await waitFor(() => {
      expect(root.querySelectorAll(".issue")).toHaveLength(1);
    });
    expect(root.querySelector('li[data-ref="o/r#8"]')).toBeNull();
    expect(query(root, ".summary", HTMLElement).textContent).toBe(
      "1 open issue",
    );
  });

  it("refreshes once when an orchestration finishes", async () => {
    const { list, source } = mount({
      issues: [issue()],
      plans: [plan()],
      runs: [plannedRun("running")],
    });
    const getIssues = vi.mocked(source.getIssues);
    await waitFor(() => {
      expect(getIssues).toHaveBeenCalledTimes(1);
    });
    list.update([plan()], [plannedRun("running")]);
    expect(getIssues).toHaveBeenCalledTimes(1);
    list.update(
      [
        plan({
          outcome: {
            status: "completed",
            finishedAt: new Date().toISOString(),
          },
        }),
      ],
      [plannedRun("completed")],
    );
    await waitFor(() => {
      expect(getIssues).toHaveBeenCalledTimes(2);
    });
  });
});
