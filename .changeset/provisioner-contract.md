---
"@ai-hero/sandcastle": minor
---

Add a `SandboxProvisioner` extension point. `SandcastleExtensions` now accepts `provisioners`, whose `beforeAgentRun` hook receives the sandbox operations, the agent provider, the repository directory inside the sandbox and the sandbox's home directory, and prepares a sandbox before the agent starts in it. A provisioner that throws or rejects never fails the run. This is the seam the pi model catalog will move behind.
