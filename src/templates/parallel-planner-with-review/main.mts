/* oxlint-disable oxc/no-map-spread, typescript/no-unnecessary-type-assertion, typescript/no-unsafe-member-access, typescript/no-explicit-any, typescript/no-unsafe-argument, typescript/no-unsafe-assignment, typescript/no-unsafe-call, eslint/curly, node/no-sync, typescript/strict-boolean-expressions, typescript/no-unsafe-return, typescript/no-unsafe-type-assertion, unicorn/prefer-top-level-await, unicorn/catch-error-name, typescript/use-unknown-in-catch-callback-variable, typescript/no-non-null-assertion, eslint/max-statements, eslint/max-lines-per-function, eslint/func-style, unicorn/no-array-callback-reference, unicorn/consistent-function-scoping, typescript/prefer-regexp-exec, eslint/require-unicode-regexp, eslint/prefer-named-capture-group, eslint/prefer-destructuring, eslint/prefer-const, eslint/max-lines */
// Parallel Planner with Review — four-phase orchestration loop
//
// This template drives a multi-phase workflow:
//   Phase 1 (Plan):             An opus agent analyzes open issues, builds a
//                               dependency graph, and outputs a <plan> JSON
//                               listing unblocked issues with branch names.
//   Phase 2 (Execute + Review): For each issue, a sandbox is created via
//                               createSandbox(). The implementer runs first
//                               (100 iterations). If it produces commits, a
//                               reviewer runs in the same sandbox on the same
//                               branch (1 iteration). All issue pipelines run
//                               concurrently via Promise.allSettled().
//   Phase 3 (Merge):            A single agent merges all completed branches
//                               into the current branch.
//
// The outer loop repeats up to MAX_ITERATIONS times so that newly unblocked
// issues are picked up after each round of merges.
//
// Usage:
//   npx tsx .sandcastle/main.mts
// Or add to package.json:
//   "scripts": { "sandcastle": "npx tsx .sandcastle/main.mts" }

import { spawn, execSync } from "node:child_process";
import { writeFileSync, readFileSync } from "node:fs";
import { once } from "node:events";
import * as sandcastle from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
import { z } from "zod";

// The planner emits its plan as JSON inside <plan> tags; Output.object extracts
// and validates it against this schema. We use Zod here, but any Standard
// Schema validator works just as well — Valibot, ArkType, etc. See
// https://standardschema.dev.
const planSchema = z.object({
  issues: z.array(
    z.object({ id: z.string(), title: z.string(), branch: z.string() }),
  ),
});

const planFileSchema = z.object({
  repo: z.string(),
  vcs: z.enum(["git", "jj"]).default("git"),
  parents: z.array(z.string()),
  tasks: z.array(
    z.object({
      key: z.string(),
      parent: z.string(),
      title: z.string(),
      body: z.string(),
      acceptance: z.array(z.string()).default([]),
      dependsOn: z.array(z.string()).default([]),
    }),
  ),
});

