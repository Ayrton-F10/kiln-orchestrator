import { expect, test } from "vitest";
import type { DashboardRun } from "../types.js";
import { defineRunDetail, RunDetail } from "./run-detail.js";
import { defineRunList, RunList } from "./run-list.js";

defineRunDetail();
defineRunList();

const shadowRootOf = (element: HTMLElement): ShadowRoot => {
  const root = element.shadowRoot;
  if (root === null) {
    throw new Error("expected an open shadow root");
  }
  return root;
};

const requireElement = <T extends Element>(
  element: T | null,
  description: string,
): T => {
  if (element === null) {
    throw new Error(`missing ${description}`);
  }
  return element;
};

const run: DashboardRun = {
  runId: "test",
  label: "Build login",
  status: "completed",
  iteration: 1,
  startedAt: "2026-11-20T13:00:00Z",
  finishedAt: "2026-11-20T13:01:12Z",
  latestChanges: [],
  events: [],
};

test("combines multiple status badges with search and clears them with All", () => {
  const list = new RunList();
  const runs: DashboardRun[] = [
    run,
    { ...run, runId: "lint", label: "Run lint", status: "failed" },
    { ...run, runId: "deploy", label: "Deploy site", status: "running" },
  ];
  list.update(runs, [], null, false);
  const root = shadowRootOf(list);
  const search = requireElement(root.querySelector("input"), "input");
  const badge = (status: string): HTMLButtonElement => {
    const selector = `button[data-status="${status}"]`;
    return requireElement(
      root.querySelector<HTMLButtonElement>(selector),
      selector,
    );
  };
  const cardCount = (): number => root.querySelectorAll("run-card").length;

  expect(cardCount()).toBe(3);
  badge("failed").click();
  badge("running").click();
  expect(cardCount()).toBe(2);
  expect(badge("failed").getAttribute("aria-pressed")).toBe("true");
  expect(badge("running").getAttribute("aria-pressed")).toBe("true");

  search.value = "LOGIN";
  search.dispatchEvent(new Event("input"));
  list.update([...runs], [], null, false);
  expect(root.querySelector(".empty")?.textContent).toMatch(/No runs match/u);
  expect(root.querySelector("input")).toBe(search);

  badge("").click();
  expect(cardCount()).toBe(1);
  expect(badge("").getAttribute("aria-pressed")).toBe("true");
  expect(badge("failed").getAttribute("aria-pressed")).toBe("false");
});

test("keeps status-group disclosure and card identity when a run changes status", () => {
  const list = new RunList();
  const running: DashboardRun = {
    ...run,
    runId: "in-flight",
    status: "running",
  };
  list.update([run, running], [], null, false);
  const root = shadowRootOf(list);
  const groupToggle = requireElement(
    root.querySelector<HTMLButtonElement>(".group-toggle"),
    ".group-toggle",
  );
  const card = root.querySelector('[data-key="run:in-flight"]');
  groupToggle.click();
  const completed = requireElement(
    root.querySelector<HTMLDetailsElement>('details[data-group="completed"]'),
    "completed group",
  );
  completed.open = false;
  const active = requireElement(
    root.querySelector<HTMLDetailsElement>('details[data-group="running"]'),
    "running group",
  );
  expect(active.contains(card)).toBe(true);

  list.update(
    [run, { ...running, status: "completed" }],
    [],
    running.runId,
    false,
  );
  expect(active.hidden).toBe(true);
  expect(completed.open).toBe(false);
  expect(completed.contains(card)).toBe(true);
  expect(completed.querySelector(".count")?.textContent).toBe("2");

  groupToggle.click();
  expect(completed.hidden).toBe(true);
  expect(root.querySelector(".flat")?.contains(card)).toBe(true);
  groupToggle.click();
  expect(completed.open).toBe(false);
});

