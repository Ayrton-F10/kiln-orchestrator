import { mustQuery } from "../dom.js";

export interface IssueListCallbacks {
  readonly search: (query: string) => void;
  readonly refresh: () => void;
  readonly label: (label: string) => void;
  readonly publish: (rootId: string) => void;
  readonly orchestrate: (ref: string) => void;
  readonly selectOrchestration: (orchestrationId: string) => void;
}

const labelOf = (target: EventTarget | null): string | undefined => {
  if (!(target instanceof Element)) {
    return undefined;
  }
  const chip = target.closest("button[data-label]");
  return chip instanceof HTMLButtonElement ? chip.dataset.label : undefined;
};

const orchestrationOf = (target: EventTarget | null): string | undefined => {
  if (!(target instanceof Element)) {
    return undefined;
  }
  const chip = target.closest("button[data-orchestration-id]");
  return chip instanceof HTMLButtonElement
    ? chip.dataset.orchestrationId
    : undefined;
};

const issueRefOf = (target: EventTarget | null): string | undefined => {
  if (!(target instanceof Element)) {
    return undefined;
  }
  const button = target.closest("button[data-action='orchestrate']");
  if (button === null) {
    return undefined;
  }
  const row = button.closest("li[data-ref]");
  return row instanceof HTMLElement ? row.dataset.ref : undefined;
};

const publishRootOf = (target: EventTarget | null): string | undefined => {
  if (!(target instanceof Element)) {
    return undefined;
  }
  const button = target.closest("button[data-action='publish']");
  return button instanceof HTMLButtonElement
    ? button.dataset.rootId
    : undefined;
};

/** Attach the Issues view's DOM listeners after its markup is rendered. */
export const wireIssueList = (
  root: ShadowRoot,
  callbacks: IssueListCallbacks,
): void => {
  mustQuery(root, ".search input", HTMLInputElement).addEventListener(
    "input",
    (event) => {
      const { target } = event;
      if (target instanceof HTMLInputElement) {
        callbacks.search(target.value);
      }
    },
  );
  mustQuery(root, ".refresh", HTMLButtonElement).addEventListener(
    "click",
    () => {
      callbacks.refresh();
    },
  );
  mustQuery(root, ".label-filter", HTMLElement).addEventListener(
    "click",
    (event) => {
      const label = labelOf(event.target);
      if (label !== undefined) {
        callbacks.label(label);
      }
    },
  );
  mustQuery(root, ".issues", HTMLElement).addEventListener("click", (event) => {
    const orchestrationId = orchestrationOf(event.target);
    if (orchestrationId !== undefined) {
      callbacks.selectOrchestration(orchestrationId);
      return;
    }
    const rootId = publishRootOf(event.target);
    if (rootId !== undefined) {
      callbacks.publish(rootId);
      return;
    }
    const ref = issueRefOf(event.target);
    if (ref !== undefined) {
      callbacks.orchestrate(ref);
    }
  });
};
