import { describe, expect, it } from "vitest";
import * as Kiln from "@f10-io/kiln-supervision";

describe("@f10-io/kiln-supervision package contract", () => {
  it("exports the supervision model and policy from its public entry point", () => {
    expect(Kiln.parseModel("provider/model#high")).toStrictEqual({
      model: "provider/model",
      variant: "high",
    });
    expect(Kiln.defaultSupervisorModel("tokenharbor/worker")).toStrictEqual({
      model: "tokenharbor/claude-haiku-5.5",
      variant: undefined,
    });

    const verdict = {
      class: "deliverable",
      confidence: "high",
      diagnosis: "The implementation missed a required behavior.",
      evidence: [],
      resumeInstructions: "Implement the missing behavior.",
      recommendation: "resume",
    } satisfies Kiln.SupervisionVerdict;
    expect(Kiln.shouldResume(verdict)).toBe(true);
    expect(Kiln.shouldStandDown(verdict)).toBe(false);
  });
});
