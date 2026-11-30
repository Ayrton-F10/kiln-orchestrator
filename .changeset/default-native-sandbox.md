---
"@ai-hero/sandcastle": minor
---

`kiln init` now defaults to the host's native sandbox provider — `bwrap` on Linux, `seatbelt` on macOS, `docker` elsewhere — instead of Docker. A non-interactive `kiln init` without `--sandbox` no longer fails: it uses the same default. `sandcastle orchestrate` and `kiln doctor` fall back to it when the project says nothing.
