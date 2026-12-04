import { configuredTrackerName, createIssueTracker } from "./issue-tracker.js";
import type { ListedIssue } from "./types.js";

/** What `GET /api/issues` reports for one workspace. */
export interface ProjectIssues {
  /** The configured tracker name, or null when the project has none. */
  readonly tracker: string | null;
  /** The tracker's open issues, empty when it cannot list them. */
  readonly issues: readonly ListedIssue[];
  /** Whether the tracker's adapter can publish draft sub-issues. */
  readonly canPublish: boolean;
  /** Why the list is empty, when it could not be read. */
  readonly error?: string;
}

const listErrorMessage = (error: unknown): string =>
  error instanceof Error
    ? error.message
    : "Could not list the project's issues.";

/**
 * List a workspace's issues, explaining rather than throwing when it cannot.
 * The route always answers 200 so the dashboard can show the explanation.
 */
const listWithTracker = (
  repoDir: string,
  tracker: string | null,
): Promise<ProjectIssues> =>
  createIssueTracker(repoDir)
    .then((adapter) =>
      adapter.listIssues().then((issues) => ({
        tracker,
        issues,
        canPublish: adapter.createIssue !== undefined,
      })),
    )
    .catch((error: unknown) => ({
      tracker,
      issues: [],
      canPublish: false,
      error: listErrorMessage(error),
    }));

export const listProjectIssues = (repoDir: string): Promise<ProjectIssues> =>
  configuredTrackerName(repoDir).then((tracker) =>
    listWithTracker(repoDir, tracker),
  );
