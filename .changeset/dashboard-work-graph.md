---
"@ai-hero/sandcastle": minor
---

Add a durable work graph to the dashboard. `GET /api/work-graph` returns a workspace's issue and sub-issue decomposition with its dependency edges; `PUT /api/work-graph` atomically replaces the nodes against an expected revision and rejects stale writes, cycles, unknown edges and duplicate ids. The graph is saved to `.sandcastle/work-graph.json` with a monotonic revision and a single-writer lock, so a decomposition and its dependencies survive across implementation attempts. The planner emits a tree of groups and deliverables. A group becomes a sub-issue node with no work of its own, and the scheduler expands the tree into a flat dependency graph where a dependency on a group waits for every deliverable inside it. The Issues view shows each issue's sub-issue count.
