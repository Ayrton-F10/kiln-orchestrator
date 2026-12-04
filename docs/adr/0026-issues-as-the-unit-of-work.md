# Issues are the unit of work

## Context

An **orchestration** starts from a task document. The issue it implements is
display metadata: `issueRef` and a fetched `Issue` are attached to the plan, but
the planner never sees them. The plan is per-run and ephemeral, so a
decomposition and its dependencies do not survive the run that produced them.

Users want to start from an issue, split it when it is too big, and keep the
resulting tree and its dependencies across attempts. Building a general issue
tracker is out of scope, and so is multiuser collaboration.

## Decision

**Single-user v1.** No shared editing, auth, presence or multi-machine sync.
The team keeps its tracker as the collaboration surface; Sandcastle is a
single-user execution client on top of it.

**One writer per fact.**

- The tracker owns issue content (title, body, labels, state).
- Sandcastle owns the **work graph**: node identity, `parentId`, `dependsOn`,
  and local briefs.
- Attempts own execution. Status is derived by rollup, never stored twice.

**The work graph is local.** `.sandcastle/work-graph.json`, gitignored, written
atomically, with a monotonic `revision` and a single-writer lock. Each node has
a stable `id`; `issueRef` is an optional, immutable attribute, so a local draft
and a published issue are the same node. `contentSource` is `"tracker"` or
`"local"`. Edges are a set keyed by `(from, to)`, so re-importing or
re-planning is idempotent.

**Execution is a flat DAG.** Nodes are issues or sub-issues. `dependsOn`
schedules; `parentId` only groups. A node either expands or implements, never
both: a decomposed parent is a grouping node with no work of its own. One
scheduler drains the ready set; integration lands node by node. An optional
integration group can land a subtree atomically later without changing the
scheduler.

**Vocabulary.** Issue → Sub-issue (draft until published) → **Implementation**
(one execution) → phases: Planner, **Author**, Reviewer, Fixer, Re-reviewer,
Merger. `attempt` is only the retry ordinal. "Implementation" replaces
"orchestration" in user-facing vocabulary; the implementer phase is called
"Author" in prose. The code keeps upstream names so upstream merges stay
tractable (ADR 0027).

**Tracker writes are one-way and explicit.** A later stage publishes draft
sub-issues to the tracker, keyed by `node.id` for idempotency. The graph stays
authoritative; there is no two-way sync.

**Stages.**

1. Issue-anchored UI and data model. Persist the graph locally; no planner tree
   and no tracker writes yet. Build the schema now even though one node per
   issue is all stage 1 creates.
2. Hierarchical plans. The planner emits a tree; the scheduler expands it.
3. Optional publish to the tracker.
4. Rename orchestration → implementation. **Rejected** in
   [ADR 0027](./0027-keep-upstream-names-in-the-fork.md): a repo-wide rename
   makes upstream changes expensive to absorb. Keep upstream names and map the
   vocabulary at the docs and UI edge.

## Considered options

- **Tracker as the source of truth for everything.** Rejected as the default:
  not every tracker models blocking relations, so dependency semantics would
  vary per tracker.
- **Sandcastle owns all issue content.** Rejected: it loses the tracker as the
  team's surface. Kept only as the no-tracker mode (`contentSource: "local"`).
- **Commit the graph to git.** Rejected for v1: it only pays off with
  multiuser collaboration, and brings a commit path, merge conflicts and a
  conflict-friendly file layout. Single-user is the scope.
- **Nested runs instead of a flat DAG.** Rejected: reentrant schedulers, a
  shared concurrency cap, cross-subtree dependencies, and per-level integration
  and retry semantics. Subtree isolation is an integration concern, not a
  scheduling one.

## Consequences

- The decomposition and dependencies are durable across attempts, but tied to
  one machine until publish exists.
- Stage 1 can create one node per issue and still use the final schema, so
  stage 2 turns on expansion without migrating.
- A corrupt graph is surfaced as an error, not silently replaced.
- "Orchestration" stays in the code, CLI and public API to keep upstream merges
  tractable. User-facing docs may say "implementation" where it is clearer
  (ADR 0027).
