import type { DashboardRun, ListedIssue, StreamEvent } from "./types.js";

const event = (
  type: string,
  iteration: number,
  message: string,
): StreamEvent => ({
  type,
  iteration,
  timestamp: new Date().toISOString(),
  message,
});

/** Fixtures shaped exactly like the backend DashboardRun. */
const fixLogin = (): DashboardRun => ({
  runId: "run-fix-login",
  label: "fix-login-bug",
  workspaceName: "fix-login-ws",
  vcs: "jj",
  issueRef: "owner/repo#101",
  issue: {
    number: 101,
    title: "Fix login redirect",
    url: "https://github.com/owner/repo/issues/101",
    state: "open",
  },
  status: "running",
  iteration: 3,
  startedAt: new Date(Date.now() - 8 * 60_000).toISOString(),
  latestChanges: [
    {
      changeId: "abc123",
      commitId: "abc123",
      description: "wip: auth guard",
    },
  ],
  events: [
    event("iteration_started", 3, "Iteration 3 started"),
    event("toolCall", 3, "Reading src/auth.ts"),
    event("text", 3, "Adjusting redirect logic"),
  ],
});

const addTests = (): DashboardRun => ({
  runId: "run-add-tests",
  label: "add-tests",
  workspaceName: "add-tests-ws",
  vcs: "jj",
  issueRef: "owner/repo#102",
  issue: {
    number: 102,
    title: "Add integration tests",
    url: "https://github.com/owner/repo/issues/102",
    state: "open",
  },
  status: "completed",
  iteration: 2,
  startedAt: new Date(Date.now() - 12 * 60_000).toISOString(),
  finishedAt: new Date(Date.now() - 5 * 60_000).toISOString(),
  latestChanges: [],
  events: [
    event("iteration_started", 1, "Iteration 1 started"),
    event("iteration_completed", 2, "All tests passing"),
  ],
});

const refactorAuth = (): DashboardRun => ({
  runId: "run-refactor-auth",
  label: "refactor-auth",
  workspaceName: "refactor-auth-ws",
  vcs: "git",
  status: "failed",
  iteration: 1,
  startedAt: new Date(Date.now() - 20 * 60_000).toISOString(),
  finishedAt: new Date(Date.now() - 18 * 60_000).toISOString(),
  latestChanges: [],
  events: [event("error", 1, "Type error in auth module")],
});

const updateDocs = (): DashboardRun => ({
  runId: "run-docs",
  label: "update-docs",
  status: "queued",
  iteration: 0,
  startedAt: new Date().toISOString(),
  latestChanges: [],
  events: [],
});

export const mockRuns = (): DashboardRun[] => [
  fixLogin(),
  addTests(),
  refactorAuth(),
  updateDocs(),
];

/** Fixtures shaped exactly like the backend's `GET /api/issues` entries. */
export const mockIssues = (): ListedIssue[] => [
  {
    ref: "owner/repo#101",
    title: "Fix login redirect",
    body: "The login form sends users to the wrong page.",
    url: "https://github.com/owner/repo/issues/101",
    state: "open",
    labels: ["bug", "ready-for-agent"],
    updatedAt: "2026-12-01T00:00:00.000Z",
  },
  {
    ref: "owner/repo#102",
    title: "Add integration tests",
    body: "Cover the login flow end to end.",
    url: "https://github.com/owner/repo/issues/102",
    state: "open",
    labels: ["tests"],
    updatedAt: "2026-11-30T00:00:00.000Z",
  },
  {
    ref: "owner/repo#103",
    title: "Improve dashboard empty states",
    url: "https://github.com/owner/repo/issues/103",
    state: "open",
    labels: ["enhancement", "ready-for-agent"],
    updatedAt: "2026-11-29T00:00:00.000Z",
  },
];
