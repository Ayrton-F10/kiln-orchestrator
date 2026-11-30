import { dashboardApi } from "../dashboard-url.js";
import type { DashboardRun } from "../types.js";
import { parseUnifiedDiff } from "../unified-diff.js";
import type { DiffFile, DiffLine } from "../unified-diff.js";

const styles = `
  :host { display: block; min-width: 0; padding: 14px 20px; }
  * { box-sizing: border-box; }
  h3 { margin: 0 0 10px; font-size: 14px; }
  .status { margin: 0; color: var(--fg-muted); font-size: 12px; }
  .files { display: grid; gap: 8px; min-width: 0; }
  .file { min-width: 0; border: 1px solid var(--bg-strong); border-radius: 8px; overflow: hidden; background: var(--bg); }
  summary { list-style: none; cursor: pointer; }
  summary::-webkit-details-marker { display: none; }
  summary:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
  .file-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 9px; padding: 8px 10px; min-width: 0; font: 12px/1.5 var(--mono); }
  .file-head::before { content: "▸"; color: var(--fg-muted); }
  .file[open] .file-head::before { content: "▾"; }
  .path { overflow-wrap: anywhere; }
  .label, .toggle { color: var(--fg-muted); font-size: 11px; }
  .counts { display: flex; gap: 6px; margin-inline-start: auto; }
  .add-count { color: var(--success); }
  .remove-count { color: var(--danger); }
  .toggle { display: block; padding: 4px 10px 6px; }
  .file[open] .preview, .file[open] .toggle { display: none; }
  .patch { display: block; overflow: auto; max-height: 32rem; font: 12px/1.55 var(--mono); }
  .patch[role="region"]:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
  .preview { overflow: hidden; }
  .row { display: grid; grid-template-columns: 4.5ch 4.5ch minmax(max-content, 1fr); min-width: max-content; }
  .old-number, .new-number { padding-inline-end: 1ch; text-align: right; color: var(--fg-muted); user-select: none; }
  .source { padding-inline: 8px; white-space: pre; tab-size: 4; }
  .added { background: color-mix(in srgb, var(--success) 17%, var(--bg)); }
  .removed { background: color-mix(in srgb, var(--danger) 18%, var(--bg)); }
  .hunk, .note { color: var(--fg-muted); }
  .hunk .source, .note .source { grid-column: 1 / -1; }
`;

const text = (
  tag: "span" | "p",
  className: string,
  value: string,
): HTMLElement => {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = value;
  return element;
};

const diffRow = (line: DiffLine): HTMLElement => {
  const row = document.createElement("span");
  row.className = `row ${line.kind}`;
  if (line.kind !== "hunk" && line.kind !== "note") {
    row.append(
      text("span", "old-number", line.oldNumber?.toString() ?? ""),
      text("span", "new-number", line.newNumber?.toString() ?? ""),
    );
  }
  row.append(text("span", "source", line.text));
  return row;
};

const fileLabel = (file: DiffFile): string => {
  const kind = file.kind === "modified" ? "" : file.kind;
  return [kind, file.binary ? "binary" : ""].filter(Boolean).join(" · ");
};

const renderSummary = (file: DiffFile, path: string): HTMLElement => {
  const summary = document.createElement("summary");
  const header = text("span", "file-head", "");
  header.append(
    text(
      "span",
      "path",
      file.oldPath === file.newPath
        ? path
        : `${file.oldPath} → ${file.newPath}`,
    ),
  );
  const label = fileLabel(file);
  if (label !== "") {
    header.append(text("span", "label", label));
  }
  const counts = text("span", "counts", "");
  counts.append(
    text("span", "add-count", `+${file.additions}`),
    text("span", "remove-count", `−${file.deletions}`),
  );
  header.append(counts);
  summary.append(header);

  const firstEdit = file.lines.findIndex(
    (line) => line.kind === "added" || line.kind === "removed",
  );
  if (firstEdit !== -1) {
    const preview = text("span", "patch preview", "");
    preview.setAttribute("aria-hidden", "true");
    preview.append(
      ...file.lines
        .slice(firstEdit, firstEdit + 3)
        .map((line) => diffRow(line)),
    );
    summary.append(preview);
  }
  summary.append(text("span", "toggle", "Show details"));
  return summary;
};

