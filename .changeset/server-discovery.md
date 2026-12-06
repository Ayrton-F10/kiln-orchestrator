---
"@ai-hero/sandcastle": minor
---

Add a server discovery file so Kiln clients can find the local server. It lives at `$XDG_CONFIG_HOME/kiln/server.json` (falling back to `~/.config/kiln/server.json`) and records the server's URL, pid, bearer token, generation, start time and version. It is written atomically, so a reader never sees a half-written entry, and it is created owner-only because the token authenticates the server's ingest endpoints.

Reading the entry health-checks the advertised server against `GET <url>/api/health` and compares the reported pid: a live server is reused, while a stale, unreachable or pid-mismatched entry — or one that cannot be read — is reported so the caller can start a fresh server and replace it.
