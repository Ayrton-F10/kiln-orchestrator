import { describe, expect, it } from "vitest";
import { groupRuns } from "./group-runs.js";
import type { DashboardRun, OrchestrationPlan, PhaseKind } from "./types.js";

const meta = (orchestrationId: string, phase: PhaseKind, taskKey?: string) => ({
  orchestrationId,
  orchestrationName: "phase chips",
  phase,
  ...(taskKey === undefined
    ? {}
    : {
        taskKey,
        taskTitle: taskKey,
        wave: 1,
        taskIndex: 1,
      }),
});

const run = (
  runId: string,
  phase: PhaseKind,
  {
    overrides = {},
    taskKey,
  }: { overrides?: Partial<DashboardRun>; taskKey?: string } = {},
): DashboardRun => ({
  runId,
  label: `${phase}${taskKey === undefined ? "" : `-${taskKey}`}`,
  status: "completed",
  iteration: 1,
  startedAt: "2026-01-01T00:00:00.000Z",
  latestChanges: [],
  events: [],
  meta: meta("orch-1", phase, taskKey),
  ...overrides,
});

const plan = (
  overrides: Partial<OrchestrationPlan> = {},
): OrchestrationPlan => ({
  orchestrationId: "orch-1",
  name: "phase chips",
  createdAt: "2026-01-01T00:00:00.000Z",
  globalPhases: [],
  taskPhases: ["implementer", "reviewer"],
  tasks: [
    {
      key: "data-layer",
      title: "Data layer",
      body: "Build it.",
      branch: "data-layer",
      acceptance: [],
      dependsOn: [],
      index: 1,
      wave: 1,
    },
  ],
  ...overrides,
});

