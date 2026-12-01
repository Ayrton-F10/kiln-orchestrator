import { icon } from "../dashboard-icons.js";
import { isListedIssue } from "../data-source.js";
import { customEventDetail } from "../dom.js";
import type { ListedIssue } from "../types.js";
import styles from "./app-shell.css?inline";

export const APP_SHELL_TEMPLATE = `<style>${styles}</style>
  <aside class="sidebar">
    <workspace-tabs></workspace-tabs>
    <nav aria-label="Workspace">
      <div class="runs-nav"><button type="button" id="runs-nav">${icon("history")} Runs</button><button class="new-run-btn" id="new-run-btn" type="button" aria-label="New run" title="New run" aria-haspopup="dialog">${icon("plus")}</button></div>
      <button type="button" id="archived-nav">${icon("archived")} Archived</button>
      <button type="button" id="issues-nav">${icon("issues")} Issues <span class="count" id="issues-count" hidden></span></button>
      <button type="button" id="settings-nav">${icon("settings")} Project settings</button>
    </nav>
    <div class="sidebar-foot"><span id="connection" class="connection" role="status">Connecting…</span><theme-toggle></theme-toggle></div>
  </aside>
  <section class="main-panel" aria-label="Workspace content">
    <header class="topbar">
      <div class="path" aria-label="Current view"><span id="workspace-name">Kiln</span><span aria-hidden="true">›</span><span id="view-name" aria-current="page">Runs</span></div>
      <label class="search">${icon("search")}<input type="search" aria-label="Search runs" placeholder="Search runs…"></label>
    </header>
    <div class="shell">
      <div class="banners" aria-live="polite"></div>
      <div class="history">
        <button class="back" id="back-to-runs" type="button" hidden>← Back to runs</button>
        <div class="run-library"><run-list pane></run-list></div>
        <run-detail tabindex="-1" hidden></run-detail>
        <orchestration-overview tabindex="-1" hidden></orchestration-overview>
        <issue-list tabindex="-1" hidden></issue-list>
      </div>
      <project-settings hidden></project-settings>
    </div>
  </section>
  <dialog id="modal" aria-labelledby="modal-title">
    <div class="modal-header"><h2 id="modal-title">New orchestration</h2><button class="modal-close" id="modal-close" type="button" aria-label="Close">&times;</button></div>
    <orchestrate-form></orchestrate-form>
  </dialog>`;

export interface ModalCallbacks {
  readonly openForm: (
    modal: HTMLDialogElement | null,
    issue?: ListedIssue,
  ) => void;
  readonly showSuccess: (
    message: string,
    modal: HTMLDialogElement | null,
  ) => void;
  readonly reload: () => void;
}

const hasRetryTarget = (event: Event): boolean =>
  event.target instanceof HTMLElement &&
  Object.hasOwn(event.target.dataset, "retry");

/** Wire the New orchestration dialog and the events that open it. */
export const wireModal = (
  root: ShadowRoot,
  callbacks: ModalCallbacks,
): void => {
  const modal = root.querySelector<HTMLDialogElement>("#modal");
  root.addEventListener("orchestrate-submitted", () => {
    callbacks.showSuccess("Orchestration started.", modal);
  });
  root.querySelector("#new-run-btn")?.addEventListener("click", () => {
    callbacks.openForm(modal);
  });
  root.addEventListener("orchestrate-close", () => {
    modal?.close();
  });
  root.querySelector("#modal-close")?.addEventListener("click", () => {
    modal?.close();
  });
  root.querySelector(".banners")?.addEventListener("click", (event) => {
    if (hasRetryTarget(event)) {
      callbacks.reload();
    }
  });
  root.addEventListener("orchestrate-issue", (event) => {
    const issue = customEventDetail(event, isListedIssue);
    if (issue !== undefined) {
      callbacks.openForm(modal, issue);
    }
  });
};
