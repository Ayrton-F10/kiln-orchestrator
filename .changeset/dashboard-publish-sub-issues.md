---
"@ai-hero/sandcastle": minor
---

Publish draft sub-issues to the project's issue tracker. An issue row in the Issues view with local drafts now shows a **Publish** action; it lists the groups and deliverables, then `POST /api/work-graph/publish` creates them parent-first and pins each tracker reference to its node. The tracker adapter is injectable, so publishing is not tied to GitHub: the GitHub adapter uses `gh` and native sub-issues where the CLI supports them, and a Linear adapter can plug in the same way. Publishing is explicit and one-way — the tracker is never read back, dependencies stay with Kiln, and a replan keeps the published reference and content. Published sub-issues are nested under their parent instead of listed twice.
