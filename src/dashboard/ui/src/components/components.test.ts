import { describe, expect, it } from "vitest";
import { groupRuns } from "../group-runs.js";
import type { DashboardRun, OrchestrationPlan } from "../types.js";
import { defineOrchestrationCard } from "./orchestration-card.js";
import { definePhaseChip } from "./phase-chip.js";
import { defineStatusBadge } from "./status-badge.js";

defineStatusBadge();
definePhaseChip();
defineOrchestrationCard();

const run = (overrides: Partial<DashboardRun> = {}): DashboardRun => ({
  runId: "r1",
  label: "fix-login-bug",
  status: "running",
  iteration: 2,
  startedAt: new Date().toISOString(),
  latestChanges: [],
  events: [],
  ...overrides,
});

const plan = (
  overrides: Partial<OrchestrationPlan> = {},
): OrchestrationPlan => ({
  orchestrationId: "orch-1",
  name: "phase chips",
  createdAt: new Date().toISOString(),
  globalPhases: ["planner", "merger"],
  taskPhases: ["implementer", "reviewer"],
  tasks: [
    {
      key: "data-layer",
      title: "Data layer",
      body: "Build the grouping model.",
      branch: "data-layer",
      acceptance: [],
      dependsOn: [],
      index: 1,
      wave: 1,
    },
    {
      key: "presentation",
      title: "Presentation",
      body: "Render the chips.",
      branch: "presentation",
      acceptance: [],
      dependsOn: ["data-layer"],
      index: 2,
      wave: 2,
    },
  ],
  ...overrides,
});

const orchestrationRuns = (): DashboardRun[] => [
  run({
    runId: "orch-1:planner",
    label: "planner",
    status: "completed",
    meta: {
      orchestrationId: "orch-1",
      orchestrationName: "phase chips",
      phase: "planner",
    },
  }),
  run({
    runId: "orch-1:implementer:data-layer",
    label: "implementer-data-layer",
    status: "running",
    meta: {
      orchestrationId: "orch-1",
      orchestrationName: "phase chips",
      phase: "implementer",
      taskKey: "data-layer",
      taskTitle: "Data layer",
      wave: 1,
      taskIndex: 1,
    },
  }),
];

describe("status-badge", () => {
  it("renders the current status", () => {
    const badge = document.createElement("status-badge");
    badge.setAttribute("status", "failed");
    document.body.append(badge);
    expect(badge.shadowRoot?.textContent).toContain("failed");
    expect(badge.shadowRoot?.querySelector(".badge")?.className).toContain(
      "failed",
    );
  });
});

describe("phase-chip", () => {
  it("shows its label and status, and hides the name only in compact mode", () => {
    const chip = document.createElement("phase-chip");
    chip.setAttribute("phase", "reviewer");
    chip.setAttribute("status", "completed");
    chip.setAttribute("label", "Reviewer");
    chip.setAttribute("run-id", "r1");
    document.body.append(chip);

    expect(chip.shadowRoot?.querySelector(".name")?.textContent).toBe(
      "Reviewer",
    );
    expect(chip.shadowRoot?.querySelector(".chip")?.className).toContain(
      "completed",
    );

    chip.setAttribute("compact", "");
    expect(chip.shadowRoot?.querySelector(".chip")?.className).toContain(
      "compact",
    );
    expect(
      chip.shadowRoot?.querySelector(".chip")?.getAttribute("aria-label"),
    ).toContain("Reviewer");
  });

  it("never compacts a failed chip", () => {
    const chip = document.createElement("phase-chip");
    chip.setAttribute("phase", "fixer");
    chip.setAttribute("status", "failed");
    chip.setAttribute("compact", "");
    document.body.append(chip);
    expect(chip.shadowRoot?.querySelector(".chip")?.className).not.toContain(
      "compact",
    );
  });

  it("selects its run and marks partial coverage by shape", () => {
    const chip = document.createElement("phase-chip");
    chip.setAttribute("phase", "reviewer");
    chip.setAttribute("status", "completed");
    chip.setAttribute("run-id", "orch-1:reviewer:data-layer");
    chip.setAttribute("partial", "");
    document.body.append(chip);
    const events: string[] = [];
    chip.addEventListener("select-run", (event) => {
      events.push((event as CustomEvent<{ runId: string }>).detail.runId);
    });
    (chip.shadowRoot?.querySelector(".chip") as HTMLButtonElement).click();
    expect(events).toStrictEqual(["orch-1:reviewer:data-layer"]);
    expect(chip.shadowRoot?.querySelector(".chip")?.className).toContain(
      "partial",
    );
  });
});

describe("orchestration-card", () => {
  it("renders a collapsible parent, one row per deliverable, and every chip", () => {
    const grouped = groupRuns(orchestrationRuns(), [plan()]);
    const card = document.createElement("orchestration-card") as HTMLElement & {
      group: (typeof grouped.orchestrations)[number];
      selectedRunId: string | null;
    };
    card.group = grouped.orchestrations[0]!;
    document.body.append(card);

    const parent = card.shadowRoot?.querySelector(".parent");
    expect(parent?.getAttribute("aria-expanded")).toBe("true");
    expect(card.shadowRoot?.textContent).toContain("phase chips");
    expect(card.shadowRoot?.querySelectorAll(".task-row")).toHaveLength(2);
    // Planner + merger globally, then implementer + reviewer per deliverable.
    expect(card.shadowRoot?.querySelectorAll("phase-chip")).toHaveLength(6);

    (parent as HTMLButtonElement).click();
    expect(
      card.shadowRoot?.querySelector(".parent")?.getAttribute("aria-expanded"),
    ).toBe("false");
    expect(card.shadowRoot?.querySelector(".body")?.className).toContain(
      "hidden",
    );
  });

  it("opens one description at a time beneath its task row", () => {
    const grouped = groupRuns(orchestrationRuns(), [plan()]);
    const card = document.createElement("orchestration-card") as HTMLElement & {
      group: (typeof grouped.orchestrations)[number];
      selectedRunId: string | null;
    };
    card.group = grouped.orchestrations[0]!;
    document.body.append(card);

    const rows = () =>
      [
        ...(card.shadowRoot?.querySelectorAll(".task-row") ?? []),
      ] as HTMLButtonElement[];
    rows()[0]!.click();
    expect(rows()[0]!.getAttribute("aria-expanded")).toBe("true");
    expect(
      card.shadowRoot?.querySelector(".description")?.textContent,
    ).toContain("Build the grouping model.");

    rows()[1]!.click();
    expect(rows()[0]!.getAttribute("aria-expanded")).toBe("false");
    expect(rows()[1]!.getAttribute("aria-expanded")).toBe("true");
  });

  it("forwards a chip click as a select-run event", () => {
    const grouped = groupRuns(orchestrationRuns(), [plan()]);
    const card = document.createElement("orchestration-card") as HTMLElement & {
      group: (typeof grouped.orchestrations)[number];
      selectedRunId: string | null;
    };
    card.group = grouped.orchestrations[0]!;
    document.body.append(card);

    const selected: string[] = [];
    document.addEventListener("select-run", (event) => {
      selected.push((event as CustomEvent<{ runId: string }>).detail.runId);
    });
    const chip = card.shadowRoot?.querySelector(
      "phase-chip[run-id]",
    ) as HTMLElement & { shadowRoot: ShadowRoot | null };
    (chip.shadowRoot?.querySelector(".chip") as HTMLButtonElement).click();
    expect(selected).toStrictEqual(["orch-1:planner"]);
  });
});
