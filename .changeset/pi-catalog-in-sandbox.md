---
"@ai-hero/sandcastle": patch
---

Pi now finds the models you configured on the host inside the sandbox. A sandbox gets a private home, so pi in it knew none of the custom providers in your `~/.pi/agent/models.json` and reported the model as missing (`Model "provider/model" not found`). Sandcastle copies that catalog into the sandbox's pi config dir before the agent runs; declare the provider's key in `.sandcastle/.env` (`TOKENHARBOR_API_KEY=`) and it reaches the agent like any other credential.
