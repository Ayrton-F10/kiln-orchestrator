---
"@ai-hero/sandcastle": minor
---

Carry the host's opencode provider definitions into a sandbox, so an agent inside it can use a model the host reaches through a configured provider.

A native sandbox gives the agent a private home, so the opencode config that declares a provider — a gateway, a local vLLM — was not there, and the agent failed with `provider.no-route` before it wrote a line. The provider definitions now reach the sandbox's opencode config dir. A credential on disk never travels: a provider's key stays an environment reference, and the sandbox's own environment supplies the value, so only the keys declared in `.sandcastle/.env` reach the sandbox.
