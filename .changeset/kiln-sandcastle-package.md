---
"@f10-io/kiln": minor
---

Consume the upstream `@ai-hero/sandcastle` package for the execution engine. This repository publishes only `@f10-io/kiln`; it does not publish a Sandcastle package.

Kiln owns Jujutsu support: workspace creation, metadata mounts, change capture, integration, and Jujutsu sandbox lifecycle stay in Kiln. Git and Jujutsu orchestration still work through the Kiln adapter. The `@f10-io/kiln` package declares the tested upstream `@ai-hero/sandcastle` dependency.
