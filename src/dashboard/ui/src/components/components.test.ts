import { describe, expect, it, test, vi } from "vitest";
import type { OrchestrationGroupModel } from "../group-runs.js";
import { groupRuns } from "../group-runs.js";
import type { DashboardRun, ListedIssue, OrchestrationPlan } from "../types.js";
import { defineOrchestrateForm, OrchestrateForm } from "./orchestrate-form.js";
import {
  defineOrchestrationCard,
  OrchestrationCard,
} from "./orchestration-card.js";
import { definePhaseChip } from "./phase-chip.js";
import { defineStatusBadge } from "./status-badge.js";
import { defineRunDetail, RunDetail } from "./run-detail.js";

defineStatusBadge();
definePhaseChip();
defineOrchestrationCard();
defineRunDetail();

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

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const detailString = (event: Event, key: string): string => {
  if (!(event instanceof CustomEvent)) {
    throw new TypeError("expected a CustomEvent");
  }
  const detail: unknown = event.detail;
  if (!isRecord(detail)) {
    throw new Error("expected an object detail");
  }
  const value = detail[key];
  if (typeof value !== "string") {
    throw new TypeError(`expected ${key}`);
  }
  return value;
};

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

const firstOrchestration = (
  plans: OrchestrationPlan[],
): OrchestrationGroupModel => {
  const [group] = groupRuns(orchestrationRuns(), plans).orchestrations;
  if (group === undefined) {
    throw new Error("expected an orchestration");
  }
  return group;
};

const cardFor = (group: OrchestrationGroupModel): OrchestrationCard => {
  const card = new OrchestrationCard();
  card.group = group;
  document.body.append(card);
  return card;
};

const taskRow = (card: OrchestrationCard, index: number): HTMLButtonElement => {
  const rows =
    shadowRootOf(card).querySelectorAll<HTMLButtonElement>(".task-row");
  const row = rows[index];
  if (row === undefined) {
    throw new Error(`missing task row ${index}`);
  }
  return row;
};

const jsonBody = (init: RequestInit | undefined): unknown => {
  const body = init?.body;
  if (typeof body !== "string") {
    throw new TypeError("expected a JSON string body");
  }
  const parsed: unknown = JSON.parse(body);
  return parsed;
};

const orchestrateFetcher = (pending: Promise<Response>) => {
  const routes = new Map<string, Promise<Response>>([
    ["/api/orchestrate", pending],
    [
      "/api/agents",
      Promise.resolve(
        Response.json([{ name: "opencode", defaultModel: "default" }]),
      ),
    ],
    [
      "/api/config?cwd=%2Fdemo",
      Promise.resolve(
        Response.json({ model: "custom/example", reviewAgent: "builtin" }),
      ),
    ],
  ]);
  return vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(
    (url) =>
      routes.get(url) ??
      Promise.resolve(
        Response.json({
          available: false,
          output: "AuthenticationError: Bearer fixture-secret",
        }),
      ),
  );
};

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
      events.push(detailString(event, "runId"));
    });
    requireElement(
      shadowRootOf(chip).querySelector<HTMLButtonElement>(".chip"),
      ".chip",
    ).click();
    expect(events).toStrictEqual(["orch-1:reviewer:data-layer"]);
    expect(chip.shadowRoot?.querySelector(".chip")?.className).toContain(
      "partial",
    );
  });
});

