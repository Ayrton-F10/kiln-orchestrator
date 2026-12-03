---
"@ai-hero/sandcastle": patch
---

Harden the dashboard against cross-site requests. Mutating routes reject a request whose `Origin` is not the dashboard, including a browser request that omits `Origin` but is marked `Sec-Fetch-Site: cross-site`. The shared guard derives the scheme from the request so TLS-terminating proxies work, and it rejects untrusted `Host` values so DNS rebinding cannot spoof the dashboard origin.
