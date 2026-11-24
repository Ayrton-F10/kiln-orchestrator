/// <reference lib="es2023.array" />

import { PHASE_LABEL, PHASE_ORDER } from "../group-runs.js";
import type { HistoryEntry, Session, Workspace } from "./fixtures.js";
import { icon, statusBadge } from "../dashboard-icons.js";
import { previewLauncher } from "./launch-preview.js";

const dateFormat = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

export const tags = (names: readonly string[]): string =>
  names.map((name) => `<span class="hp-tag">${name}</span>`).join("");

export const escapeRunText = (text: string): string =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

export const displayDate = (date: string): string =>
  `<time datetime="${date}">${dateFormat.format(new Date(date))}</time>`;

const sessionDisclosure = (session: Session, label: string): string => `
  <details class="hp-session">
    <summary>
      <span class="hp-summary-label">${label}</span>
      ${statusBadge(session.status)}
      <span class="hp-session-time">${session.time}</span>
    </summary>
    <pre>${session.output ?? "This phase is queued."}</pre>
  </details>`;

export const deliverableView = (entry: HistoryEntry): string => {
  const shared = entry.sessions
    .map((session) => sessionDisclosure(session, PHASE_LABEL[session.phase]))
    .join("");
  const hasFailedDeliverable =
    entry.deliverables?.some((item) =>
      item.sessions.some(({ status }) => status === "failed"),
    ) === true;
  const deliverables = (entry.deliverables ?? [])
    .map((deliverable, index) => {
      const sessions = deliverable.sessions
        .map((session) =>
          sessionDisclosure(session, PHASE_LABEL[session.phase]),
        )
        .join("");
      const failed = deliverable.sessions.some(
        ({ status }) => status === "failed",
      );
      return `<details class="hp-group"${failed || (index === 0 && !hasFailedDeliverable) ? " open" : ""}>
        <summary>
          <span class="hp-summary-label">${deliverable.title}</span>
          ${failed ? statusBadge("failed") : `<span class="hp-count">${deliverable.sessions.length} ${deliverable.sessions.length === 1 ? "run" : "runs"}</span>`}
        </summary>
        <p>${deliverable.summary}</p>
        <div class="hp-nested">${sessions}</div>
      </details>`;
    })
    .join("");
  return `
    ${deliverables === "" ? "" : `<h3>Deliverables</h3><div class="hp-stack">${deliverables}</div>`}
    <h3>Orchestration phases</h3><div class="hp-stack">${shared}</div>`;
};

const withContext = (entry: HistoryEntry) => [
  ...entry.sessions.map((session) => ({ session, context: "Orchestration" })),
  ...(entry.deliverables ?? []).flatMap(({ sessions, title }) =>
    sessions.map((session) => ({ session, context: title })),
  ),
];

export const phaseView = (entry: HistoryEntry): string => {
  const runs = withContext(entry);
  const groups = PHASE_ORDER.flatMap((phase) => {
    const matches = runs.filter(({ session }) => session.phase === phase);
    if (matches.length === 0) {
      return [];
    }
    const failures = matches.filter(
      ({ session }) => session.status === "failed",
    );
    return [
      `<details class="hp-group"${failures.length > 0 ? " open" : ""}>
      <summary>
        <span class="hp-summary-label">${PHASE_LABEL[phase]}</span>
        ${failures.length === 0 ? "" : statusBadge("failed")}
        <span class="hp-count">${matches.length} ${matches.length === 1 ? "run" : "runs"}</span>
      </summary>
      <div class="hp-nested">${matches.map(({ session, context }) => sessionDisclosure(session, context)).join("")}</div>
    </details>`,
    ];
  });
  return `<h3>Agent phases</h3><div class="hp-stack">${groups.join("")}</div>`;
};

export const activityView = (entry: HistoryEntry): string => {
  const sessions = withContext(entry)
    .toSorted((left, right) =>
      right.session.time.localeCompare(left.session.time),
    )
    .map(({ session, context }) =>
      sessionDisclosure(
        session,
        entry.deliverables === undefined
          ? PHASE_LABEL[session.phase]
          : `${PHASE_LABEL[session.phase]} · ${context}`,
      ),
    );
  return `<h3>Activity</h3><div class="hp-stack">${sessions.join("")}</div>`;
};

export const navigation = [
  { id: "history", label: "Runs" },
  { id: "archived", label: "Archived" },
  { id: "settings", label: "Project settings" },
] as const;

