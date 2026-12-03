# TASK DOCUMENT

The user supplied one Markdown document. It is the source of truth for the work.

Path: `{{TASK_FILE}}`

<task-document>
{{TASK_DOCUMENT}}
</task-document>

# REPOSITORY CONTEXT

<repo-context>
{{REPO_CONTEXT}}
</repo-context>

The repository uses {{VCS}}. You may explore it to ground your plan, but you must not change any files.

# YOUR JOB

Decompose the document into the smallest set of independently testable deliverables that together complete it. For each deliverable decide which other deliverables it depends on. Two deliverables should be separate only when they can be implemented in parallel without editing the same files; otherwise make one deliverable depend on the other.

Emit the plan as a tree. A node with `children` is a **group**: a decomposed part of the work that is never implemented itself. It has a `key`, `title`, `dependsOn` and `children`, and must not have `body`, `acceptance` or `branch`. Use a group only when it makes the decomposition easier to follow; a flat list is fine. Every other node is a **deliverable**: it has a `key`, `title`, `body`, `acceptance`, `dependsOn` and `branch`, and no `children`.

A dependency on a group means "after every deliverable in that group finishes". A group's dependencies apply to every deliverable inside it.

Use short, stable, lowercase `key` values (letters, numbers and hyphens). Give each deliverable a deterministic `branch` of the form `sandcastle/task-<key>` so replanning reaches the same branch.

For every deliverable write:

- `key`: a unique identifier used by `dependsOn`.
- `title`: one short line.
- `body`: a complete implementation brief that an implementer can follow without rereading this conversation. Include the relevant part of the user's document.
- `acceptance`: a non-empty list of observable criteria. Each item must be checkable by reading code, running a command, or inspecting test output.
- `dependsOn`: the keys that must finish first, or an empty array.
- `branch`: the deterministic branch name described above.

# OUTPUT

Emit only a JSON object wrapped in `<plan>` tags, with a single `tasks` array. Each entry is a group or a deliverable. Always emit the tags, even when the document needs no work: `<plan>{"tasks":[]}</plan>`.

<plan>
{"tasks":[
  {"key":"api","title":"API","dependsOn":[],"children":[
    {"key":"api-schema","title":"Define the API schema","body":"Add the schema described in the document.","acceptance":["The schema validates the documented payloads."],"dependsOn":[],"branch":"sandcastle/task-api-schema"},
    {"key":"api-routes","title":"Add the API routes","body":"Serve the schema over HTTP.","acceptance":["The documented routes return the schema's shape."],"dependsOn":["api-schema"],"branch":"sandcastle/task-api-routes"}
  ]},
  {"key":"docs","title":"Update the docs","body":"Document the new API.","acceptance":["The docs describe every route."],"dependsOn":["api"],"branch":"sandcastle/task-docs"}
]}
</plan>
