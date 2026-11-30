---
"@ai-hero/sandcastle": minor
---

Add `kiln doctor`, a command that diagnoses why an agent works on the host but fails in a sandbox. It checks the project's setup, the credentials it declares, the agent's own model catalog and the sandbox runtime, then starts a real sandbox on the project directory and asks the agent the same question from inside it — so a missing catalog, an undeclared credential and a missing runtime are each named, with the fix. It exits with code 1 when a check fails, so it can gate a pipeline.
