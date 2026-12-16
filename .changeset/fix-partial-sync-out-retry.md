---
"@f10-io/kiln-orchestrator": patch
---

Apply sync-out commit patches one at a time and advance the sync-base ref after each landed commit, so a retry after a conflict does not re-apply earlier patches. Do not abort an existing user `git am` session, and list only the remaining patches in the recovery message.
