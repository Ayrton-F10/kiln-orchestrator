import { expect, test } from "vitest";
import type { OrchestrationGroupModel, TaskRowModel } from "../group-runs.js";
import {
  defineOrchestrationOverview,
  OrchestrationOverview,
} from "./orchestration-overview.js";

defineOrchestrationOverview();

const createOverview = (): OrchestrationOverview => {
  const element = document.createElement("orchestration-overview");
  if (!(element instanceof OrchestrationOverview)) {
    throw new TypeError("orchestration-overview is not defined");
  }
  return element;
};

const shadowRootOf = (element: HTMLElement): ShadowRoot => {
  const root = element.shadowRoot;
  if (root === null) {
    throw new Error("missing shadow root");
  }
  return root;
};

const runIdFrom = (event: Event): string => {
  if (!("detail" in event)) {
    throw new Error("expected an event detail");
  }
  const detail: unknown = event.detail;
  if (
    typeof detail === "object" &&
    detail !== null &&
    "runId" in detail &&
    typeof detail.runId === "string"
  ) {
    return detail.runId;
  }
  throw new Error("expected a runId in the event detail");
};

const completed: TaskRowModel = {
  key: "done",
  title: "Greeting script",
  body: "",
  index: 1,
  wave: 1,
  branch: "greeting",
  dependsOn: [],
  blocked: false,
  status: "completed",
  outcome: { status: "completed", review: "skipped", noChanges: true },
  chips: [
    {
      phase: "implementer",
      label: "Implementer",
      status: "completed",
      runId: "implement",
    },
    {
      phase: "reviewer",
      label: "Reviewer",
      status: "completed",
      runId: "skip",
    },
  ],
  integration: { phase: "merger", label: "Merger", status: "completed" },
};
const failed: TaskRowModel = {
  ...completed,
  key: "failure",
  title: "Verify setup",
  index: 2,
  status: "failed",
  outcome: {
    status: "failed",
    review: "changes requested",
    detail: "Add a missing check.\nMore details.",
  },
  chips: [
    {
      phase: "re-reviewer",
      label: "Re-reviewer",
      status: "completed",
      runId: "re-review",
    },
  ],
};

test("puts failures first, distinguishes skipped reviews, and opens the relevant phase", () => {
  const overview = createOverview();
  const group: OrchestrationGroupModel = {
    orchestrationId: "orch",
    name: "Greeting",
    status: "failed",
    startedAt: "2026-11-20T13:00:00Z",
    createdAt: "2026-11-20T13:00:00Z",
    finishedAt: "2026-11-20T13:01:12Z",
    tasks: [completed, failed],
    globalChips: [],
    runIds: ["implement", "skip", "re-review"],
  };
  overview.group = group;
  const root = shadowRootOf(overview);
  expect(root.querySelector(".duration")?.textContent).toBe("1m 12s");
  const tasks = root.querySelectorAll(".task");
  expect(tasks[0].querySelector("h4")?.textContent).toBe("Verify setup");
  expect(tasks[0].querySelector(".note")?.textContent).toContain(
    "Add a missing check.",
  );
  expect(tasks[1].textContent).toContain("Already present");
  expect(tasks[1].textContent).toContain("Skipped · no diff");

  const selected: string[] = [];
  overview.addEventListener("select-run", (event) => {
    selected.push(runIdFrom(event));
  });
  tasks[0].querySelector<HTMLButtonElement>(".note button")?.click();
  expect(selected).toStrictEqual(["re-review"]);
});

test("groups a deliverable's phases under the deliverable, not under a phase", () => {
  const overview = createOverview();
  const group: OrchestrationGroupModel = {
    orchestrationId: "grouped",
    name: "Greeting",
    status: "running",
    startedAt: "2026-11-20T13:00:00Z",
    createdAt: "2026-11-20T13:00:00Z",
    tasks: [
      {
        ...completed,
        key: "first",
        title: "Build the thing",
        status: "running",
        outcome: undefined,
        chips: [
          {
            phase: "implementer",
            label: "Implementer",
            status: "completed",
            runId: "implement",
          },
          {
            phase: "reviewer",
            label: "Reviewer",
            status: "running",
            runId: "review",
          },
          { phase: "fixer", label: "Fixer", status: "queued" },
        ],
        integration: { phase: "merger", label: "Merger", status: "queued" },
      },
      { ...completed, key: "second", title: "Ship the thing", index: 2 },
    ],
    globalChips: [
      {
        phase: "planner",
        label: "Planner",
        status: "completed",
        runId: "plan",
      },
      { phase: "merger", label: "Merger", status: "queued" },
    ],
    runIds: ["plan", "implement", "review"],
  };
  overview.group = group;
  const root = shadowRootOf(overview);

  // Each deliverable holds its own phases, in phase order.
  const rows = root.querySelectorAll(".task");
  expect(rows).toHaveLength(2);
  expect(rows[0].querySelector("h4")?.textContent).toBe("Build the thing");
  expect(
    [...rows[0].querySelectorAll(".phases .phase")].map(
      (row) => row.textContent,
    ),
  ).toStrictEqual([
    "Implementer · Completed",
    "Reviewer · Running",
    "Fixer · Queued",
    "Integration · Pending",
  ]);

  // The headline says which phase the deliverable is in.
  expect(rows[0].querySelector(".task-status")?.textContent).toBe(
    "Reviewer · Running",
  );

  // A phase that has not started is greyed.
  expect(rows[0].querySelector(".phase.queued")?.textContent).toBe(
    "Fixer · Queued",
  );

  // The orchestration's own phases head the list, labelled as such.
  expect(
    [...root.querySelectorAll(".phases.orchestration .phase")].map(
      (row) => row.textContent,
    ),
  ).toStrictEqual(["Planner · Completed", "Merger · Queued"]);

  // No phase-first panel: no group lists every deliverable any more.
  expect(root.querySelector(".agent-phases")).toBeNull();
  expect(root.querySelectorAll("details[data-phase]")).toHaveLength(0);
});

test("summarizes older PR-Agent failures and titles unnamed orchestrations from the plan", () => {
  const overview = createOverview();
  overview.group = {
    orchestrationId: "legacy",
    name: "orchestrate-1795530125804",
    status: "failed",
    startedAt: "2026-11-20T13:00:00Z",
    createdAt: "2026-11-20T13:00:00Z",
    finishedAt: "2026-11-20T13:01:12Z",
    runIds: ["legacy-review"],
    globalChips: [],
    tasks: [
      {
        ...completed,
        status: "failed",
        outcome: undefined,
        integration: { phase: "merger", label: "Merger", status: "queued" },
        chips: [
          {
            phase: "reviewer",
            label: "Reviewer",
            status: "failed",
            runId: "legacy-review",
            error:
              "PR-Agent review failed: pr-agent --diff-file /tmp/example.patch failed: pr-agent: error: No diff content received (empty stdin/file)",
          },
        ],
      },
    ],
  };
  const root = shadowRootOf(overview);
  expect(root.querySelector("h2")?.textContent).toBe("Greeting script");
  expect(root.querySelector(".note")?.textContent).toContain(
    "There were no changes for PR-Agent to review.",
  );
  expect(root.querySelector(".note")?.textContent).not.toContain("--diff-file");
});
