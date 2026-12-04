# Keep upstream names in the fork

## Context

Kiln is a fork of upstream Sandcastle. Keeping up with upstream is part of
maintaining it: every upstream change lands in code this fork also edits, so
the size and shape of our diff determines how expensive that merge is.

ADR 0026 proposed a stage 4 rename of "orchestration" to "implementation"
across the CLI, types, routes, events, files and docs. The rename was
implemented and then discarded unmerged. It touched about 174 files and 2,000
occurrences, and every future upstream edit to one of those files would have
conflicted on an identifier rather than on behaviour. The benefit was
vocabulary; the cost was permanent merge friction.

## Decision

**Keep upstream-owned names.** Do not rename, move, remove, reorganize, or
broadly rewrite upstream files, directories, exported symbols, routes, SSE
event names, CLI commands, config keys, or public types. This includes
"orchestration" and "implementer" in code, even though ADR 0026 uses
"implementation" and "author" as the user-facing vocabulary.

**Translate at the edge.** If our vocabulary differs, apply it in user-facing
copy, docs, or a dedicated presentation/adapter module. Code identifiers stay
aligned with upstream.

**Prefer additive changes.** Put fork-specific behaviour in new files or
modules. Touch an upstream file only with a small, localized hunk. Avoid
repo-wide renames, codemods and formatting sweeps.

**Treat fork-breaking changes as a stop sign.** A change that renames, moves,
removes, reorganizes or broadly rewrites upstream-owned code, or changes an
upstream public contract, must be raised with the user before implementation:
what moves, why, the merge-conflict cost, and a fork-local alternative. This
rule lives in `CLAUDE.md` for agents.

**Reject stage 4.** The rename of orchestration to implementation is not
pursued. ADR 0026's vocabulary still guides user-facing language, but the code
keeps upstream names.

## Consequences

- The code, CLI, routes and public API keep the upstream "orchestration"
  vocabulary, so upstream merges stay tractable.
- User-facing docs and copy can still say "implementation" and "author" where
  that is clearer; the mapping is intentional, not an inconsistency.
- Adding a feature now means finding an additive seam first. If none exists,
  the change is flagged as fork-breaking before any code is written.
- A future rename must come from upstream, or be confined to a presentation or
  adapter layer that upstream does not own.
