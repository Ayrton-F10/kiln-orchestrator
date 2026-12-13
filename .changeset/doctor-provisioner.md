---
"@ai-hero/sandcastle": patch
---

Report a failed pi catalog preparation in `kiln doctor` as a warning finding
instead of hiding it. A preparation that fails now leaves a "sandbox
provisioning" warning naming the cause, so a later catalog check is not mistaken
for the source of a sandbox that was never prepared.
