---
"@ai-hero/sandcastle": patch
---

Stop the dashboard's GitHub issue publishing from crashing when `gh` exits before reading its stdin. A rejected `--parent`, or any other early exit, closed the pipe while the issue body was still being written; the resulting `EPIPE` was unhandled and took the process down. It is now ignored, matching the host git and sandbox exec paths.
