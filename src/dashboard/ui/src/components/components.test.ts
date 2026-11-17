import { describe, expect, it } from "vitest";
import { defineStatusBadge } from "./status-badge.js";
import { defineSwimlane } from "./swimlane.js";
import type { DashboardRun } from "../types.js";

defineStatusBadge();
defineSwimlane();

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

describe("swim-lane", () => {
  it("summarizes runs in an aria-label and hides decorative bars", () => {
    const lane = document.createElement("swim-lane") as HTMLElement & {
      runs: DashboardRun[];
    };
    lane.runs = [
      run({ label: "fix-login-bug", status: "running" }),
      run({ runId: "r2", label: "add-tests", status: "completed" }),
    ];
    document.body.append(lane);
    const container = lane.shadowRoot?.querySelector(".swimlane");
    expect(container?.getAttribute("role")).toBe("img");
    expect(container?.getAttribute("aria-label")).toContain(
      "fix-login-bug running",
    );
    expect(container?.getAttribute("aria-label")).toContain(
      "add-tests completed",
    );
    expect(
      container?.querySelectorAll(".segment[aria-hidden='true']").length,
    ).toBeGreaterThan(0);
  });

  it("handles the empty state", () => {
    const lane = document.createElement("swim-lane") as HTMLElement & {
      runs: DashboardRun[];
    };
    lane.runs = [];
    document.body.append(lane);
    expect(lane.shadowRoot?.querySelector(".empty")?.textContent).toContain(
      "No parallel runs",
    );
  });
});
