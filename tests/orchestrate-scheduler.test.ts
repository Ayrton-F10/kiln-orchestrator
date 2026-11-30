import { describe, expect, it } from "vitest";
import { planOrchestrationWaves } from "@ai-hero/sandcastle";
import type { OrchestrateTask } from "@ai-hero/sandcastle";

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