export const shellMarkup = `
  <aside class="hp-sidebar">
    <div class="hp-sidebar-top">
      <details class="hp-workspace">
        <summary>
          <span class="hp-project-icon"></span>
          <span class="hp-project-name"></span>
        </summary>
        <div class="hp-workspace-options"></div>
      </details>
      <button class="hp-mobile-nav" type="button" aria-controls="hp-nav" aria-expanded="false">Menu</button>
    </div>
    <nav id="hp-nav" aria-label="Workspace">
      ${navigation
        .map(({ id, label }) => {
          const button = `<button type="button" data-view="${id}">${icon(id)}<span>${label}</span></button>`;
          return id === "history"
            ? `<div class="hp-runs-nav">${button}<button type="button" class="hp-new-run" aria-label="New run" title="New run" aria-haspopup="dialog">${icon("plus")}</button></div>`
            : button;
        })
        .join("")}
    </nav>
    <div class="hp-sidebar-footer">
      <span>Kiln</span>
      <button class="hp-theme" type="button">Theme</button>
    </div>
  </aside>
  <section class="hp-main" aria-label="Workspace content">
    <header class="hp-top">
      <div class="hp-path">
        <span class="hp-path-workspace"></span>
        <span aria-hidden="true">›</span>
        <h1 class="hp-path-view" tabindex="-1"></h1>
      </div>
      <label class="hp-search">
        ${icon("search")}
        <span class="hp-visually-hidden">Search runs</span>
        <input type="search" placeholder="Search runs">
      </label>
    </header>
    <div class="hp-pane hp-history">
      <div class="hp-run-controls">
        <div class="hp-filters" role="group" aria-label="Filter by tag"></div>
        <button type="button" class="hp-compare">Compare agent layouts</button>
      </div>
      <div class="hp-results"></div>
    </div>
    <div class="hp-pane hp-detail" hidden></div>
    <div class="hp-pane hp-settings" hidden></div>
  </section>
  ${previewLauncher}
  <div class="hp-switcher" role="group" aria-label="Agent layout" hidden>
    <button type="button" data-step="-1" aria-label="Previous layout">←</button>
    <span><small>Agent layout</small><strong aria-live="polite"></strong></span>
    <button type="button" data-step="1" aria-label="Next layout">→</button>
  </div>`;

export const settingsView = (
  workspace: Workspace,
): string => `<h1 tabindex="-1">Project settings</h1>
    <p class="hp-description">${workspace.path}</p>
    <h3>Saved defaults</h3>
    <dl><div><dt>Project code</dt><dd>${workspace.projectCode ?? "RUN (default)"}</dd></div>${[
      "Agent",
      "Model",
      "Sandbox provider",
      "Review engine",
    ]
      .map(
        (name, index) =>
          `<div><dt>${name}</dt><dd>${workspace.defaults[index]}</dd></div>`,
      )
      .join("")}</dl>`;

export const detailView = (
  entry: HistoryEntry,
  label: string,
  renderAgentLayout: (entry: HistoryEntry) => string,
): string => `
    <button type="button" class="hp-back" data-back>← ${label}</button>
    <article>
      <h1 tabindex="-1">${escapeRunText(entry.title)}</h1>
      <div class="hp-detail-meta">${statusBadge(entry.status)} ${displayDate(entry.date)} ${tags(entry.tags)}</div>
      <p class="hp-description">${escapeRunText(entry.summary)}</p>
      ${entry.deliverables === undefined ? activityView(entry) : renderAgentLayout(entry)}
    </article>`;

export const bindAgentLayoutShortcuts = (
  switcher: HTMLElement,
  changeVariant: (step: number) => void,
): void => {
  globalThis.addEventListener("keydown", (event) => {
    if (
      switcher.hidden === true ||
      document.querySelector(".hp-launch[open]") !== null ||
      event.defaultPrevented ||
      event.altKey ||
      event.metaKey ||
      event.ctrlKey ||
      (event.target instanceof Element &&
        event.target.closest("input, textarea, select, [contenteditable]"))
    ) {
      return;
    }
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
      return;
    }
    event.preventDefault();
    changeVariant(event.key === "ArrowLeft" ? -1 : 1);
  });
};

export const replaceAgentLayoutUrl = (
  variant: string,
  selectedId?: string,
): void => {
  const url = new URL(globalThis.location.href);
  url.searchParams.set("variant", variant);
  if (selectedId === undefined) {
    url.searchParams.delete("entry");
  } else {
    url.searchParams.set("entry", selectedId);
  }
  globalThis.history.replaceState(null, "", url);
};
