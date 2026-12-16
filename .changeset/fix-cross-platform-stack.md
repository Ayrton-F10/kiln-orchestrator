---
"@f10-io/kiln-orchestrator": patch
---

Fix Windows and macOS issues in the stacked changes: close the SQLite handle when database setup fails, sanitize run log file names, compare real workspace paths, reap leftover Windows workers, and make tests portable.
