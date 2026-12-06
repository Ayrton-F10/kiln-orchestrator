---
"@ai-hero/sandcastle": minor
---

Add the `piProvisioner` sandbox provisioner. It carries the host's pi model catalog — `models.json` — into a sandbox's pi config dir before the agent runs, so pi resolves a `provider/model` id the host knows through a custom provider. A sandbox that already shares the host's catalog is left alone.

`piProvisioner` is exported from `@ai-hero/sandcastle`, together with the `SandboxProvisioner`, `SandboxProvisionerInput` and `SandboxProvisionerSandbox` types a caller supplies to register a provisioner.
