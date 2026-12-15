import { statusBadge } from "../dashboard-icons.js";
import { formatRunDate } from "../format-run-time.js";
import { PHASE_LABEL } from "../group-runs.js";
import {
  diagnosticSummary,
  orchestrationTitle,
} from "../orchestration-presentation.js";
import type {
  DashboardRun,
  JobAttempt,
  JobIncident,
  JobView,
} from "../types.js";

export interface OverviewOptions {
  readonly orchestrationTitle: string | undefined;
  readonly pending: boolean;
  readonly abortPending: boolean;
  readonly rerunError: string | undefined;
}

const escapeHtml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const contextLine = (run: DashboardRun, name: string | undefined): string => {
  const { meta } = run;
  if (meta === undefined) {
    return "";
  }
  return [
    meta.taskTitle === undefined ? undefined : name,
    PHASE_LABEL[meta.phase],
    meta.wave === undefined ? undefined : `Wave ${meta.wave}`,
  ]
    .filter(Boolean)
    .join(" · ");
};

const factsMarkup = (
  run: DashboardRun,
  pending: boolean,
  abortPending: boolean,
): string => `
      <dl class="facts">
        <div><dt>Run ID</dt><dd><code>${escapeHtml(run.displayId ?? run.runId)}</code></dd></div>
        <div><dt>Started</dt><dd><time datetime="${escapeHtml(run.startedAt)}">${formatRunDate(run.startedAt)}</time></dd></div>
        <div><dt>Duration</dt><dd class="duration"></dd></div>
        <div><dt>Iteration</dt><dd>${run.iteration}</dd></div>
        <div><dt>Workspace</dt><dd>${escapeHtml(run.workspaceName ?? "Working copy")}</dd></div>
        ${run.status === "running" ? `<div><button class="abort" type="button" ${abortPending ? "disabled" : ""}>${abortPending ? "Aborting…" : "Abort run"}</button></div>` : ""}
        ${run.status === "failed" && run.canRerun === true ? `<div><button class="rerun" type="button" ${pending ? "disabled" : ""}>${pending ? "Starting…" : "Rerun step"}</button></div>` : ""}
      </dl>`;

const rerunErrorMarkup = (message: string | undefined): string =>
  message === undefined
    ? ""
    : `<p class="rerun-error" role="alert">${escapeHtml(message)}</p>`;

const errorMarkup = (run: DashboardRun): string => {
  if (run.error === undefined) {
    return "";
  }
  const summary = diagnosticSummary(run.error);
  const details =
    summary === run.error
      ? ""
      : `<details><summary>Technical details</summary><pre>${escapeHtml(run.error)}</pre></details>`;
  return `<div class="error"><p>${escapeHtml(summary)}</p>${details}</div>`;
};

const issueMarkup = (run: DashboardRun): string => {
  const { issue } = run;
  return issue === undefined
    ? ""
    : `<issue-link href="${escapeHtml(issue.url)}" label="#${String(issue.number)} ${escapeHtml(issue.title)}"></issue-link>`;
};

/** The overview panel markup for one run. */
export const overviewMarkup = (
  run: DashboardRun,
  options: OverviewOptions,
): string => {
  const { meta } = run;
  const name =
    options.orchestrationTitle ??
    (meta === undefined
      ? undefined
      : orchestrationTitle(meta.orchestrationName, []));
  const title = meta?.taskTitle ?? name ?? run.label;
  const context = contextLine(run, name);
  return `
      ${meta === undefined ? "" : '<button class="back" type="button">‹ Orchestration overview</button>'}
      <div class="heading">
        <h2 class="title">${escapeHtml(title)}</h2>
        ${statusBadge(run.status)}
      </div>
      ${context === "" ? "" : `<p class="context">${escapeHtml(context)}</p>`}
      ${factsMarkup(run, options.pending, options.abortPending)}
      ${rerunErrorMarkup(options.rerunError)}
      ${errorMarkup(run)}
      ${issueMarkup(run)}
    `;
};

const attemptRow = (attempt: JobAttempt): string => `
      <tr>
        <td>${String(attempt.attempt)}</td>
        <td>${escapeHtml(attempt.status)}</td>
        <td><time datetime="${escapeHtml(attempt.startedAt)}">${formatRunDate(attempt.startedAt)}</time></td>
        <td>${escapeHtml(attempt.error ?? "")}</td>
      </tr>`;

const incidentRow = (incident: JobIncident): string => `
      <tr>
        <td>${escapeHtml(incident.kind)}</td>
        <td>${escapeHtml(incident.status)}</td>
        <td>${escapeHtml(incident.detail ?? "")}</td>
      </tr>`;

/** The job panel: attempts and supervisor incidents for one orchestration. */
export const jobMarkup = (input: {
  readonly view: JobView | undefined;
  readonly loading: boolean;
  readonly error: string | undefined;
}): string => {
  if (input.error !== undefined) {
    return `<section class="job"><h3>Job</h3><p class="job-error">${escapeHtml(input.error)}</p></section>`;
  }
  if (input.view === undefined) {
    return input.loading
      ? '<section class="job"><h3>Job</h3><p class="job-note">Loading attempts…</p></section>'
      : "";
  }
  const { job, attempts, incidents } = input.view;
  const attemptsMarkup =
    attempts.length === 0
      ? '<p class="job-note">No attempts yet.</p>'
      : `<table><thead><tr><th>#</th><th>Status</th><th>Started</th><th>Error</th></tr></thead><tbody>${attempts
          .map((attempt) => attemptRow(attempt))
          .join("")}</tbody></table>`;
  const incidentsMarkup =
    incidents.length === 0
      ? ""
      : `<h4>Incidents</h4><table><thead><tr><th>Kind</th><th>Status</th><th>Detail</th></tr></thead><tbody>${incidents
          .map((incident) => incidentRow(incident))
          .join("")}</tbody></table>`;
  return `<section class="job">
      <h3>Job <code>${escapeHtml(job.id)}</code> · ${escapeHtml(job.status)}</h3>
      <h4>Attempts (${String(attempts.length)}/${String(job.maxAttempts)})</h4>
      ${attemptsMarkup}
      ${incidentsMarkup}
    </section>`;
};
