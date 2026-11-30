import type { HistoryEntry, Workspace } from "./fixtures.js";

export const previewLauncher = `
  <dialog class="hp-launch" aria-labelledby="hp-launch-title">
    <form>
      <h2 id="hp-launch-title">New run</h2>
      <p>This preview creates a sample run in the selected workspace.</p>
      <label>Run name<input name="name" maxlength="120" required autofocus></label>
      <label>Task brief<textarea name="brief" maxlength="2000" rows="4" required></textarea></label>
      <div class="hp-launch-actions">
        <button type="button" class="hp-cancel-run">Cancel</button>
        <button type="submit">Create sample run</button>
      </div>
    </form>
  </dialog>`;

const sampleRun = (title: string, brief: string): HistoryEntry => {
  const started = new Date().toISOString();
  return {
    id: globalThis.crypto.randomUUID(),
    title: title.trim(),
    summary: brief.trim(),
    status: "running",
    date: started.slice(0, 10),
    tags: [],
    deliverables: [],
    sessions: [
      {
        phase: "planner",
        status: "running",
        time: started.slice(11, 16),
        output: "Sample run started.",
      },
    ],
  };
};

export const bindPreviewLauncher = (
  shell: HTMLElement,
  activeWorkspace: () => Workspace,
  showRuns: () => void,
): void => {
  const dialog = shell.querySelector<HTMLDialogElement>(".hp-launch");
  const form = dialog?.querySelector("form");
  if (dialog === null || form === undefined || form === null) {
    return;
  }
  shell.querySelector(".hp-new-run")?.addEventListener("click", () => {
    form.reset();
    dialog.showModal();
  });
  dialog.querySelector(".hp-cancel-run")?.addEventListener("click", () => {
    dialog.close();
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const content = new FormData(form);
    const title = content.get("name");
    const brief = content.get("brief");
    if (
      typeof title !== "string" ||
      typeof brief !== "string" ||
      title.trim() === "" ||
      brief.trim() === ""
    ) {
      return;
    }
    activeWorkspace().history.unshift(sampleRun(title, brief));
    dialog.close();
    showRuns();
    shell.querySelector<HTMLElement>(".hp-path-view")?.focus();
  });
};
