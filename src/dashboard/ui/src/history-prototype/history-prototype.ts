// Throwaway preview of workspace navigation and three ways to browse agent runs.
import type { HistoryEntry } from "./fixtures.js";
import { sampleDisplayId, workspaces } from "./fixtures.js";
import styles from "./history-prototype.css?inline";
import { bindPreviewLauncher } from "./launch-preview.js";
import { renderRunGroups } from "./runs-view.js";
import {
  activityView,
  bindAgentLayoutShortcuts,
  deliverableView,
  detailView,
  navigation,
  settingsView,
  shellMarkup,
  phaseView,
  replaceAgentLayoutUrl,
} from "./views.js";

const variants = [
  { id: "deliverables", label: "Deliverables" },
  { id: "phases", label: "Agent phases" },
  { id: "activity", label: "Activity" },
] as const;

type View = (typeof navigation)[number]["id"];

const params = new URLSearchParams(globalThis.location.search);
let variant = variants.findIndex(({ id }) => id === params.get("variant"));
if (variant < 0) {
  variant = 0;
}
let workspaceIndex = 0;
let view: View = "history";
let selected: HistoryEntry | undefined;
let opener: HTMLElement | undefined;
let tag = "";
let listScroll = 0;

const shell = document.createElement("div");
shell.className = "history-prototype";
shell.innerHTML = shellMarkup;
const stylesheet = document.createElement("style");
stylesheet.textContent = styles;
document.querySelector("main")?.replaceChildren(stylesheet, shell);

const required = (
  selector: string,
  parent: ParentNode = shell,
): HTMLElement => {
  const element = parent.querySelector(selector);
  if (!(element instanceof HTMLElement)) {
    throw new TypeError(`Prototype markup is missing ${selector}.`);
  }
  return element;
};
const workspaceMenu = required(".hp-workspace");
const mobileMenu = required(".hp-mobile-nav");
const sidebar = required(".hp-sidebar");
const listPane = required(".hp-history");
const detailPane = required(".hp-detail");
const settingsPane = required(".hp-settings");
const search = shell.querySelector("input");
if (search === null) {
  throw new Error("Prototype search field is missing.");
}
const filters = required(".hp-filters");
const results = required(".hp-results");
const compare = required(".hp-compare");
const switcher = required(".hp-switcher");
const renderWorkspace = (): void => {
  const workspace = workspaces[workspaceIndex];
  required(".hp-project-icon", workspaceMenu).textContent = workspace.initials;
  required(".hp-project-name", workspaceMenu).textContent = workspace.name;
  required(".hp-workspace-options", workspaceMenu).innerHTML = workspaces
    .map(
      (
        { name, initials },
        index,
      ) => `<button type="button" data-workspace="${index}" aria-pressed="${index === workspaceIndex}">
      <span class="hp-project-icon">${initials}</span><span>${name}</span>
    </button>`,
    )
    .join("");
  required(".hp-path-workspace").textContent = workspace.name;
};

const renderList = (): void => {
  const entries = workspaces[workspaceIndex].history.filter(
    (entry) => (entry.archived === true) === (view === "archived"),
  );
  const availableTags = [
    ...new Set(entries.flatMap((entry) => entry.tags)),
  ].toSorted();
  if (tag !== "" && !availableTags.includes(tag)) {
    tag = "";
  }
  filters.innerHTML = ["", ...availableTags]
    .map(
      (name) =>
        `<button type="button" data-tag="${name}" aria-pressed="${name === tag}">${name || "All tags"}</button>`,
    )
    .join("");
  renderRows(entries);
};
const renderRows = (
  entries = workspaces[workspaceIndex].history.filter(
    (entry) => (entry.archived === true) === (view === "archived"),
  ),
): void => {
  const matching = entries.filter(
    (entry) =>
      (tag === "" || entry.tags.includes(tag)) &&
      `${sampleDisplayId(workspaces[workspaceIndex], entry)} ${entry.title}`
        .toLowerCase()
        .includes(search.value.trim().toLowerCase()),
  );
  renderRunGroups(results, matching, workspaces[workspaceIndex]);
};
const renderDetail = (entry: HistoryEntry): void => {
  detailPane.innerHTML = detailView(
    entry,
    view === "archived" ? "Back to archived" : "Back to runs",
    [deliverableView, phaseView, activityView][variant],
  );
};
const updatePanes = (): void => {
  listPane.hidden = view === "settings" || selected !== undefined;
  detailPane.hidden = selected === undefined;
  settingsPane.hidden = view !== "settings";
  switcher.hidden = selected?.deliverables === undefined;
  compare.hidden = view !== "history";
  updateVariantUrl();
  const label = navigation.find(({ id }) => id === view)?.label ?? "Runs";
  required(".hp-path-view").textContent = label;
  required(".hp-search").hidden = listPane.hidden;
  for (const button of shell.querySelectorAll<HTMLButtonElement>(
    "[data-view]",
  )) {
    if (button.dataset.view === view) {
      button.setAttribute("aria-current", "page");
    } else {
      button.removeAttribute("aria-current");
    }
  }
};
const closeMobileNav = (): void => {
  sidebar.classList.remove("hp-nav-open");
  mobileMenu.setAttribute("aria-expanded", "false");
};

