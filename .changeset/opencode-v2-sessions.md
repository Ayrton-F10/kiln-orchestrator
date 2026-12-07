---
"@ai-hero/sandcastle": patch
---

OpenCode session capture and resume use the v2 commands, `opencode session export <id>` and `opencode session import <file>`. OpenCode v2 moved both under the `session` subcommand, so the previous names failed every default `run({ agent: opencode(model) })` after the agent had finished its work, with `Unexpected positional argument`, and a resume could not import the captured session. Sandcastle targets the v2 pair rather than probing the CLI version.
