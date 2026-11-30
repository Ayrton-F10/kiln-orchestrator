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
