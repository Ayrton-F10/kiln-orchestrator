---
"@ai-hero/sandcastle": patch
---

Integrate each orchestration wave before the next one starts, so a deliverable that depends on another begins from code that contains its dependency's changes. Jujutsu integration now ignores generated dashboard files when it checks the integration base, so it can apply a reviewed revision directly instead of falling back to the merger.
