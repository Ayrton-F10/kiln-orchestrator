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

it("filters history by search and status without rewriting the filter controls", () => {
  const list = document.createElement("run-list") as RunList;
  const runs: DashboardRun[] = [
    run,
    { ...run, runId: "lint", label: "Run lint", status: "failed" },
  ];
  list.update(runs, [], null, false);
  const root = list.shadowRoot!;
  const search = root.querySelector("input")!;
  const status = root.querySelector("select")!;
  expect(root.querySelectorAll("run-card")).toHaveLength(2);

  search.value = "LOGIN";
  search.dispatchEvent(new Event("input"));
  expect(root.querySelectorAll("run-card")).toHaveLength(1);
  status.value = "failed";
  status.dispatchEvent(new Event("change"));
  list.update([...runs], [], null, false);
  expect(root.querySelector(".empty")?.textContent).toMatch(/No runs match/);
  expect(root.querySelector("input")).toBe(search);

  search.value = "";
  search.dispatchEvent(new Event("input"));
  expect(root.querySelectorAll("run-card")).toHaveLength(1);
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
