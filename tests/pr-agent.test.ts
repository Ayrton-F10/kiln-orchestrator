import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  formatReviewFeedback,
  hasSecurityConcerns,
  prAgentReviewPaths,
  reviewPolicy,
} from "@f10-io/kiln-orchestrator";

describe("reviewPolicy", () => {
  it("approves a clean report", () => {
    const policy = reviewPolicy({
      key_issues_to_review: [],
      security_concerns: "No",
      score: 9,
      risk_level: "low",
      relevant_tests: "npm test passed",
    });

    expect(policy).toStrictEqual({
      approved: true,
      findings: [],
      partial: false,
      score: 9,
      risk: "low",
      tests: "npm test passed",
    });
  });

  it("blocks on key issues and formats them for the fixer", () => {
    const policy = reviewPolicy({
      key_issues_to_review: [
        {
          relevant_file: "src/thing.ts",
          issue_header: "Missing null check",
          issue_content: "Guard the value before use.",
          start_line: 12,
          end_line: 14,
        },
      ],
      security_concerns: "No",
    });

    expect(policy.approved).toBe(false);
    expect(policy.findings).toStrictEqual([
      "- src/thing.ts:12-14 — Missing null check: Guard the value before use.",
    ]);
  });

  it("blocks on any security concern other than no", () => {
    expect(reviewPolicy({ security_concerns: "No" }).approved).toBe(true);
    expect(reviewPolicy({ security_concerns: "none" }).approved).toBe(false);
    expect(reviewPolicy({ security_concerns: "Yes" }).approved).toBe(false);
    expect(
      reviewPolicy({ security_concerns: ["Possible secret leak"] }).approved,
    ).toBe(false);
  });

  it("marks partial coverage without blocking by default", () => {
    const policy = reviewPolicy({
      security_concerns: "No",
      coverage: {
        files_not_reviewed: ["src/generated.ts"],
        failed_chunks: 0,
      },
    });

    expect(policy.approved).toBe(true);
    expect(policy.partial).toBe(true);

    expect(
      reviewPolicy({ failed_chunks: 2 }, { blockOnPartial: true }),
    ).toMatchObject({ approved: false, partial: true });
  });

  it("can require a minimum score", () => {
    expect(reviewPolicy({ score: 7 }, { minScore: 8 }).approved).toBe(false);
    expect(reviewPolicy({ score: 9 }, { minScore: 8 }).approved).toBe(true);
    expect(reviewPolicy({}, { minScore: 8 }).approved).toBe(false);
  });

  it("reads the nested review wrapper", () => {
    const policy = reviewPolicy({
      review: {
        key_issues_to_review: [
          { file: "a.ts", header: "Bug", detail: "Fix it", line: 3 },
        ],
        security_concerns: "No",
        risk_level: "high",
      },
    });

    expect(policy.approved).toBe(false);
    expect(policy.findings).toStrictEqual(["- a.ts:3 — Bug: Fix it"]);
    expect(policy.risk).toBe("high");
  });

  it("reads coverage that sits beside the nested review", () => {
    const policy = reviewPolicy({
      review: { security_concerns: "No", score: 9 },
      coverage: {
        files_not_reviewed: ["src/generated.ts"],
        files_partially_reviewed: ["src/big.ts"],
        failed_chunks: 1,
      },
    });

    expect(policy.partial).toBe(true);
    expect(policy.approved).toBe(true);
    expect(
      reviewPolicy(
        {
          review: { security_concerns: "No" },
          coverage: { files_partially_reviewed: ["src/big.ts"] },
        },
        { blockOnPartial: true },
      ),
    ).toMatchObject({ approved: false, partial: true });
  });

  it("can disable the default blockers", () => {
    const policy = reviewPolicy(
      {
        key_issues_to_review: [{ file: "a.ts", header: "Nit" }],
        security_concerns: "Yes",
      },
      { blockOnKeyIssues: false, blockOnSecurityConcerns: false },
    );

    expect(policy.approved).toBe(true);
    expect(policy.findings).toHaveLength(1);
  });
});

describe("hasSecurityConcerns", () => {
  it("treats no, null and false as clean", () => {
    for (const value of ["No", " no ", undefined, null, false]) {
      expect(hasSecurityConcerns(value)).toBe(false);
    }
  });

  it("treats other values as concerns", () => {
    for (const value of ["Yes", "none", "Possible", ["leak"], {}, 1]) {
      expect(hasSecurityConcerns(value)).toBe(true);
    }
    expect(hasSecurityConcerns([])).toBe(false);
  });
});

describe("formatReviewFeedback", () => {
  it("adds security and partial-coverage notes to findings", () => {
    const report = {
      key_issues_to_review: [{ file: "a.ts", header: "Bug" }],
      security_concerns: "Yes",
      coverage: { files_not_reviewed: ["b.ts"], failed_chunks: 0 },
    };
    const policy = reviewPolicy(report);

    expect(formatReviewFeedback(report, policy)).toBe(
      [
        "- a.ts — Bug",
        "- Security concern: Yes",
        "- Partial review: not reviewed: b.ts",
      ].join("\n"),
    );
  });

  it("says so when an approved review has no findings", () => {
    const report = { security_concerns: "No" };
    expect(formatReviewFeedback(report, reviewPolicy(report))).toBe(
      "- No actionable findings were reported.",
    );
  });
});

describe("prAgentReviewPaths", () => {
  it("keeps patches flat and reports in an attempt directory", () => {
    const paths = prAgentReviewPaths({
      cwd: "/repo",
      orchestrationId: "run-1",
      taskKey: "pr-agent runner",
      attempt: 2,
    });

    // The paths are host paths: `resolve` gives each platform its form.
    const reviews = join(resolve("/repo"), ".sandcastle", "reviews", "run-1");
    const attemptDir = join(reviews, "pr-agent-runner-2");
    expect(paths.patchPath).toBe(join(reviews, "pr-agent-runner-2.patch"));
    expect(paths.reportPath).toBe(join(attemptDir, "review.md"));
    expect(paths.jsonPath).toBe(join(attemptDir, "review.json"));
  });
});
