/**
 * What the supervisor is allowed to know.
 *
 * The worker's failure is only visible in three places: the task it was given,
 * the state the orchestration left behind, and the log the agent wrote. A
 * supervisor that cannot see all three is guessing. This module assembles them
 * into one bounded bundle, so the judgement that follows is grounded in
 * evidence rather than in the phase name.
 */

import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { readLog } from "./log.js";
import type { LogEvidence } from "./log.js";
import { siblingRuns } from "./state.js";
import type {
  PersistedRun,
  PersistedState,
  PersistedTask,
  Subject,
} from "./state.js";

const MAX_PRIOR_INCIDENTS = 5;

const RULES: readonly string[] = [
  "This fork keeps upstream-owned names and files; translate vocabulary at the edge, never rename upstream code.",
  "Tests live in tests/ and import the package by name, never from src/ by relative path.",
  "Lint is a ratchet: fix new violations, never add a disable comment or raise a baseline.",
  "Prefer Effect primitives over promises; fail with a tagged error, not a bare Error, inside an Effect closure.",
  "A deliverable's acceptance criteria are the definition of done; do not change its intent to make a check pass.",
];

/** Everything the supervisor is shown, and nothing else. */
export interface Evidence {
  readonly root: string;
  readonly orchestration: {
    readonly id: string | undefined;
    readonly name: string | undefined;
    readonly issueRef: string | undefined;
    readonly outcome: string | undefined;
  };
  readonly run: {
    readonly id: string;
    readonly label: string;
    readonly phase: string | undefined;
    readonly status: string;
    readonly attempt: number;
    readonly error: string | undefined;
    readonly workspace: string | undefined;
  };
  readonly task:
    | {
        readonly key: string;
        readonly title: string;
        readonly body: string;
        readonly branch: string;
        readonly acceptance: readonly string[];
        readonly dependsOn: readonly string[];
        readonly blocked: boolean;
        readonly outcome: {
          readonly status: string;
          readonly review: string | undefined;
          readonly detail: string | undefined;
        };
      }
    | undefined;
  readonly siblings: readonly {
    readonly phase: string | undefined;
    readonly status: string;
    readonly error: string | undefined;
    readonly feedback: string | undefined;
  }[];
  readonly log: LogEvidence;
  readonly priorIncidents: readonly {
    readonly fingerprint: string;
    readonly title: string;
    readonly class: string | undefined;
    readonly occurrences: string | undefined;
    readonly resolution: string | undefined;
  }[];
  readonly rules: readonly string[];
}

const workspaceOf = (run: PersistedRun): string | undefined => {
  const { workspace } = run.checkpoint ?? {};
  if (typeof workspace === "string") {
    return workspace;
  }
  if (typeof workspace === "object" && workspace !== null) {
    const path: unknown = Reflect.get(workspace, "path");
    if (typeof path === "string") {
      return path;
    }
  }
  return undefined;
};

const firstLine = (text: string | undefined): string | undefined => {
  const line = text?.split("\n").find((part) => part.trim() !== "");
  return line?.trim();
};

/** Prior cases, so a known failure is recognised instead of re-investigated. */
const priorIncidents = async (
  root: string,
): Promise<Evidence["priorIncidents"]> => {
  const dir = join(root, ".sandcastle", "incidents");
  let names: readonly string[];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const loaded = await Promise.all(
    names
      .filter((name) => name.endsWith(".md"))
      .slice(0, MAX_PRIOR_INCIDENTS)
      .map(async (name) => ({
        name,
        text: await readFile(join(dir, name), "utf8").catch(() => ""),
      })),
  );
  return loaded
    .filter((entry) => entry.text !== "")
    .map(({ name, text }) => ({
      fingerprint: name.replace(/\.md$/u, ""),
      title: /^# (?<title>.+)$/mu.exec(text)?.groups?.["title"] ?? name,
      class: /^- class: (?<class>.+)$/mu.exec(text)?.groups?.["class"],
      occurrences:
        /^- occurrences: (?<count>\d+)$/mu.exec(text)?.groups?.["count"],
      resolution: firstLine(
        /^## Resolution\n+(?<body>[\s\S]*?)(?=\n## |$)/mu.exec(text)?.groups?.[
          "body"
        ],
      ),
    }));
};

const runEvidence = (run: PersistedRun): Evidence["run"] => ({
  id: run.runId,
  label: run.label,
  phase: run.meta?.phase,
  status: run.status,
  attempt: run.iteration ?? 0,
  error: run.error,
  workspace: workspaceOf(run),
});

const taskEvidence = (task: PersistedTask | undefined): Evidence["task"] =>
  task === undefined
    ? undefined
    : {
        key: task.key,
        title: task.title,
        body: task.body,
        branch: task.branch,
        acceptance: task.acceptance,
        dependsOn: task.dependsOn,
        blocked: task.blocked === true,
        outcome: {
          status: task.outcome?.status ?? "unknown",
          review: task.outcome?.review,
          detail: task.outcome?.detail,
        },
      };

const siblingEvidence = (
  siblings: readonly PersistedRun[],
): Evidence["siblings"] =>
  siblings.map((sibling) => ({
    phase: sibling.meta?.phase,
    status: sibling.status,
    error: sibling.error,
    feedback: sibling.checkpoint?.feedback,
  }));

/** Assemble the bundle for a subject. */
export const buildEvidence = async (
  root: string,
  state: PersistedState,
  subject: Subject,
): Promise<Evidence> => {
  const { run, plan, task } = subject;
  const siblings = siblingRuns(state, subject);
  return {
    root,
    orchestration: {
      id: run.meta?.orchestrationId,
      name: run.meta?.orchestrationName ?? plan?.name,
      issueRef: plan?.issueRef,
      outcome: plan?.outcome?.status,
    },
    run: runEvidence(run),
    task: taskEvidence(task),
    siblings: siblingEvidence(siblings),
    log: await readLog(root, subject, siblings),
    priorIncidents: await priorIncidents(root),
    rules: RULES,
  };
};
