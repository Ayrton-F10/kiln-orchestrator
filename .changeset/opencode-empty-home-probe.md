---
"@ai-hero/sandcastle": patch
---

Fix the opencode provider config landing in the sandbox's working directory when its `HOME` is unset.

The sandbox home probe only fell back to `/home/agent` when `echo $HOME` failed. A sandbox with no `HOME` makes it succeed with an empty line, so the config path became relative and the copy went to the sandbox's working directory instead of its home — the same failure the provider carry exists to prevent. An empty probe now means an unknown home.