describe("orchestration-card", () => {
  it("renders a collapsible parent, one row per deliverable, and every chip", () => {
    const card = cardFor(firstOrchestration([plan()]));
    const root = shadowRootOf(card);

    const parent = requireElement(
      root.querySelector<HTMLButtonElement>(".disclosure"),
      ".disclosure",
    );
    expect(parent.getAttribute("aria-expanded")).toBe("true");
    expect(root.textContent).toContain("phase chips");
    expect(root.querySelectorAll(".task-row")).toHaveLength(2);
    // Planner + merger globally, then implementer + reviewer per deliverable.
    expect(root.querySelectorAll("phase-chip")).toHaveLength(6);
    expect(
      root.querySelector('.task > .chips phase-chip[phase="implementer"]'),
    ).not.toBeNull();

    const selected: string[] = [];
    card.addEventListener("select-orchestration", (event) => {
      selected.push(detailString(event, "orchestrationId"));
    });
    requireElement(
      root.querySelector<HTMLButtonElement>(".overview"),
      ".overview",
    ).click();
    expect(selected).toStrictEqual(["orch-1"]);
    expect(parent.getAttribute("aria-expanded")).toBe("true");
    parent.click();
    expect(selected).toStrictEqual(["orch-1"]);
    expect(
      root.querySelector(".disclosure")?.getAttribute("aria-expanded"),
    ).toBe("false");
    expect(root.querySelector(".body")?.className).toContain("hidden");
  });

  it("links the orchestration's issue when one is set", () => {
    const card = cardFor(
      firstOrchestration([
        plan({
          issueRef: "o/r#7",
          issue: {
            number: 7,
            title: "Link me",
            url: "https://github.com/o/r/issues/7",
            state: "open",
          },
        }),
      ]),
    );
    const root = shadowRootOf(card);

    const link = root.querySelector("issue-link");
    expect(link?.getAttribute("href")).toBe("https://github.com/o/r/issues/7");
    expect(link?.getAttribute("label")).toBe("#7 Link me");
  });

  it("falls back to the raw issue reference when unresolved", () => {
    const card = cardFor(firstOrchestration([plan({ issueRef: "o/r#7" })]));
    const root = shadowRootOf(card);

    const link = root.querySelector("issue-link");
    expect(link?.getAttribute("href")).toBeNull();
    expect(link?.getAttribute("label")).toBe("o/r#7");
  });

  it("opens one description at a time beneath its task row", () => {
    const card = cardFor(firstOrchestration([plan()]));
    const root = shadowRootOf(card);

    taskRow(card, 0).click();
    expect(taskRow(card, 0).getAttribute("aria-expanded")).toBe("true");
    expect(root.querySelector(".description")?.textContent).toContain(
      "Build the grouping model.",
    );

    taskRow(card, 1).click();
    expect(taskRow(card, 0).getAttribute("aria-expanded")).toBe("false");
    expect(taskRow(card, 1).getAttribute("aria-expanded")).toBe("true");
  });

  it("forwards a chip click as a select-run event", () => {
    const card = cardFor(firstOrchestration([plan()]));

    const selected: string[] = [];
    document.addEventListener("select-run", (event) => {
      selected.push(detailString(event, "runId"));
    });
    const chip = requireElement(
      shadowRootOf(card).querySelector<HTMLElement>("phase-chip[run-id]"),
      "phase-chip",
    );
    requireElement(
      shadowRootOf(chip).querySelector<HTMLButtonElement>(".chip"),
      ".chip",
    ).click();
    expect(selected).toStrictEqual(["orch-1:planner"]);
  });
});

