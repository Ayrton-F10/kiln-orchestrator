---
"@ai-hero/sandcastle": minor
---

Format the review report for reading. The panel now opens with a verdict badge
(approved or changes requested) and score, risk, coverage, effort, tests and
security chips; findings are grouped by file with their line ranges; coverage
lists open in a disclosure; and the full PR-Agent report renders in the panel
instead of opening raw markdown in a new tab.

The structured `review.json` remains the source of truth; the markdown is shown
only as the optional full report.
