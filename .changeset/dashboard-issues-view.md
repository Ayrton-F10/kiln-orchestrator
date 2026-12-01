---
"@ai-hero/sandcastle": minor
---

Add an **Issues** view to the dashboard. It lists a project's open GitHub Issues through the host's authenticated `gh` CLI, with label and text filtering, a refresh button, and a Running/Completed/Failed chip when an orchestration already references the issue. **Orchestrate** on a row opens the launch form with the issue's reference, a title-derived name, and its title, URL and body as the prompt. Other issue trackers show an explanatory empty state.
