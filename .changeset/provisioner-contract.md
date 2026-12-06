---
"@ai-hero/sandcastle": minor
---

Add a `SandboxProvisioner` extension point. `SandcastleExtensions` now accepts `provisioners`, whose `beforeAgentRun` hook receives the sandbox operations, the agent provider, the repository directory inside the sandbox and the sandbox's home directory, and prepares a sandbox before the agent starts in it. A provisioner that throws or rejects never fails the run; its failure is surfaced on the run's display and log so it can be diagnosed instead of reappearing later as a confusing agent error. This is the seam the pi model catalog will move behind.