describe("groupRuns", () => {
  it("passes runs without orchestration metadata through untouched", () => {
    const { meta: _meta, ...standalone } = run("plain", "implementer");
    const grouped = groupRuns([standalone], []);
    expect(grouped.standalone).toStrictEqual([standalone]);
    expect(grouped.orchestrations).toStrictEqual([]);
  });

  it("carries the plan's issue onto the orchestration group", () => {
    const issue = {
      number: 7,
      title: "Link me",
      url: "https://github.com/o/r/issues/7",
      state: "open" as const,
    };
    const grouped = groupRuns(
      [run("planner", "planner")],
      [plan({ globalPhases: ["planner"], issueRef: "o/r#7", issue })],
    );
    expect(grouped.orchestrations[0].issueRef).toBe("o/r#7");
    expect(grouped.orchestrations[0].issue).toStrictEqual(issue);
  });

  it("keeps a failed pre-plan launch linked to its issue and failed", () => {
    const grouped = groupRuns(
      [
        run("planner", "planner", {
          overrides: {
            status: "failed",
            issueRef: "o/r#7",
            error: "Planner failed",
          },
        }),
      ],
      [],
    );
    expect(grouped.orchestrations).toHaveLength(1);
    expect(grouped.orchestrations[0]).toMatchObject({
      issueRef: "o/r#7",
      status: "failed",
      globalChips: [{ phase: "planner", status: "failed" }],
    });
  });

  it("binds runs to their declared deliverable and phase", () => {
    const grouped = groupRuns(
      [
        run("planner", "planner", { overrides: { status: "completed" } }),
        run("impl", "implementer", {
          overrides: { status: "running" },
          taskKey: "data-layer",
        }),
        run("review", "reviewer", {
          overrides: { status: "queued" },
          taskKey: "data-layer",
        }),
      ],
      [plan({ globalPhases: ["planner", "merger"] })],
    );
    expect(grouped.orchestrations).toHaveLength(1);
    const [orchestration] = grouped.orchestrations;
    expect(orchestration.name).toBe("phase chips");
    expect(orchestration.globalChips.map((chip) => chip.status)).toStrictEqual([
      "completed",
      "queued",
    ]);
    const [task] = orchestration.tasks;
    expect(task.chips.map((chip) => [chip.phase, chip.status])).toStrictEqual([
      ["implementer", "running"],
      ["reviewer", "queued"],
    ]);
    expect(orchestration.runIds).toStrictEqual(["planner", "impl", "review"]);
  });

  it("lets a failure win over a running phase, and running over completed", () => {
    const failed = groupRuns(
      [
        run("impl", "implementer", {
          overrides: { status: "completed" },
          taskKey: "data-layer",
        }),
        run("review", "reviewer", {
          overrides: { status: "failed" },
          taskKey: "data-layer",
        }),
        run("other", "implementer", {
          overrides: { status: "running" },
          taskKey: "other",
        }),
      ],
      [
        plan({
          globalPhases: ["planner"],
          taskPhases: ["implementer", "reviewer"],
          tasks: [
            ...plan().tasks,
            {
              key: "other",
              title: "Other",
              body: "",
              branch: "other",
              acceptance: [],
              dependsOn: [],
              index: 2,
              wave: 1,
            },
          ],
        }),
      ],
    );
    expect(failed.orchestrations[0].status).toBe("failed");

    const running = groupRuns(
      [
        run("impl", "implementer", {
          overrides: { status: "running" },
          taskKey: "data-layer",
        }),
      ],
      [plan()],
    );
    expect(running.orchestrations[0].status).toBe("running");

    // A queued reviewer beats a completed implementer.
    const queued = groupRuns(
      [
        run("impl", "implementer", {
          overrides: { status: "completed" },
          taskKey: "data-layer",
        }),
      ],
      [plan()],
    );
    expect(queued.orchestrations[0].status).toBe("queued");
  });

  it("marks a blocked deliverable and shows it without a run", () => {
    const grouped = groupRuns(
      [
        run("impl", "implementer", {
          overrides: { status: "failed" },
          taskKey: "data-layer",
        }),
      ],
      [
        plan({
          tasks: [
            plan().tasks[0],
            {
              key: "blocked",
              title: "Blocked",
              body: "",
              branch: "blocked",
              acceptance: [],
              dependsOn: ["data-layer"],
              index: 2,
              wave: 2,
              blocked: true,
            },
          ],
        }),
      ],
    );
    const blocked = grouped.orchestrations[0].tasks.find(
      (task) => task.key === "blocked",
    );
    expect(blocked?.blocked).toBe(true);
    expect(blocked?.chips.map((chip) => chip.status)).toStrictEqual([
      "blocked",
      "blocked",
    ]);
    expect(blocked?.status).toBe("aborted");
    expect(grouped.orchestrations[0].status).toBe("failed");
  });

  it("shows fixer and re-reviewer only once they have run", () => {
    const before = groupRuns(
      [run("impl", "implementer", { overrides: {}, taskKey: "data-layer" })],
      [plan()],
    );
    expect(
      before.orchestrations[0].tasks[0].chips.map((chip) => chip.phase),
    ).toStrictEqual(["implementer", "reviewer"]);

    const after = groupRuns(
      [
        run("impl", "implementer", { overrides: {}, taskKey: "data-layer" }),
        run("fix", "fixer", {
          overrides: { status: "running" },
          taskKey: "data-layer",
        }),
        run("re-review", "re-reviewer", {
          overrides: { status: "queued" },
          taskKey: "data-layer",
        }),
      ],
      [plan()],
    );
    expect(
      after.orchestrations[0].tasks[0].chips.map((chip) => chip.phase),
    ).toStrictEqual(["implementer", "reviewer", "fixer", "re-reviewer"]);
  });

  it("carries partial review coverage onto the chip", () => {
    const grouped = groupRuns(
      [
        run("review", "reviewer", {
          overrides: { status: "completed", partial: true },
          taskKey: "data-layer",
        }),
      ],
      [plan()],
    );
    const reviewer = grouped.orchestrations[0].tasks[0].chips.find(
      (chip) => chip.phase === "reviewer",
    );
    expect(reviewer?.partial).toBe(true);
  });

  it("matches a deliverable's integration to its own wave", () => {
    const mergeOf = (wave: number, status: DashboardRun["status"]) => ({
      overrides: {
        status,
        meta: {
          orchestrationId: "orch-1",
          orchestrationName: "phase chips",
          phase: "merger" as const,
          wave,
        },
      },
    });
    const grouped = groupRuns(
      [
        run("impl-1", "implementer", { taskKey: "first" }),
        run("merge-1", "merger", mergeOf(1, "completed")),
        run("impl-2", "implementer", {
          taskKey: "second",
          overrides: { status: "running" },
        }),
      ],
      [
        plan({
          globalPhases: ["planner", "merger"],
          tasks: [
            plan().tasks[0],
            {
              key: "second",
              title: "Second",
              body: "",
              branch: "second",
              acceptance: [],
              dependsOn: ["data-layer"],
              index: 2,
              wave: 2,
            },
          ],
        }),
      ],
    );
    const first = grouped.orchestrations[0].tasks.find(
      (task) => task.key === "data-layer",
    );
    const second = grouped.orchestrations[0].tasks.find(
      (task) => task.key === "second",
    );
    // The first wave is integrated; the second has not been yet.
    expect(first?.integration).toMatchObject({
      status: "completed",
      runId: "merge-1",
    });
    expect(second?.integration).toStrictEqual({
      phase: "merger",
      label: "Merger",
      status: "queued",
      error: undefined,
    });
  });

  it("shows a merger row for every wave", () => {
    const mergerRun = (
      runId: string,
      wave: number,
      status: DashboardRun["status"],
    ) =>
      run(runId, "merger", {
        overrides: {
          status,
          meta: {
            orchestrationId: "orch-1",
            orchestrationName: "phase chips",
            phase: "merger",
            wave,
          },
        },
      });
    const grouped = groupRuns(
      [
        run("plan", "planner"),
        mergerRun("merge-1", 1, "completed"),
        mergerRun("merge-2", 2, "completed"),
        run("impl-3", "implementer", {
          taskKey: "third",
          overrides: { status: "running" },
        }),
      ],
      [
        plan({
          globalPhases: ["planner", "merger"],
          tasks: [
            plan().tasks[0],
            {
              key: "second",
              title: "Second",
              body: "",
              branch: "second",
              acceptance: [],
              dependsOn: ["data-layer"],
              index: 2,
              wave: 2,
            },
            {
              key: "third",
              title: "Third",
              body: "",
              branch: "third",
              acceptance: [],
              dependsOn: ["second"],
              index: 3,
              wave: 3,
            },
          ],
        }),
      ],
    );
    expect(
      grouped.orchestrations[0].globalChips.map(
        (chip) => `${chip.label} ${chip.status}`,
      ),
    ).toStrictEqual([
      "Planner completed",
      "Merger · Wave 1 completed",
      "Merger · Wave 2 completed",
      "Merger · Wave 3 queued",
    ]);
  });

  it("orders deliverables by wave, then plan position", () => {
    const grouped = groupRuns(
      [],
      [
        plan({
          tasks: [
            {
              key: "second",
              title: "Second",
              body: "",
              branch: "second",
              acceptance: [],
              dependsOn: [],
              index: 2,
              wave: 1,
            },
            {
              key: "third",
              title: "Third",
              body: "",
              branch: "third",
              acceptance: [],
              dependsOn: [],
              index: 3,
              wave: 2,
            },
            {
              key: "first",
              title: "First",
              body: "",
              branch: "first",
              acceptance: [],
              dependsOn: [],
              index: 1,
              wave: 1,
            },
          ],
        }),
      ],
    );
    expect(
      grouped.orchestrations[0].tasks.map((task) => task.key),
    ).toStrictEqual(["first", "second", "third"]);
  });

  it("synthesizes a group when a run has metadata but no persisted plan", () => {
    const grouped = groupRuns(
      [run("impl", "implementer", { overrides: {}, taskKey: "data-layer" })],
      [],
    );
    expect(grouped.orchestrations).toHaveLength(1);
    expect(grouped.orchestrations[0].orchestrationId).toBe("orch-1");
    expect(grouped.orchestrations[0].tasks[0].key).toBe("data-layer");
  });
});
