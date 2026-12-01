---
"@ai-hero/sandcastle": patch
---

`packageCacheDirs` now builds its paths for the platform it is given, not the host's. A Windows host asking for a Linux or macOS layout gets the POSIX paths it asked for instead of backslash-separated ones.
