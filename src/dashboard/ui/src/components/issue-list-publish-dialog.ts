import { mustQuery } from "../dom.js";
import type { PublishWorkGraphResult } from "../types.js";
import type { PublishPlan } from "./issue-list-publish.js";
import {
  publishDraftsMarkup,
  publishResultsMarkup,
} from "./issue-list-publish.js";
import { errorMessage } from "./issue-list-view.js";

export interface PublishDialogCallbacks {
  readonly publish: (
    rootId: string,
    expectedRevision: number,
    signal: AbortSignal,
  ) => Promise<PublishWorkGraphResult>;
  readonly published: (result: PublishWorkGraphResult) => void;
}

/** The confirm-and-report dialog behind an issue row's Publish action. */
export class PublishDialog {
  private readonly root: ParentNode;
  private readonly callbacks: PublishDialogCallbacks;
  private plan: PublishPlan | undefined;
  private revision = 0;
  private publishing = false;
  private request: AbortController | undefined;

  constructor(root: ParentNode, callbacks: PublishDialogCallbacks) {
    this.root = root;
    this.callbacks = callbacks;
    mustQuery(root, ".publish-close", HTMLButtonElement).addEventListener(
      "click",
      () => {
        this.close();
      },
    );
    mustQuery(root, ".publish-confirm", HTMLButtonElement).addEventListener(
      "click",
      () => {
        void this.confirm();
      },
    );
    mustQuery(root, ".publish-dialog", HTMLDialogElement).addEventListener(
      "close",
      () => {
        this.publishing = false;
        this.plan = undefined;
        this.request?.abort();
      },
    );
  }

  /** Open the dialog for the plan under one root, when there is one. */
  openFor(
    plans: ReadonlyMap<string, PublishPlan>,
    rootId: string,
    revision: number | undefined,
  ): void {
    const plan = [...plans.values()].find(
      (candidate) => candidate.rootId === rootId,
    );
    if (plan !== undefined && revision !== undefined) {
      this.open(plan, revision);
    }
  }

  open(plan: PublishPlan, revision: number): void {
    this.plan = plan;
    this.revision = revision;
    const dialog = this.dialog();
    const count = plan.drafts.length;
    mustQuery(dialog, ".publish-intro", HTMLElement).textContent =
      `${String(count)} draft ${count === 1 ? "sub-issue" : "sub-issues"} will be created in the project's issue tracker.`;
    mustQuery(dialog, ".publish-list", HTMLElement).innerHTML =
      publishDraftsMarkup(plan.drafts);
    const results = mustQuery(dialog, ".publish-results", HTMLElement);
    results.hidden = true;
    results.innerHTML = "";
    const failure = mustQuery(dialog, ".publish-error", HTMLElement);
    failure.hidden = true;
    failure.textContent = "";
    const confirm = mustQuery(dialog, ".publish-confirm", HTMLButtonElement);
    confirm.hidden = false;
    confirm.disabled = false;
    confirm.textContent = "Publish";
    if (!dialog.open) {
      dialog.showModal();
    }
  }

  close(): void {
    const dialog =
      this.root.querySelector<HTMLDialogElement>(".publish-dialog");
    if (dialog?.open === true) {
      dialog.close();
    }
    this.plan = undefined;
    this.request?.abort();
  }

  private dialog(): HTMLDialogElement {
    return mustQuery(this.root, ".publish-dialog", HTMLDialogElement);
  }

  private begin(controller: AbortController): void {
    this.publishing = true;
    this.request = controller;
  }

  private end(): void {
    this.publishing = false;
    this.request = undefined;
  }

  private setBusy(confirm: HTMLButtonElement, busy: boolean): void {
    confirm.disabled = busy;
    confirm.textContent = busy ? "Publishing…" : "Publish";
  }

  private showResults(
    dialog: HTMLDialogElement,
    result: PublishWorkGraphResult,
  ): void {
    const results = mustQuery(dialog, ".publish-results", HTMLElement);
    results.innerHTML = publishResultsMarkup(result.results);
    results.hidden = false;
    mustQuery(dialog, ".publish-confirm", HTMLButtonElement).hidden = true;
  }

  private showFailure(dialog: HTMLDialogElement, error: unknown): void {
    const failure = mustQuery(dialog, ".publish-error", HTMLElement);
    failure.textContent = errorMessage(error);
    failure.hidden = false;
  }

  private async confirm(): Promise<void> {
    const { plan, callbacks } = this;
    if (plan === undefined || this.publishing) {
      return;
    }
    const dialog = this.dialog();
    const confirm = mustQuery(dialog, ".publish-confirm", HTMLButtonElement);
    const controller = new AbortController();
    this.begin(controller);
    this.setBusy(confirm, true);
    mustQuery(dialog, ".publish-error", HTMLElement).hidden = true;
    try {
      const result = await callbacks.publish(
        plan.rootId,
        this.revision,
        controller.signal,
      );
      if (controller.signal.aborted) {
        return;
      }
      callbacks.published(result);
      this.showResults(dialog, result);
    } catch (error) {
      if (!controller.signal.aborted) {
        this.showFailure(dialog, error);
      }
    } finally {
      this.end();
      this.setBusy(confirm, false);
    }
  }
}
