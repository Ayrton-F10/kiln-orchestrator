---
"@ai-hero/sandcastle": minor
---

`kiln init` now creates or updates `.sandcastle/`. Re-running it adds missing files and config keys without overwriting your changes, and it accepts an optional target directory. Init records the repository's version control system, creating a colocated Jujutsu repo when the folder has none. The dashboard initializes a workspace on first use, and `kiln orchestrate` fails with a clear message when the project is not initialized.
