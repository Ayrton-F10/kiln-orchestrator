---
"@ai-hero/sandcastle": minor
---

Give the image-based sandboxes the same package caches as the native ones: `docker()` and `podman()` take a `packageCaches` option, and the host's caches are mounted read-write at the container home, where the tool looks for them. The scaffolded image now installs the toolchains your project's manifests name — Node, Python, Rust, Go — and pre-bakes the dependencies they pin, so an install inside the container reuses what the image already downloaded.
