/**
 * Where one PR-Agent review attempt writes its patch and reports.
 */

import { join, resolve } from "node:path";

/** Files written for one review attempt. */
export interface PrAgentReviewPaths {
  readonly patchPath: string;
  readonly attemptDir: string;
  readonly reportPath: string;
  readonly jsonPath: string;
}

export const prAgentReviewPaths = (params: {
  readonly cwd: string;
  readonly orchestrationId: string;
  readonly taskKey: string;
  readonly attempt: number;
}): PrAgentReviewPaths => {
  const directory = resolve(
    params.cwd,
    ".sandcastle",
    "reviews",
    params.orchestrationId,
  );
  const prefix = params.taskKey.replaceAll(/[^\w.-]+/gu, "-");
  const attemptDir = join(directory, `${prefix}-${params.attempt}`);
  return {
    patchPath: join(directory, `${prefix}-${params.attempt}.patch`),
    attemptDir,
    reportPath: join(attemptDir, "review.md"),
    jsonPath: join(attemptDir, "review.json"),
  };
};

/** Inputs needed to review one deliverable attempt. */
export interface PrAgentReviewRequest {
  readonly cwd: string;
  readonly worktreePath: string;
  readonly branch: string;
  readonly vcs: "git" | "jj";
  /** Git: the host HEAD SHA captured before work. jj: the workspace base revision. */
  readonly baseRef: string;
  readonly reviewedRevision?: string;
  readonly orchestrationId: string;
  readonly taskKey: string;
  readonly taskTitle: string;
  readonly taskBody: string;
  readonly acceptance: readonly string[];
  readonly attempt: number;
  readonly signal?: AbortSignal;
}
