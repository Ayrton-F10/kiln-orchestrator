import { expect, it } from "vitest";
import type { DashboardRun } from "../types.js";
import { defineRunDetail, type RunDetail } from "./run-detail.js";
import { defineRunList, type RunList } from "./run-list.js";

defineRunDetail();
defineRunList();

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

it("combines multiple status badges with search and clears them with All", () => {
  const list = document.createElement("run-list") as RunList;
  const runs: DashboardRun[] = [
    run,
    { ...run, runId: "lint", label: "Run lint", status: "failed" },
    { ...run, runId: "deploy", label: "Deploy site", status: "running" },
  ];
  list.update(runs, [], null, false);
  const root = list.shadowRoot!;
  const search = root.querySelector("input")!;
  const badge = (status: string): HTMLButtonElement =>
    root.querySelector(`button[data-status="${status}"]`)!;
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
  expect(root.querySelector(".empty")?.textContent).toMatch(/No runs match/);
  expect(root.querySelector("input")).toBe(search);

  badge("").click();
  expect(cardCount()).toBe(1);
  expect(badge("").getAttribute("aria-pressed")).toBe("true");
  expect(badge("failed").getAttribute("aria-pressed")).toBe("false");
});

it("keeps status-group disclosure and card identity when a run changes status", () => {
  const list = document.createElement("run-list") as RunList;
  const running: DashboardRun = {
    ...run,
    runId: "in-flight",
    status: "running",
  };
  list.update([run, running], [], null, false);
  const root = list.shadowRoot!;
  const groupToggle = root.querySelector<HTMLButtonElement>(".group-toggle")!;
  const card = root.querySelector('[data-key="run:in-flight"]');
  groupToggle.click();
  const completed = root.querySelector<HTMLDetailsElement>(
    'details[data-group="completed"]',
  )!;
  completed.open = false;
  const active = root.querySelector<HTMLDetailsElement>(
    'details[data-group="running"]',
  )!;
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

it("keeps the activity filter during live updates and displays actual raw output", () => {
  const detail = document.createElement("run-detail") as RunDetail;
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
  const root = detail.shadowRoot!;
  const stream = root.querySelector("agent-stream")!.shadowRoot!;
  const filter = stream.querySelector("select")!;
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

it("formats reviewer output while displaying HTML as literal text", () => {
  const detail = document.createElement("run-detail") as RunDetail;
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

it("filters archived orchestrations and keeps custom tags separate from status", () => {
  const list = document.createElement("run-list") as RunList;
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
  const root = list.shadowRoot!;
  const active = '[data-key="orchestration:active"]';
  const archived = '[data-key="orchestration:archived"]';
  expect(root.querySelector(active)).toBeTruthy();
  expect(root.querySelector(archived)).toBeNull();

  const tags = root.querySelector<HTMLDetailsElement>(".tag-filter")!;
  tags.open = true;
  tags.querySelector<HTMLButtonElement>('button[data-tag="failed"]')!.click();
  expect(tags.open).toBe(false);
  expect(root.querySelector(active)).toBeTruthy();
  expect(root.querySelector("run-card")).toBeNull();

  const failedStatus = root.querySelector<HTMLButtonElement>(
    'button[data-status="failed"]',
  )!;
  failedStatus.click();
  expect(root.querySelector(active)).toBeNull();
  failedStatus.click();
  root.querySelector<HTMLButtonElement>(".archive-filter")!.click();
  expect(root.querySelector(active)).toBeNull();
  expect(root.querySelector(archived)).toBeTruthy();
  expect(tags.querySelector(".tag-selection")?.textContent).toBe("All tags");
  expect(root.querySelector(".archive-filter .view-count")?.textContent).toBe(
    "1",
  );
  root.querySelector<HTMLButtonElement>(".active-filter")!.click();
  expect(root.querySelector(active)).toBeTruthy();
});
