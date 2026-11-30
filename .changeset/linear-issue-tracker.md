---
"@ai-hero/sandcastle": minor
---

`sandcastle init` can now scaffold Linear as the issue tracker (`--issue-tracker linear`). The generated prompts list issues carrying a ready label (default `ready-for-agent`, override with `LINEAR_READY_LABEL`), view one by its identifier (e.g. `FAO-123`), and close it by leaving a comment and moving it to the team's completed state. Linear is reached through its official GraphQL API with `curl` and `jq`, both already present in every agent image, so there is no extra CLI to install. Declare `LINEAR_API_KEY` in `.sandcastle/.env`.
