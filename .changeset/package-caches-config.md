---
"@ai-hero/sandcastle": minor
---

Share the host's package caches with the sandbox, so an install inside it reuses the packages you already downloaded instead of fetching them again. `.sandcastle/config.json` gains `packageCaches`: `true` detects the caches from the project's manifests, a list of host paths names them, and `false` shares none. `bwrap()`, `seatbelt()`, `docker()` and `podman()` take the same option, and the provider's option wins over the config file. A shared cache is host state the agent can read and write.