test("keeps the activity filter during live updates and displays actual raw output", () => {
  const detail = new RunDetail();
  const timestamp = run.startedAt;
  const update: DashboardRun = {
    ...run,
    events: [
      { type: "raw", iteration: 1, timestamp, line: "<tool output>" },
      {
        type: "toolCall",
        iteration: 1,
        timestamp,
        name: "Read",
        formattedArgs: "src/main.ts",
      },
    ],
  };
  detail.run = update;
  const root = shadowRootOf(detail);
  const stream = shadowRootOf(
    requireElement(root.querySelector("agent-stream"), "agent-stream"),
  );
  const filter = requireElement(stream.querySelector("select"), "select");
  expect(root.querySelector(".duration")?.textContent).toBe("1m 12s");
  expect(stream.querySelector(".message")?.textContent).toContain(
    "src/main.ts",
  );
  expect(stream.querySelectorAll(".event")).toHaveLength(1);

  filter.value = "raw";
  filter.dispatchEvent(new Event("change"));
  detail.run = { ...update, iteration: 2 };
  expect(filter.value).toBe("raw");
  expect(stream.querySelector(".message")?.textContent).toBe("<tool output>");
  expect(root.querySelector("agent-stream")?.shadowRoot).toBe(stream);
});

test("formats reviewer output while displaying HTML as literal text", () => {
  const detail = new RunDetail();
  detail.run = {
    ...run,
    meta: {
      phase: "reviewer",
      orchestrationId: "orch",
      orchestrationName: "Review changes",
    },
    events: [
      {
        type: "text",
        iteration: 1,
        timestamp: run.startedAt,
        message:
          "## Findings\n\n- **Missing check** in `src/example.ts`\n- <img src=x onerror=alert(1)>",
      },
    ],
  };
  const activity = detail.shadowRoot?.querySelector("agent-stream")?.shadowRoot;
  expect(activity?.querySelector("h4")?.textContent).toBe("Findings");
  expect(activity?.querySelector("li strong")?.textContent).toBe(
    "Missing check",
  );
  expect(activity?.querySelector("li code")?.textContent).toBe(
    "src/example.ts",
  );
  expect(activity?.querySelector("img")).toBeNull();
  expect(activity?.querySelector("li:last-child")?.textContent).toContain(
    "<img src=x",
  );
});

test("filters archived orchestrations and keeps custom tags separate from status", () => {
  const list = new RunList();
  const orchestrated = (id: string): DashboardRun => ({
    ...run,
    runId: id,
    meta: { orchestrationId: id, orchestrationName: id, phase: "planner" },
  });
  list.update(
    [orchestrated("active"), orchestrated("archived"), run],
    [],
    null,
    false,
    null,
    [
      { orchestrationId: "active", tags: ["Failed"], archived: false },
      { orchestrationId: "archived", tags: ["Wave 2"], archived: true },
    ],
  );
  const root = shadowRootOf(list);
  const active = '[data-key="orchestration:active"]';
  const archived = '[data-key="orchestration:archived"]';
  expect(root.querySelector(active)).not.toBeNull();
  expect(root.querySelector(archived)).toBeNull();

  const tags = requireElement(
    root.querySelector<HTMLDetailsElement>(".tag-filter"),
    ".tag-filter",
  );
  tags.open = true;
  requireElement(
    tags.querySelector<HTMLButtonElement>('button[data-tag="failed"]'),
    "failed tag",
  ).click();
  expect(tags.open).toBe(false);
  expect(root.querySelector(active)).not.toBeNull();
  expect(root.querySelector("run-card")).toBeNull();

  const failedStatus = requireElement(
    root.querySelector<HTMLButtonElement>('button[data-status="failed"]'),
    "failed status",
  );
  failedStatus.click();
  expect(root.querySelector(active)).toBeNull();
  failedStatus.click();
  requireElement(
    root.querySelector<HTMLButtonElement>(".archive-filter"),
    ".archive-filter",
  ).click();
  expect(root.querySelector(active)).toBeNull();
  expect(root.querySelector(archived)).not.toBeNull();
  expect(tags.querySelector(".tag-selection")?.textContent).toBe("All tags");
  expect(root.querySelector(".archive-filter .view-count")?.textContent).toBe(
    "1",
  );
  requireElement(
    root.querySelector<HTMLButtonElement>(".active-filter"),
    ".active-filter",
  ).click();
  expect(root.querySelector(active)).not.toBeNull();
});
