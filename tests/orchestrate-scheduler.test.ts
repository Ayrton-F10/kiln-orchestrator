import { describe, expect, it } from "vitest";
import {
  expandPlan,
  parsePlan,
  planOrchestrationWaves,
} from "@f10-io/kiln-orchestrator";
import type { OrchestrateTask, PlanNode } from "@f10-io/kiln-orchestrator";

const task = (
  key: string,
  dependsOn: readonly string[] = [],
): OrchestrateTask => ({
  key,
  title: `Title ${key}`,
  body: `Body ${key}`,
  acceptance: [`Accept ${key}`],
  dependsOn,
  branch: `sandcastle/${key}`,
});

const leaf = (key: string, dependsOn: readonly string[] = []): PlanNode => ({
  key,
  title: `Title ${key}`,
  body: `Body ${key}`,
  acceptance: [`Accept ${key}`],
  dependsOn,
  branch: `sandcastle/${key}`,
});

const group = (
  key: string,
  children: readonly PlanNode[],
  dependsOn: readonly string[] = [],
): PlanNode => ({
  key,
  title: `Group ${key}`,
  acceptance: [],
  dependsOn,
  children,
});

describe("parsePlan and expandPlan", () => {
  it("expands groups into their leaves in depth-first order", () => {
    const tree = parsePlan({
      tasks: [group("g", [leaf("a"), leaf("b", ["a"])]), leaf("c", ["g"])],
    });

    const tasks = expandPlan(tree);

    expect(tasks.map((item) => item.key)).toStrictEqual(["a", "b", "c"]);
    expect(tasks.map((item) => item.dependsOn)).toStrictEqual([
      [],
      ["a"],
      ["a", "b"],
    ]);
  });

  it("inherits a group's dependencies into every leaf", () => {
    const tree = parsePlan({
      tasks: [
        leaf("setup"),
        group("g", [leaf("a"), group("inner", [leaf("b")], ["a"])], ["setup"]),
      ],
    });

    const tasks = expandPlan(tree);

    expect(tasks.find((item) => item.key === "a")?.dependsOn).toStrictEqual([
      "setup",
    ]);
    expect(tasks.find((item) => item.key === "b")?.dependsOn).toStrictEqual([
      "a",
      "setup",
    ]);
  });

  it("leaves a flat plan unchanged", () => {
    const tasks = expandPlan(
      parsePlan({ tasks: [leaf("a"), leaf("b", ["a"])] }),
    );

    expect(tasks).toStrictEqual([task("a"), task("b", ["a"])]);
  });

  it("rejects a group with a body and a leaf without one", () => {
    expect(() =>
      parsePlan({ tasks: [{ ...group("g", [leaf("a")]), body: "Work." }] }),
    ).toThrow(/must not have a body or branch/u);
    expect(() =>
      parsePlan({
        tasks: [{ key: "a", title: "A", acceptance: [], dependsOn: [] }],
      }),
    ).toThrow(/must be a group with children or a deliverable/u);
  });

  it("rejects duplicate keys, unknown dependencies and cycles", () => {
    expect(() => parsePlan({ tasks: [leaf("a"), leaf("a")] })).toThrow(
      /duplicate task keys/u,
    );
    expect(() => parsePlan({ tasks: [leaf("a", ["missing"])] })).toThrow(
      /unknown task missing/u,
    );
    expect(() =>
      parsePlan({ tasks: [leaf("a", ["b"]), leaf("b", ["a"])] }),
    ).toThrow(/cycle/u);
  });

  it("rejects a dependency that becomes a self-dependency through a group", () => {
    expect(() =>
      parsePlan({ tasks: [group("g", [leaf("a", ["g"])])] }),
    ).toThrow(/cycle/u);
  });

  it("rejects a cycle created by expanding a group dependency", () => {
    expect(() =>
      parsePlan({
        tasks: [leaf("a", ["g"]), group("g", [leaf("b", ["a"])])],
      }),
    ).toThrow(/cycle/u);
  });
});

describe("planOrchestrationWaves", () => {
  it("runs independent deliverables together and respects dependencies", () => {
    const waves = planOrchestrationWaves(
      [task("a"), task("b"), task("c", ["a"]), task("d", ["b"]), task("e")],
      2,
    );

    expect(waves.map((wave) => wave.map((item) => item.key))).toStrictEqual([
      ["a", "b"],
      ["c", "d"],
      ["e"],
    ]);
  });

  it("caps each wave at the agent count without reordering tasks", () => {
    const waves = planOrchestrationWaves(
      [task("a"), task("b"), task("c"), task("d")],
      3,
    );

    expect(waves.map((wave) => wave.map((item) => item.key))).toStrictEqual([
      ["a", "b", "c"],
      ["d"],
    ]);
  });

  it("never exceeds a cap of one", () => {
    const waves = planOrchestrationWaves([task("a"), task("b")], 0);

    expect(waves.map((wave) => wave.map((item) => item.key))).toStrictEqual([
      ["a"],
      ["b"],
    ]);
  });

  it("rejects duplicate keys, unknown dependencies and cycles", () => {
    expect(() => planOrchestrationWaves([task("a"), task("a")], 2)).toThrow(
      /duplicate task keys/u,
    );
    expect(() => planOrchestrationWaves([task("a", ["missing"])], 2)).toThrow(
      /unknown task missing/u,
    );
    expect(() =>
      planOrchestrationWaves([task("a", ["b"]), task("b", ["a"])], 2),
    ).toThrow(/cycle/u);
  });
});
