# Prompt (loose idea for /wayfinder): Sandcastle agent-progress dashboard

## Loose idea

Build a **complete, modern dashboard UI** for monitoring Sandcastle agent progress. The
existing dashboard is a single inline-HTML file served by the Node backend
(`src/dashboard/ui/index.html`, served from `src/dashboard/routes.ts`); it is dark-only,
hand-rolled CSS/JS, and lacks most of the progress-tracking affordances below. This
effort finds the way to a dashboard that is a first-class, TypeScript-built UI.

### Context (what already exists)

- Backend: `src/dashboard/server.ts`, `registry.ts`, `tracker.ts`, `routes.ts`, `types.ts`,
  `jj.ts`. Exposes `/`, `/api/state`, `/api/events` (SSE), `/api/summary`, diff endpoints,
  abort endpoint. State model: `DashboardRun` (runId, label, status, iteration, startedAt,
  finishedAt, latestChanges, events), plus a jj change graph and an event history.
- Data captured per run: agent stream events (text/tool calls, per iteration + timestamp),
  iteration lifecycle events, jj/git changes + commits, abort signal.
- Persistence: `.sandcastle/dashboard-state.json` (best-effort), logs at
  `.sandcastle/logs/<runId>.log`, summary at `OUTPUT_DIR/summary.md`.
- Distribution: npm package ships only `dist/`; build is tsup + `scripts/copy-templates.mjs`
  postbuild. The UI must end up as static assets served from disk by the backend.

### Required capabilities

1. **TypeScript UI** — the whole frontend in TypeScript (not inline JS in HTML).
2. **Light and dark modes** — both, with a toggle and system-preference default.
3. **Individual agent progress** — per-run card/row showing label, current iteration,
   progress through iterations, status, and a live agent stream view.
4. **Parallel runs visualization** — show concurrent runs at once, ideally a graph/timeline
   (Gantt or swimlane) of overlapping runs and their iterations.
5. **Links to artifacts** — clickable links to run logs, summary, diffs, commits/changes,
   workspace names, and (where applicable) branches.
6. **Issue metadata** — clear display of the issue number, title/description, and a link
   to the issue being worked on for each run.
7. **Completion date** — when a run finished (timestamp), not just elapsed.
8. **Status badge** — running / completed / failed / aborted / queued, visually distinct
   in both themes.
9. **Elapsed time** — live-updating duration for running runs; final duration for done ones.

### Open questions to decide (stack and shape)

- Frontend stack: framework (React/Vue/Svelte/Solid/vanilla), bundler (Vite/esbuild),
  styling (Tailwind/CSS modules/vanilla), charting (which lib for the parallel-runs graph),
  state management, routing.
- Whether to evolve the UI in place (`src/dashboard/ui/`) or split into a separate
  frontend project built into `dist/` via the existing postbuild copy step.
- How issue numbers/descriptions/links enter the data model: does `run()`/`trackRun`
  accept issue metadata, or is it derived from the task/branch? Needs a decision + possibly
  a `RunOptions`/`DashboardRun` change.
- Real-time transport: keep SSE or move to WebSockets; reconnection/backoff.
- Accessibility, keyboard navigation, responsive layout.
- Testing strategy for the UI (component tests, e2e).

### Notes for the map

- Consult `codebase-design` and `domain-modeling` skills when shaping modules/seams.
- The backend data model lives in `src/dashboard/types.ts`; any frontend contract change
  should be reflected there.
- Keep the backend's "local only, 127.0.0.1" stance unless a ticket decides otherwise.
- Destination is a spec/decision set clear enough that an implementation pass can build
  the UI without further product decisions.
