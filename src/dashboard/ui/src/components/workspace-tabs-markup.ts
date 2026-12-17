export interface Workspace {
  cwd: string;
  label: string;
}

export interface RemovalDialogState {
  readonly workspace: Workspace;
  readonly error: string;
  readonly busy: boolean;
}

const styles = `
  * { box-sizing: border-box; }
  :host { display: block; }
  details { position: relative; min-width: 0; }
  summary, .tab, .add, .remove { border: 0; border-radius: 8px; cursor: pointer; color: var(--fg); background: transparent; font: inherit; }
  summary { display: flex; align-items: center; gap: 8px; list-style: none; padding: 6px; }
  summary::-webkit-details-marker { display: none; }
  summary:hover, .tab:hover, .add:hover, .remove:hover { background: var(--hover); }
  summary .label { flex: 1; font-weight: 650; }
  .label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .project-icon { flex: 0 0 30px; height: 30px; display: grid; place-items: center; border-radius: 8px; background: var(--selected); color: var(--accent); font: 650 11px var(--mono); }
  .menu { position: absolute; z-index: 4; inset: calc(100% + 4px) auto auto 0; width: max(100%, 190px); max-width: calc(100vw - 32px); padding: 5px; border-radius: var(--radius); background: var(--bg-elev); box-shadow: 0 8px 24px #0003; }
  .option { display: flex; }
  .tab, .add { display: flex; flex: 1; min-width: 0; width: 100%; gap: 6px; padding: 7px 8px; text-align: start; }
  .tab.active { background: var(--selected); }
  .remove { padding-inline: 7px; color: var(--fg-muted); }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .dialog-backdrop { position: fixed; inset: 0; background: rgba(0,0,0,.5); display: flex; align-items: center; justify-content: center; z-index: 1000; }
  .dialog { background: var(--bg-elev); border-radius: var(--radius); padding: 20px; width: min(420px, calc(100% - 32px)); display: grid; gap: 12px; }
  .dialog h3 { margin: 0; font-size: 14px; }
  .dialog p { margin: 0; color: var(--fg-muted); font-size: 13px; }
  .dialog input { background: var(--bg); color: var(--fg); border: 0; border-radius: var(--radius); padding: 8px 10px; font: inherit; font-size: 13px; width: 100%; }
  .dialog .actions { display: flex; gap: 8px; justify-content: flex-end; }
  .dialog .btn { background: var(--accent); color: var(--accent-fg); border: none; border-radius: var(--radius); padding: 6px 12px; cursor: pointer; font: inherit; font-size: 13px; }
  .dialog .btn.secondary { background: var(--bg); color: var(--fg); border: 0; }
  .dialog .btn.danger { background: var(--danger); }
  .dialog .btn:disabled { cursor: default; opacity: .6; }
  .dialog-error { margin: 0; color: var(--danger); font-size: 12px; }
  .hidden { display: none; }
`;

const escapeHtml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const tabMarkup = (
  workspace: Workspace,
  index: number,
  activeCwd: string,
): string => `
      <div class="option">
        <button class="tab ${workspace.cwd === activeCwd ? "active" : ""}" type="button" data-cwd="${escapeHtml(workspace.cwd)}" aria-pressed="${workspace.cwd === activeCwd}">
          <span class="label">${escapeHtml(workspace.label)}</span></button>
        ${
          index === 0
            ? ""
            : `<button type="button" class="remove" data-close="${escapeHtml(workspace.cwd)}" aria-label="Remove ${escapeHtml(workspace.label)}">×</button>`
        }
      </div>`;

const removalDialogMarkup = (state: RemovalDialogState | undefined): string => {
  if (state === undefined) {
    return "";
  }
  const { workspace, error, busy } = state;
  const label = escapeHtml(workspace.label);
  return `<div class="dialog-backdrop" id="remove-backdrop">
        <div class="dialog" role="alertdialog" aria-labelledby="remove-title">
          <h3 id="remove-title">Remove ${label}?</h3>
          <p>This removes the workspace from the dashboard. Saved history stays on disk.</p>
          <p class="dialog-error ${error === "" ? "hidden" : ""}" id="remove-error" role="alert">${escapeHtml(error)}</p>
          <div class="actions">
            <button class="btn secondary" id="remove-cancel-btn" type="button"${busy ? " disabled" : ""}>Cancel</button>
            <button class="btn danger" id="remove-confirm-btn" type="button"${busy ? " disabled" : ""}>${busy ? "Removing…" : "Remove"}</button>
          </div>
        </div>
      </div>`;
};

export interface WorkspaceTabsView {
  readonly workspaces: readonly Workspace[];
  readonly activeCwd: string;
  readonly dialogOpen: boolean;
  readonly removal: RemovalDialogState | undefined;
}

export const workspaceTabsMarkup = (view: WorkspaceTabsView): string => {
  const { workspaces, activeCwd, dialogOpen, removal } = view;
  const active = workspaces.find(({ cwd }) => cwd === activeCwd);
  const label = active?.label ?? "Workspace";
  const initials = label
    .split(/[\s_-]+/u)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
  const tabs = workspaces
    .map((workspace, index) => tabMarkup(workspace, index, activeCwd))
    .join("");
  return `<style>${styles}</style>
      <details class="workspace">
        <summary aria-label="Switch workspace, ${escapeHtml(label)}">
          <span class="project-icon" aria-hidden="true">${escapeHtml(initials)}</span>
          <span class="label">${escapeHtml(label)}</span><span aria-hidden="true">⌄</span>
        </summary>
        <div class="menu">
          ${tabs}
          <button class="add" id="add-btn" type="button">+ Add workspace</button>
        </div>
      </details>
      <div class="dialog-backdrop ${dialogOpen ? "" : "hidden"}" id="backdrop">
        <div class="dialog">
          <h3>Add workspace folder</h3><input type="text" id="path-input" placeholder="/absolute/path/to/repo" /><p class="dialog-error hidden" id="add-error" role="alert"></p>
          <div class="actions">
            <button class="btn secondary" id="browse-btn">Browse…</button><button class="btn secondary" id="cancel-btn">Cancel</button><button class="btn" id="confirm-btn">Add</button>
          </div>
        </div>
      </div>
      ${removalDialogMarkup(removal)}`;
};