const showView = (next: View): void => {
  view = next;
  selected = undefined;
  search.value = "";
  tag = "";
  closeMobileNav();
  results.replaceChildren();
  if (view === "settings") {
    settingsPane.innerHTML = settingsView(workspaces[workspaceIndex]);
  } else {
    renderList();
  }
  updatePanes();
  listPane.scrollTop = 0;
};
const selectEntry = (id: string, trigger?: HTMLElement): void => {
  const entry = workspaces[workspaceIndex].history.find(
    (item) => item.id === id,
  );
  if (entry === undefined) {
    return;
  }
  listScroll = listPane.scrollTop;
  selected = entry;
  opener = trigger;
  renderDetail(entry);
  updatePanes();
  detailPane.scrollTop = 0;
  detailPane.querySelector("h1")?.focus({ preventScroll: true });
};
const backToList = (): void => {
  const row = listPane.querySelector<HTMLButtonElement>(
    `[data-row="${selected?.id}"]`,
  );
  selected = undefined;
  updatePanes();
  listPane.scrollTop = listScroll;
  (opener ?? row)?.focus({ preventScroll: true });
};

const updateVariantUrl = (): void => {
  replaceAgentLayoutUrl(variants[variant].id, selected?.id);
  required("strong", switcher).textContent = variants[variant].label;
};
const changeVariant = (step: number): void => {
  if (selected?.deliverables === undefined) {
    return;
  }
  variant = (variant + step + variants.length) % variants.length;
  updateVariantUrl();
  const focusedInsideDetail = detailPane.contains(document.activeElement);
  renderDetail(selected);
  detailPane.scrollTop = 0;
  if (focusedInsideDetail) {
    detailPane.querySelector("h1")?.focus({ preventScroll: true });
  }
};
const selectTag = (next: string): void => {
  tag = next;
  for (const item of filters.querySelectorAll<HTMLButtonElement>("button")) {
    item.setAttribute("aria-pressed", String(item.dataset.tag === tag));
  }
  renderRows();
};

shell.addEventListener("click", (event) => {
  const button =
    event.target instanceof Element
      ? event.target.closest<HTMLButtonElement>("button")
      : null;
  if (button === null) {
    return;
  }
  const {
    workspace,
    view: targetView,
    tag: targetTag,
    row,
    step,
    back,
  } = button.dataset;
  const destination = navigation.find(({ id }) => id === targetView)?.id;
  if (workspace !== undefined) {
    workspaceIndex = Number(workspace);
    workspaceMenu.removeAttribute("open");
    renderWorkspace();
    showView(view);
    workspaceMenu.querySelector("summary")?.focus({ preventScroll: true });
  } else if (destination !== undefined) {
    showView(destination);
    (view === "settings"
      ? required("h1", settingsPane)
      : required(".hp-path-view")
    ).focus();
  } else if (targetTag !== undefined) {
    selectTag(targetTag);
  } else if (row !== undefined) {
    selectEntry(row, button);
  } else if (back !== undefined) {
    backToList();
  } else if (step !== undefined) {
    changeVariant(Number(step));
  } else if (button === mobileMenu) {
    mobileMenu.setAttribute(
      "aria-expanded",
      String(sidebar.classList.toggle("hp-nav-open")),
    );
  }
});
required(".hp-theme").addEventListener("click", () => {
  const { theme } = document.documentElement.dataset;
  document.documentElement.dataset.theme = theme === "dark" ? "light" : "dark";
});
compare.addEventListener("click", () => {
  const sample = workspaces[workspaceIndex].history.find(
    (entry) => (entry.deliverables?.length ?? 0) > 0 && entry.archived !== true,
  );
  if (sample !== undefined) {
    selectEntry(sample.id, compare);
  }
});
search.addEventListener("input", () => {
  renderRows();
});
bindAgentLayoutShortcuts(switcher, changeVariant);
bindPreviewLauncher(
  shell,
  () => workspaces[workspaceIndex],
  () => {
    showView("history");
  },
);
document.title = "Kiln · Runs prototype";
document.documentElement.dataset.theme = globalThis.matchMedia(
  "(prefers-color-scheme: light)",
).matches
  ? "light"
  : "dark";
const linkedWorkspace = workspaces.findIndex(({ history }) =>
  history.some(({ id }) => id === params.get("entry")),
);
workspaceIndex = Math.max(0, linkedWorkspace);
const linkedEntry = workspaces[workspaceIndex].history.find(
  ({ id }) => id === params.get("entry"),
);
renderWorkspace();
showView(linkedEntry?.archived === true ? "archived" : "history");
if (linkedEntry !== undefined) {
  selectEntry(linkedEntry.id);
}