describe("run-detail", () => {
  it("offers rerun only for a resumable failure and shows its request error", async () => {
    const detail = new RunDetail();
    const rerun = vi.fn<(runId: string) => Promise<void>>(async () => {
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

  it("shows the job's attempts and incidents for the selected orchestration", async () => {
    const detail = new RunDetail();
    detail.job = async () => ({
      job: {
        id: "job-1",
        status: "failed",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:01:00.000Z",
        maxAttempts: 3,
      },
      attempts: [
        {
          attempt: 1,
          status: "failed",
          startedAt: "2026-01-01T00:00:00.000Z",
          error: "boom",
        },
      ],
      incidents: [
        {
          id: "incident-1",
          kind: "dead_letter",
          status: "open",
          detail: "too many failures",
          createdAt: "2026-01-01T00:01:00.000Z",
        },
      ],
    });
    detail.run = run({
      status: "failed",
      meta: {
        orchestrationId: "job-1",
        orchestrationName: "demo",
        phase: "implementer",
      },
    });
    await vi.waitFor(() => {
      const text = detail.shadowRoot?.querySelector(".job")?.textContent;
      expect(text).toContain("Attempts (1/3)");
      expect(text).toContain("dead_letter");
      expect(text).toContain("too many failures");
    });
  });
});

test("shows the exact launch values while waiting and restores the form after failure", async () => {
  defineOrchestrateForm();
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  const fetcher = orchestrateFetcher(pending);
  vi.stubGlobal("fetch", fetcher);
  try {
    const element = new OrchestrateForm();
    document.body.append(element);
    element.prepare("/demo", "Demo");
    const root = shadowRootOf(element);
    await vi.waitFor(() => {
      expect(
        root.querySelector<HTMLInputElement>('[name="customModel"]')?.value,
      ).toBe("custom/example");
    });
    const prompt = requireElement(root.querySelector("textarea"), "textarea");
    prompt.value = "Write the task";
    prompt.dispatchEvent(new Event("input"));
    requireElement(
      root.querySelector<HTMLInputElement>('[name="name"]'),
      "name",
    ).value = "Example run";
    requireElement(
      root.querySelector<HTMLInputElement>('[name="issue"]'),
      "issue",
    ).value = "o/r#7";
    requireElement(
      root.querySelector<HTMLButtonElement>('[type="submit"]'),
      "submit",
    ).click();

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
      jsonBody(
        fetcher.mock.calls.find(([url]) => url === "/api/orchestrate")?.[1],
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
    await vi.waitFor(() => {
      expect(root.querySelector(".launch h3")?.textContent).toBe(
        "Orchestration could not start",
      );
    });
    expect(root.querySelector(".launch-status")?.textContent).toMatch(
      /provider rejected/iu,
    );
    expect(root.textContent).not.toContain("fixture-secret");
    requireElement(
      root.querySelector<HTMLButtonElement>(".launch-action"),
      ".launch-action",
    ).click();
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

test("prefills name, issue and prompt from an issue row", async () => {
  defineOrchestrateForm();
  const pending = new Promise<Response>(() => {});
  const fetcher = orchestrateFetcher(pending);
  vi.stubGlobal("fetch", fetcher);
  const issue: ListedIssue = {
    ref: "owner/repo#42",
    title: "Fix login redirect",
    body: "The form sends users to the wrong page.",
    url: "https://github.com/owner/repo/issues/42",
    state: "open",
    labels: ["bug"],
  };
  try {
    const element = new OrchestrateForm();
    document.body.append(element);
    element.prepare("/demo", "Demo", issue);
    const root = shadowRootOf(element);
    await vi.waitFor(() => {
      expect(
        root.querySelector<HTMLInputElement>('[name="customModel"]')?.value,
      ).toBe("custom/example");
    });
    expect(root.querySelector<HTMLInputElement>('[name="name"]')?.value).toBe(
      "fix-login-redirect",
    );
    expect(root.querySelector<HTMLInputElement>('[name="issue"]')?.value).toBe(
      "owner/repo#42",
    );
    expect(root.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe(
      "# Fix login redirect\n\nhttps://github.com/owner/repo/issues/42\n\nThe form sends users to the wrong page.",
    );
    expect(
      root.querySelector<HTMLButtonElement>('[type="submit"]')?.disabled,
    ).toBe(false);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("surfaces the preflight reason when the launch is rejected", async () => {
  defineOrchestrateForm();
  const preflight =
    "The Jujutsu working copy has uncommitted changes. Commit or stash your changes before orchestrating.";
  const fetcher = orchestrateFetcher(
    Promise.resolve(Response.json({ error: preflight }, { status: 400 })),
  );
  vi.stubGlobal("fetch", fetcher);
  try {
    const element = new OrchestrateForm();
    document.body.append(element);
    element.prepare("/demo", "Demo");
    const root = shadowRootOf(element);
    await vi.waitFor(() => {
      expect(
        root.querySelector<HTMLInputElement>('[name="customModel"]')?.value,
      ).toBe("custom/example");
    });
    const prompt = requireElement(root.querySelector("textarea"), "textarea");
    prompt.value = "Write the task";
    prompt.dispatchEvent(new Event("input"));
    requireElement(
      root.querySelector<HTMLButtonElement>('[type="submit"]'),
      "submit",
    ).click();

    await vi.waitFor(() => {
      expect(root.querySelector(".launch h3")?.textContent).toBe(
        "Orchestration could not start",
      );
    });
    expect(root.querySelector(".launch-status")?.textContent).toBe(preflight);
  } finally {
    vi.unstubAllGlobals();
  }
});
