import type { AppState } from "../types.js";

const styles = `
  * { box-sizing: border-box; }
  :host { display: inline-flex; }
  button {
    background: var(--bg);
    color: var(--fg-muted);
    border: 0;
    border-radius: var(--radius);
    padding: 6px 9px;
    cursor: pointer;
    font: inherit;
    font-size: 12px;
  }
  button:hover { color: var(--fg); background: var(--hover); }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
`;

export class ThemeToggle extends HTMLElement {
  private readonly root: ShadowRoot;

  constructor() {
    super();
    this.root = this.attachShadow({ mode: "open" });
    this.root.innerHTML = `<style>${styles}</style><button type="button" aria-label="Toggle theme">◐ Theme</button>`;
    this.root.querySelector("button")?.addEventListener("click", () => {
      this.dispatchEvent(
        new CustomEvent("theme-toggle", { bubbles: true, composed: true }),
      );
    });
  }
}

export const defineThemeToggle = (): void => {
  if (!customElements.get("theme-toggle")) {
    customElements.define("theme-toggle", ThemeToggle);
  }
};

/** The theme stored in the browser, or the system preference. */
export const readTheme = (): AppState["theme"] => {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem("sandcastle-theme");
  } catch {
    // Persistence is best-effort.
  }
  const preferred =
    stored ??
    (globalThis.matchMedia?.("(prefers-color-scheme: light)").matches === true
      ? "light"
      : "dark");
  return preferred === "light" ? "light" : "dark";
};

/** Apply a theme to the document and the host element. */
export const applyTheme = (
  host: HTMLElement,
  theme: AppState["theme"],
): void => {
  document.documentElement.dataset.theme = theme;
  host.setAttribute("theme", theme);
};

/** Persist a theme, best-effort. */
export const storeTheme = (theme: AppState["theme"]): void => {
  try {
    localStorage.setItem("sandcastle-theme", theme);
  } catch {
    // Persistence is best-effort.
  }
};
