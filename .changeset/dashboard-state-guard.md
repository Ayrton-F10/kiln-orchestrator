---
"@ai-hero/sandcastle": patch
---

Protect the dashboard state from concurrent writers. A save now takes a
short-lived lock and merges with any newer state instead of overwriting it.
A corrupt state file is preserved as
`.sandcastle/dashboard-state.corrupt-<timestamp>.json` and reported in the
dashboard instead of being silently replaced. The state file also records a
generation and writer for diagnostics.
