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

Use short, stable, lowercase `key` values (letters, numbers and hyphens). Give each deliverable a deterministic `branch` of the form `sandcastle/task-<key>` so replanning reaches the same branch.

For every deliverable write:

- `key`: a unique identifier used by `dependsOn`.
- `title`: one short line.
- `body`: a complete implementation brief that an implementer can follow without rereading this conversation. Include the relevant part of the user's document.
- `acceptance`: a non-empty list of observable criteria. Each item must be checkable by reading code, running a command, or inspecting test output.
- `dependsOn`: the keys that must finish first, or an empty array.
- `branch`: the deterministic branch name described above.

# OUTPUT

Emit only a JSON object wrapped in `<plan>` tags, with a single `tasks` array. Always emit the tags, even when the document needs no work: `<plan>{"tasks":[]}</plan>`.

<plan>
{"tasks":[{"key":"example","title":"Example deliverable","body":"Implement the example.","acceptance":["The example is implemented."],"dependsOn":[],"branch":"sandcastle/task-example"}]}
</plan>
