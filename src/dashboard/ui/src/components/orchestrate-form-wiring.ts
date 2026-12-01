import { reviewCheckFailure } from "../../../../orchestrate/review-check.js";
import { dashboardApi } from "../dashboard-url.js";
import { mustQuery } from "../dom.js";
import type { LaunchPayload } from "./launch-summary.js";
import { fieldsMarkup, readErrorBody } from "./orchestrate-form-support.js";
import type { FormView, LaunchErrorBody } from "./orchestrate-form-support.js";

interface LaunchElements {
  readonly title: HTMLElement;
  readonly status: HTMLElement;
  readonly action: HTMLButtonElement;
}

export interface WireCallbacks {
  readonly render: () => void;
  readonly syncSubmit: () => void;
  readonly submit: (form: HTMLFormElement) => Promise<void>;
  readonly loadPromptFile: (file: File) => Promise<void>;
  readonly agentChanged: (name: string) => void;
  readonly modelChanged: (value: string) => void;
  readonly reviewAgentChanged: (value: string) => void;
}

const draftNames = [
  "name",
  "issue",
  "prompt",
  "agents",
  "sandbox",
  "vcs",
  "maxIterations",
  "customModel",
];

/** Replace the fields markup, carrying over a draft from the previous form. */
export const renderFields = (root: ShadowRoot, view: FormView): void => {
  const fields = mustQuery(root, ".fields", HTMLElement);
  const previous = fields.querySelector("form");
  const draft = previous === null ? null : new FormData(previous);
  fields.innerHTML = fieldsMarkup(view);
  for (const name of draftNames) {
    const value = draft?.get(name);
    const control = fields.querySelector<
      HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
    >(`[name="${name}"]`);
    if (control !== null && typeof value === "string") {
      control.value = value;
    }
  }
};

const wireSelects = (root: ShadowRoot, callbacks: WireCallbacks): void => {
  const agentSelect = root.querySelector<HTMLSelectElement>(
    'select[name="agent"]',
  );
  const modelSelect = root.querySelector<HTMLSelectElement>(
    'select[name="model"]',
  );
  const reviewAgentSelect = root.querySelector<HTMLSelectElement>(
    'select[name="reviewAgent"]',
  );

  agentSelect?.addEventListener("change", () => {
    callbacks.agentChanged(agentSelect.value);
  });

  modelSelect?.addEventListener("change", () => {
    callbacks.modelChanged(modelSelect.value);
  });

  reviewAgentSelect?.addEventListener("change", () => {
    callbacks.reviewAgentChanged(reviewAgentSelect.value);
  });
};

/** Attach the form's listeners after its markup is rendered. */
export const wireForm = (root: ShadowRoot, callbacks: WireCallbacks): void => {
  const form = root.querySelector<HTMLFormElement>("form");
  const fileInput = root.querySelector<HTMLInputElement>('input[type="file"]');
  const textarea = root.querySelector<HTMLTextAreaElement>(
    'textarea[name="prompt"]',
  );
  if (form === null || fileInput === null || textarea === null) {
    return;
  }
  fileInput.addEventListener("change", () => {
    const file = fileInput.files?.[0];
    if (file !== undefined) {
      void callbacks.loadPromptFile(file);
    }
  });
  textarea.addEventListener("input", () => {
    callbacks.syncSubmit();
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void callbacks.submit(form);
  });
  wireSelects(root, callbacks);
};

const submitFailureMessage = (
  status: number,
  error: LaunchErrorBody,
): string => {
  if (error.error === "PR-Agent is not available") {
    return reviewCheckFailure(error.detail ?? "");
  }
  if (status === 409) {
    return "An orchestration is already running in this workspace.";
  }
  if (error.error !== undefined && error.error.trim() !== "") {
    return error.error;
  }
  return `Kiln could not start the orchestration (HTTP ${status}).`;
};

const launchElements = (root: ShadowRoot): LaunchElements => ({
  title: mustQuery(root, "#launch-title", HTMLElement),
  status: mustQuery(root, ".launch-status", HTMLElement),
  action: mustQuery(root, ".launch-action", HTMLButtonElement),
});

const showLaunching = (root: ShadowRoot, elements: LaunchElements): void => {
  const { title, status, action } = elements;
  title.textContent = "Starting orchestration…";
  status.textContent = "";
  status.classList.remove("error");
  action.hidden = true;
  mustQuery(root, ".fields", HTMLElement).hidden = true;
  mustQuery(root, ".launch", HTMLElement).hidden = false;
  title.focus();
};

const postLaunch = async (payload: LaunchPayload): Promise<void> => {
  const response = await fetch(dashboardApi("/api/orchestrate"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (response.ok) {
    return;
  }
  const error = await readErrorBody(response);
  throw new Error(submitFailureMessage(response.status, error));
};

const showLaunchEnd = (
  elements: LaunchElements,
  succeeded: boolean,
  error: unknown,
): void => {
  const { title, status, action } = elements;
  if (succeeded) {
    title.textContent = "Orchestration started";
    status.textContent = "Follow its progress in Runs.";
  } else {
    title.textContent = "Orchestration could not start";
    status.textContent =
      error instanceof Error ? error.message : "The launch request failed.";
    status.classList.add("error");
  }
  action.textContent = succeeded ? "Done" : "Back to form";
  action.hidden = false;
};

/** Post the launch request, report its outcome, and say whether it started. */
export const runLaunch = async (
  root: ShadowRoot,
  payload: LaunchPayload,
): Promise<boolean> => {
  const elements = launchElements(root);
  showLaunching(root, elements);
  let succeeded = false;
  let failure: unknown;
  try {
    await postLaunch(payload);
    succeeded = true;
  } catch (error) {
    failure = error;
  }
  showLaunchEnd(elements, succeeded, failure);
  return succeeded;
};
