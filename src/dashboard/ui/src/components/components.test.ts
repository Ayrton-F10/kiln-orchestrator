import { describe, expect, it, vi } from "vitest";
import { groupRuns } from "../group-runs.js";
import type { DashboardRun, OrchestrationPlan } from "../types.js";
import {
  defineOrchestrateForm,
  type OrchestrateForm,
} from "./orchestrate-form.js";
import { defineOrchestrationCard } from "./orchestration-card.js";
import { definePhaseChip } from "./phase-chip.js";
import { defineStatusBadge } from "./status-badge.js";
import { defineRunDetail, type RunDetail } from "./run-detail.js";

defineStatusBadge();
definePhaseChip();
defineOrchestrationCard();
defineRunDetail();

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

    const parent = card.shadowRoot?.querySelector(".disclosure");
    expect(parent?.getAttribute("aria-expanded")).toBe("true");
    expect(card.shadowRoot?.textContent).toContain("phase chips");
    expect(card.shadowRoot?.querySelectorAll(".task-row")).toHaveLength(2);
    // Planner + merger globally, then implementer + reviewer per deliverable.
    expect(card.shadowRoot?.querySelectorAll("phase-chip")).toHaveLength(6);
    expect(
      card.shadowRoot?.querySelector(
        '.task > .chips phase-chip[phase="implementer"]',
      ),
    ).toBeTruthy();

    const selected: string[] = [];
    card.addEventListener("select-orchestration", (event) => {
      selected.push(
        (event as CustomEvent<{ orchestrationId: string }>).detail
          .orchestrationId,
      );
    });
    card.shadowRoot?.querySelector<HTMLButtonElement>(".overview")?.click();
    expect(selected).toStrictEqual(["orch-1"]);
    expect(parent?.getAttribute("aria-expanded")).toBe("true");
    (parent as HTMLButtonElement).click();
    expect(selected).toStrictEqual(["orch-1"]);
    expect(
      card.shadowRoot
        ?.querySelector(".disclosure")
        ?.getAttribute("aria-expanded"),
    ).toBe("false");
    expect(card.shadowRoot?.querySelector(".body")?.className).toContain(
      "hidden",
    );
  });

  it("links the orchestration's issue when one is set", () => {
    const grouped = groupRuns(orchestrationRuns(), [
      plan({
        issueRef: "o/r#7",
        issue: {
          number: 7,
          title: "Link me",
          url: "https://github.com/o/r/issues/7",
          state: "open",
        },
      }),
    ]);
    const card = document.createElement("orchestration-card") as HTMLElement & {
      group: (typeof grouped.orchestrations)[number];
    };
    card.group = grouped.orchestrations[0]!;
    document.body.append(card);

    const link = card.shadowRoot?.querySelector("issue-link");
    expect(link?.getAttribute("href")).toBe("https://github.com/o/r/issues/7");
    expect(link?.getAttribute("label")).toBe("#7 Link me");
  });

  it("falls back to the raw issue reference when unresolved", () => {
    const grouped = groupRuns(orchestrationRuns(), [
      plan({ issueRef: "o/r#7" }),
    ]);
    const card = document.createElement("orchestration-card") as HTMLElement & {
      group: (typeof grouped.orchestrations)[number];
    };
    card.group = grouped.orchestrations[0]!;
    document.body.append(card);

    const link = card.shadowRoot?.querySelector("issue-link");
    expect(link?.getAttribute("href")).toBeNull();
    expect(link?.getAttribute("label")).toBe("o/r#7");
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

describe("run-detail", () => {
  it("offers rerun only for a resumable failure and shows its request error", async () => {
    const detail = document.createElement("run-detail") as RunDetail;
    const rerun = vi.fn(async () => {
      throw new Error("Workspace busy");
    });
    detail.rerun = rerun;
    detail.run = run({ status: "failed" });
    const button = () =>
      detail.shadowRoot?.querySelector<HTMLButtonElement>(".rerun");
    expect(button()).toBeNull();
    detail.run = run({ status: "failed", canRerun: true });
    button()?.click();
    expect(button()?.disabled).toBe(true);
    await vi.waitFor(() => {
      expect(
        detail.shadowRoot?.querySelector('[role="alert"]')?.textContent,
      ).toBe("Workspace busy");
    });
    expect(rerun).toHaveBeenCalledExactlyOnceWith("r1");
    expect(button()?.disabled).toBe(false);
    detail.run = run({ status: "running", canRerun: true });
    expect(button()).toBeNull();
  });
});

it("shows the exact launch values while waiting and restores the form after failure", async () => {
  defineOrchestrateForm();
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  const fetcher = vi.fn((url: string, _init?: RequestInit) => {
    if (url === "/api/orchestrate") return pending;
    if (url === "/api/agents")
      return Promise.resolve(
        Response.json([{ name: "opencode", defaultModel: "default" }]),
      );
    if (url === "/api/config?cwd=%2Fdemo")
      return Promise.resolve(
        Response.json({ model: "custom/example", reviewAgent: "builtin" }),
      );
    return Promise.resolve(
      Response.json({
        available: false,
        output: "AuthenticationError: Bearer fixture-secret",
      }),
    );
  });
  vi.stubGlobal("fetch", fetcher);
  try {
    const element = document.createElement(
      "orchestrate-form",
    ) as OrchestrateForm;
    document.body.append(element);
    element.prepare("/demo", "Demo");
    const root = element.shadowRoot!;
    await vi.waitFor(() =>
      expect(
        root.querySelector<HTMLInputElement>('[name="customModel"]')?.value,
      ).toBe("custom/example"),
    );
    const prompt = root.querySelector("textarea")!;
    prompt.value = "Write the task";
    prompt.dispatchEvent(new Event("input"));
    root.querySelector<HTMLInputElement>('[name="name"]')!.value =
      "Example run";
    root.querySelector<HTMLInputElement>('[name="issue"]')!.value = "o/r#7";
    root.querySelector<HTMLButtonElement>('[type="submit"]')!.click();

    expect(root.querySelector(".launch h3")?.textContent).toBe(
      "Starting orchestration…",
    );
    expect(root.querySelector(".launch-parameters")?.textContent).toContain(
      "custom/example",
    );
    expect(root.querySelector(".launch-parameters")?.textContent).toContain(
      "o/r#7",
    );
    expect(root.querySelector(".launch-prompt pre")?.textContent).toBe(
      "Write the task",
    );
    expect(
      fetcher.mock.calls.filter(([url]) => url === "/api/orchestrate"),
    ).toHaveLength(1);
    expect(
      JSON.parse(
        String(
          fetcher.mock.calls.find(([url]) => url === "/api/orchestrate")?.[1]
            ?.body,
        ),
      ),
    ).toMatchObject({ issue: "o/r#7" });
    expect(root.textContent).not.toContain("fixture-secret");
    finish(
      Response.json(
        {
          error: "PR-Agent is not available",
          detail: "AuthenticationError: Bearer fixture-secret",
        },
        { status: 400 },
      ),
    );
    await vi.waitFor(() =>
      expect(root.querySelector(".launch h3")?.textContent).toBe(
        "Orchestration could not start",
      ),
    );
    expect(root.querySelector(".launch-status")?.textContent).toMatch(
      /provider rejected/i,
    );
    expect(root.textContent).not.toContain("fixture-secret");
    root.querySelector<HTMLButtonElement>(".launch-action")!.click();
    expect(root.querySelector("textarea")?.value).toBe("Write the task");
    expect(root.querySelector<HTMLInputElement>('[name="name"]')?.value).toBe(
      "Example run",
    );
    expect(root.querySelector<HTMLInputElement>('[name="issue"]')?.value).toBe(
      "o/r#7",
    );
  } finally {
    vi.unstubAllGlobals();
  }
});