// True when `branch` has commits the current branch doesn't. The merge phase
// asks git rather than trusting this cycle's `commits`: a branch an earlier
// cycle advanced but never merged gets no new commits when its issue comes
// round again, so gating on `commits.length` would strand it forever.
const isAheadOfHead = async (branch: string): Promise<boolean> => {
  const git = spawn("git", ["rev-list", "--count", `HEAD..${branch}`], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  const closed = once(git, "close");
  let count = "";
  for await (const chunk of git.stdout) {
    count += String(chunk);
  }
  await closed;
  return git.exitCode === 0 && Number(count.trim()) > 0;
};

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

// Maximum number of plan→execute→merge cycles before stopping.
// Raise this if your backlog is large; lower it for a quick smoke-test run.
const MAX_ITERATIONS = 10;

// Hooks run inside the sandbox before the agent starts each iteration.
// npm install ensures the sandbox always has fresh dependencies.
const hooks = {
  sandbox: { onSandboxReady: [{ command: "npm install" }] },
};

// Copy node_modules from the host into the worktree before each sandbox
// starts. Avoids a full npm install from scratch; the hook above handles
// platform-specific binaries and any packages added since the last copy.
const copyToWorktree = ["node_modules"];

// ---------------------------------------------------------------------------
// VCS selection (Git default; set to "jj" for host-managed Jujutsu workspaces)
// ---------------------------------------------------------------------------
let VCS: "git" | "jj" = "git";

// ---------------------------------------------------------------------------
// Agent providers (Claude defaults; override for trials)
// ---------------------------------------------------------------------------
const providers = {
  planner: sandcastle.claudeCode("claude-opus-4-8"),
  implementer: sandcastle.claudeCode("claude-sonnet-4-6"),
  reviewer: sandcastle.claudeCode("claude-sonnet-4-6"),
  merger: sandcastle.claudeCode("claude-sonnet-4-6"),
};

// Trial config (Codex CLI for planning+review, Pi with local bonsai2-27b for impl):
// const providers = {
//   planner: sandcastle.codex("gpt-5.4"),
//   implementer: sandcastle.pi("bonsai2-27b", { baseUrl: "http://localhost:8080/v1" }),
//   reviewer: sandcastle.codex("gpt-5.4"),
//   merger: sandcastle.claudeCode("claude-sonnet-4-6"),
// };
// Copy Codex auth into a temporary bwrap home outside the repo, unavailable
// during Bonsai work, cleaned up afterwards; planning sessions are resumable.

// At most two eligible local workers run concurrently.
const MAX_CONCURRENT_WORKERS = 2;

// ---------------------------------------------------------------------------
// Main loop
// ---------------------------------------------------------------------------

const args = process.argv.slice(2);

async function runPlanCommand(): Promise<void> {
  const issuesArg = args[args.indexOf("--issues") + 1] ?? "";
  const ids = issuesArg
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (ids.length === 0) {
    console.error("Usage: plan --issues <id1,id2,...>");
    process.exit(1);
  }
  const parents = ids.map((id) =>
    JSON.parse(
      execSync(`gh issue view ${id} --json number,title,body`, {
        encoding: "utf8",
      }),
    ),
  );
  const repo = execSync("git remote get-url origin", {
    encoding: "utf8",
  }).trim();
  const prompt = `Draft small, testable, parallelizable child tasks for these parent issues.\nParents: ${JSON.stringify(parents)}\nOutput a <plan> JSON with repo, vcs, parents, tasks (key, parent, title, body, acceptance, dependsOn).`;
  const result = await sandcastle.run({
    hooks,
    sandbox: docker(),
    vcs: (VCS as "git" | "jj") === "jj" ? "jj" : undefined,
    name: "planner",
    maxIterations: 1,
    agent: providers.planner,
    prompt,
    output: sandcastle.Output.object({ tag: "plan", schema: planFileSchema }),
  });
  const plan = result.output;
  // validate
  const keys = new Set<string>();
  const parentSet = new Set(ids.map(String));
  for (const t of plan.tasks) {
    if (keys.has(t.key)) throw new Error(`Duplicate task key: ${t.key}`);
    keys.add(t.key);
    if (!parentSet.has(t.parent))
      throw new Error(`Task ${t.key} references unknown parent ${t.parent}`);
    for (const dep of t.dependsOn ?? []) {
      if (!plan.tasks.some((x: any) => x.key === dep))
        throw new Error(`Task ${t.key} references unknown dependency ${dep}`);
    }
  }
  // cycle detection
  const byKey = new Map(plan.tasks.map((t: any) => [t.key, t]));
  const state = new Map<string, number>();
  const visit = (k: string) => {
    if (state.get(k) === 1) throw new Error("Dependency cycle detected");
    if (state.get(k) === 2) return;
    state.set(k, 1);
    for (const dep of byKey.get(k)?.dependsOn ?? []) visit(dep);
    state.set(k, 2);
  };
  for (const t of plan.tasks) visit(t.key);
  plan.repo = repo;
  plan.vcs = VCS;
  plan.parents = ids;
  const file = `plan-${Date.now()}.json`;
  writeFileSync(file, JSON.stringify(plan, null, 2));
  console.log("Saved plan to", file);
}

async function runApplyCommand(): Promise<void> {
  const file = args[1];
  if (!file) {
    console.error("Usage: apply <plan-file>");
    process.exit(1);
  }
  const plan = JSON.parse(readFileSync(file, "utf8"));
  const repo = execSync("git remote get-url origin", {
    encoding: "utf8",
  }).trim();
  if (plan.repo !== repo)
    throw new Error("Plan repo does not match current repository");
  // revalidate
  const keys = new Set<string>();
  for (const t of plan.tasks) {
    if (keys.has(t.key)) throw new Error(`Duplicate task key: ${t.key}`);
    keys.add(t.key);
  }
  // create or reuse sub-issues
  const existing = JSON.parse(
    execSync("gh issue list --limit 200 --json number,body", {
      encoding: "utf8",
    }),
  );
  const markerFor = (key: string) => `<!-- sandcastle-task: ${key} -->`;
  const issueNumberByKey = new Map<string, number>();
  for (const t of plan.tasks) {
    const marker = markerFor(t.key);
    const found = existing.find(
      (i: any) => typeof i.body === "string" && i.body.includes(marker),
    );
    if (found) {
      issueNumberByKey.set(t.key, found.number);
      continue;
    }
    const body = `${t.body}\n\n## Acceptance criteria\n${(t.acceptance ?? []).map((a: string) => `- ${a}`).join("\n")}\n\nDepends on: ${(t.dependsOn ?? []).join(", ")}\n\n${marker}`;
    const bodyFile = `.sandcastle/.task-${t.key}.md`;
    writeFileSync(bodyFile, body);
    const out = execSync(
      `gh issue create --title ${JSON.stringify(t.title)} --body-file ${bodyFile} --label ""`,
      { encoding: "utf8" },
    );
    const m = out.match(/\/(\d+)\s*$/);
    if (!m) throw new Error(`Could not parse issue number from: ${out}`);
    issueNumberByKey.set(t.key, Number(m[1]));
  }
  console.log(
    "Created/reused sub-issues:",
    Object.fromEntries(issueNumberByKey),
  );
  // schedule ready tasks (dependencies satisfied) with at most two workers
  const closed = new Set<string>();
  const failed = new Set<string>();
  const ready = (t: any) =>
    (t.dependsOn ?? []).every((d: string) => closed.has(d)) &&
    !(t.dependsOn ?? []).some((d: string) => failed.has(d));
  // iterative waves
  let remaining = [...plan.tasks];
  while (remaining.length > 0) {
    const wave = remaining.filter(ready).slice(0, MAX_CONCURRENT_WORKERS);
    if (wave.length === 0) {
      console.log("No ready tasks; remaining blocked by failures.");
      break;
    }
    const waveSettled = await Promise.allSettled(
      wave.map(async (t: any) => {
        const n = issueNumberByKey.get(t.key)!;
        const sandbox = await sandcastle.createSandbox({
          branch: `sandcastle/task-${t.key}`,
          sandbox: docker(),
          vcs: VCS,
        });
        try {
          const r = await sandbox.run({
            name: "implementer",
            maxIterations: 100,
            agent: providers.implementer,
            prompt: `Fix issue ${n}: ${t.title}\n\n${t.body}`,
          });
          let ok = r.commits.length > 0 || (r.changes?.length ?? 0) > 0;
          if (ok && VCS === "jj") {
            const integration = await sandbox.integrate();
            if (integration.hasConflicts) ok = false;
          }
          if (ok) {
            // Run project checks before closing the issue.
            try {
              execSync("npm run typecheck && npm run test", {
                stdio: "inherit",
              });
            } catch {
              ok = false;
            }
          }
          if (ok) {
            // close issue via gh only after integration succeeds without conflict
            // and project checks pass
            execSync(`gh issue close ${n}`, { encoding: "utf8" });
            closed.add(t.key);
          } else {
            failed.add(t.key);
          }
          return r;
        } finally {
          await sandbox.close();
        }
      }),
    );
    for (const [i, t] of wave.entries()) {
      const res = waveSettled[i]!;
      if (res.status === "rejected") {
        failed.add(t.key);
      }
    }
    remaining = remaining.filter(
      (t) => !closed.has(t.key) && !failed.has(t.key),
    );
  }
  console.log("Apply complete.");
}

if (args[0] === "plan") {
  runPlanCommand()
    .then(() => process.exit(0))
    .catch((e) => {
      console.error(e);
      process.exit(1);
    });
} else if (args[0] === "apply") {
  runApplyCommand()
    .then(() => process.exit(0))
    .catch((e) => {
      console.error(e);
      process.exit(1);
    });
} else {
  for (let iteration = 1; iteration <= MAX_ITERATIONS; iteration++) {
    console.log(`\n=== Iteration ${iteration}/${MAX_ITERATIONS} ===\n`);

    // -------------------------------------------------------------------------
    // Phase 1: Plan
    //
    // The planning agent (opus, for deeper reasoning) reads the open issue list,
    // builds a dependency graph, and selects the issues that can be worked in
    // parallel right now (i.e., no blocking dependencies on other open issues).
    //
    // It outputs a <plan> JSON block — Output.object parses and validates it.
    // -------------------------------------------------------------------------
    const plan: any = await sandcastle.run({
      hooks,
      sandbox: docker(),
      vcs: (VCS as "git" | "jj") === "jj" ? "jj" : undefined,
      name: "planner",
      // One iteration is enough: the planner just needs to read and reason,
      // not write code. (Structured output requires maxIterations: 1.)
      maxIterations: 1,
      // Opus for planning: dependency analysis benefits from deeper reasoning.
      agent: providers.planner,
      promptFile: "./.sandcastle/plan-prompt.md",
      // Extract and validate the <plan> JSON into a typed object. Throws
      // StructuredOutputError if the tag is missing, the JSON is malformed, or
      // validation fails — which aborts the loop.
      output: sandcastle.Output.object({ tag: "plan", schema: planSchema }),
    });

    const issues: any = plan.output.issues;

    if (issues.length === 0) {
      // No unblocked work — either everything is done or everything is blocked.
      console.log("No unblocked issues to work on. Exiting.");
      break;
    }

    console.log(
      `Planning complete. ${issues.length} issue(s) to work in parallel:`,
    );
    for (const issue of issues) {
      console.log(`  ${issue.id}: ${issue.title} → ${issue.branch}`);
    }

    // -------------------------------------------------------------------------
    // Phase 2: Execute + Review
    //
    // For each issue, create a sandbox via createSandbox() so the implementer
    // and reviewer share the same sandbox instance per branch. The implementer
    // runs first; if it produces commits, the reviewer runs in the same sandbox.
    //
    // Promise.allSettled means one failing pipeline doesn't cancel the others.
    // -------------------------------------------------------------------------

    const settled: PromiseSettledResult<any>[] = [];
    for (let wave = 0; wave < issues.length; wave += MAX_CONCURRENT_WORKERS) {
      const waveIssues = issues.slice(wave, wave + MAX_CONCURRENT_WORKERS);
      const waveSettled = await Promise.allSettled(
        waveIssues.map(async (issue: any) => {
          const sandbox = await sandcastle.createSandbox({
            branch: issue.branch,
            sandbox: docker(),
            hooks,
            copyToWorktree,
            vcs: VCS,
          });

          try {
            // Run the implementer
            const implement = await sandbox.run({
              name: "implementer",
              maxIterations: 100,
              agent: providers.implementer,
              promptFile: "./.sandcastle/implement-prompt.md",
              promptArgs: {
                TASK_ID: issue.id,
                ISSUE_TITLE: issue.title,
                BRANCH: issue.branch,
              },
            });

            // Only review if the implementer produced commits
            if (implement.commits.length > 0) {
              const review = await sandbox.run({
                name: "reviewer",
                maxIterations: 1,
                agent: providers.reviewer,
                promptFile: "./.sandcastle/review-prompt.md",
                promptArgs: {
                  BRANCH: issue.branch,
                },
              });

              // Merge commits from both runs so the merge phase sees all of them.
              // Each sandbox.run() only returns commits from its own run.
              return {
                ...review,
                commits: [...implement.commits, ...review.commits],
              };
            }

            return implement;
          } finally {
            await sandbox.close();
          }
        }),
      );
      settled.push(...waveSettled);
    }

    // Log any agents that threw (network error, sandbox crash, etc.), and
    // only pass branches that are ahead of the current branch to the merge
    // phase, whichever cycle made their commits (see isAheadOfHead).
    const finishedIssues: any[] = [];
    for (const [i, issue] of (issues as any[]).entries()) {
      const outcome = settled[i];
      if (outcome?.status === "rejected") {
        console.error(
          `  ✗ ${issue.id} (${issue.branch}) failed: ${outcome.reason}`,
        );
      } else if (outcome?.status === "fulfilled") {
        finishedIssues.push(issue);
      }
    }
    const ahead = await Promise.all(
      finishedIssues.map(async (issue: any) => isAheadOfHead(issue.branch)),
    );
    const completedIssues = finishedIssues.filter(
      (_: any, i: number) => ahead[i] === true,
    );

    const completedBranches = completedIssues.map((i) => i.branch);

    console.log(
      `\nExecution complete. ${completedBranches.length} branch(es) ahead of HEAD:`,
    );
    for (const branch of completedBranches) {
      console.log(`  ${branch}`);
    }

    if (completedBranches.length === 0) {
      // No branch has work the current branch lacks — nothing to merge.
      console.log("No branches ahead of HEAD. Nothing to merge.");
      continue;
    }

    // -------------------------------------------------------------------------
    // Phase 3: Merge
    //
    // One agent merges all completed branches into the current branch,
    // resolving any conflicts and running tests to confirm everything works.
    //
    // The {{BRANCHES}} and {{ISSUES}} prompt arguments are lists that the agent
    // uses to know which branches to merge and which issues to close.
    // -------------------------------------------------------------------------
    await sandcastle.run({
      hooks,
      sandbox: docker(),
      name: "merger",
      maxIterations: 1,
      agent: providers.merger,
      promptFile: "./.sandcastle/merge-prompt.md",
      promptArgs: {
        // A markdown list of branch names, one per line.
        BRANCHES: completedBranches.map((b: any) => `- ${b}`).join("\n"),
        // A markdown list of issue IDs and titles, one per line.
        ISSUES: completedIssues
          .map((i: any) => `- ${i.id}: ${i.title}`)
          .join("\n"),
      },
    });

    console.log("\nBranches merged.");
  }

  console.log("\nAll done.");
}
