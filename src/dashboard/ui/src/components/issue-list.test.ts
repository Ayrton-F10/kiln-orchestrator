import { fireEvent, waitFor } from "@testing-library/dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isListedIssue } from "../data-source.js";
import type { DataSource } from "../data-source.js";
import type {
  DashboardRun,
  ListedIssue,
  OrchestrationPlan,
  WorkGraph,
} from "../types.js";
import { defineIssueList, IssueList } from "./issue-list.js";

defineIssueList();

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
): Pick<DataSource, "getIssues" | "getWorkGraph"> => ({
  getIssues: vi.fn<DataSource["getIssues"]>(async () => ({
    tracker: "github-issues",
    issues,
    ...(error === undefined ? {} : { error }),
  })),
  getWorkGraph: vi.fn<DataSource["getWorkGraph"]>(async () => ({
    graph: graph ?? { version: 1, revision: 0, nodes: [] },
  })),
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
  source: Pick<DataSource, "getIssues" | "getWorkGraph">;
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