const renderFullPatch = (file: DiffFile, path: string): HTMLElement => {
  const patch = document.createElement("div");
  patch.className = "patch";
  patch.tabIndex = 0;
  patch.setAttribute("role", "region");
  patch.setAttribute("aria-label", `Diff for ${path}`);
  if (file.lines.length === 0) {
    patch.append(
      text(
        "span",
        "source",
        file.binary ? "Binary file changed." : "File metadata changed.",
      ),
    );
  } else {
    const rows = document.createDocumentFragment();
    for (const line of file.lines) {
      rows.append(diffRow(line));
    }
    patch.append(rows);
  }
  return patch;
};

const renderFile = (
  file: DiffFile,
  path: string,
  open: boolean,
): HTMLDetailsElement => {
  const details = document.createElement("details");
  details.className = "file";
  details.dataset.path = path;
  details.append(renderSummary(file, path));
  const fillDetails = (): void => {
    if (details.open && details.childElementCount === 1) {
      details.append(renderFullPatch(file, path));
    }
  };
  details.open = open;
  details.addEventListener("toggle", fillDetails);
  fillDetails();
  return details;
};

export class RunChanges extends HTMLElement {
  private readonly content: HTMLElement;
  private attempt = "";
  private version = "";
  private request: AbortController | undefined;

  constructor() {
    super();
    const root = this.attachShadow({ mode: "open" });
    root.innerHTML = `<style>${styles}</style>`;
    const section = document.createElement("section");
    section.setAttribute("aria-labelledby", "heading");
    section.innerHTML = '<h3 id="heading">Changes</h3>';
    this.content = document.createElement("div");
    this.content.className = "files";
    section.append(this.content);
    root.append(section);
  }

  disconnectedCallback(): void {
    this.request?.abort();
    this.version = "";
  }

  select(run: DashboardRun, cwd: string): void {
    const attempt = JSON.stringify([cwd, run.runId, run.startedAt]);
    const version = run.recordedDiff?.version ?? run.status;
    if (this.attempt === attempt && this.version === version) {
      return;
    }
    const selectionChanged = this.attempt !== attempt;
    this.attempt = attempt;
    this.version = version;
    this.request?.abort();
    const status = run.recordedDiff?.status;
    if (status === "empty") {
      this.message("No recorded changes.");
    } else if (status === "too-large") {
      this.message("Diff exceeds the 1 MiB display limit.");
    } else if (status === "ready") {
      if (selectionChanged || this.content.querySelector(".file") === null) {
        this.message("Loading changes…");
      }
      void this.load(run.runId, cwd, version);
    } else {
      this.message(
        run.status === "running" || run.status === "queued"
          ? "Changes will appear after the first iteration."
          : "No saved diff for this run.",
      );
    }
  }

  private message(message: string): void {
    this.content.replaceChildren(text("p", "status", message));
  }

  private async load(
    runId: string,
    cwd: string,
    version: string,
  ): Promise<void> {
    const controller = new AbortController();
    this.request = controller;
    const params = new URLSearchParams({ scope: "run" });
    if (cwd !== "") {
      params.set("cwd", cwd);
    }
    try {
      const response = await fetch(
        dashboardApi(`/api/runs/${encodeURIComponent(runId)}/diff?${params}`),
        { signal: controller.signal },
      );
      if (!response.ok) {
        throw new Error("Failed to load changes");
      }
      const diff: unknown = await response.json();
      if (controller.signal.aborted) {
        return;
      }
      if (typeof diff !== "object" || diff === null || !("version" in diff)) {
        this.message("No saved diff for this run.");
      } else if (
        diff.version === version &&
        "patch" in diff &&
        typeof diff.patch === "string"
      ) {
        this.renderPatch(diff.patch);
      }
    } catch {
      if (!controller.signal.aborted) {
        this.message("Could not load changes.");
      }
    }
  }

  private renderPatch(patch: string): void {
    const openPaths = new Set(
      Array.from(
        this.content.querySelectorAll<HTMLDetailsElement>("details[open]"),
        (file) => file.dataset.path,
      ),
    );
    const files = parseUnifiedDiff(patch);
    if (files.length === 0) {
      this.message("No files to display.");
      return;
    }
    this.content.replaceChildren(
      ...files.map((file) => {
        const path = file.kind === "deleted" ? file.oldPath : file.newPath;
        return renderFile(file, path, openPaths.has(path));
      }),
    );
  }
}

export const defineRunChanges = (): void => {
  if (!customElements.get("run-changes")) {
    customElements.define("run-changes", RunChanges);
  }
};
