---
"@ai-hero/sandcastle": patch
---

`opencode()` now runs with a private server inside a native sandbox (`bwrap()`, `seatbelt()`) by default, so the documented `opencode(model)` call works there. A native sandbox shares the host's network namespace but not its home, so the host's OpenCode background service kept the managed port while the sandbox could not authenticate to it; the agent exited 1 with a misleading port error. An explicit `standalone` still wins, the host keeps using the shared service, and a managed-service failure in a sandbox now names the sandbox as the cause instead of pointing at a port on the host.
