const styles = `
  * { box-sizing: border-box; }
  :host { display: inline-flex; }
  a { color: var(--accent); text-decoration: none; font-weight: 600; }
  a:hover { text-decoration: underline; }
`;

export class IssueLink extends HTMLElement {
  static observedAttributes = ["href", "label"] as const;

  private readonly root: ShadowRoot;

  constructor() {
    super();
    this.root = this.attachShadow({ mode: "open" });
    this.root.innerHTML = `<style>${styles}</style><a target="_blank" rel="noopener noreferrer"></a>`;
  }

  connectedCallback(): void {
    this.render();
  }

  attributeChangedCallback(): void {
    this.render();
  }

  private render(): void {
    const anchor = this.root.querySelector("a");
    if (anchor === null) {
      return;
    }
    const href = this.getAttribute("href");
    const label = this.getAttribute("label") ?? href ?? "";
    anchor.textContent = label;
    if (href === null) {
      anchor.removeAttribute("href");
    } else {
      anchor.setAttribute("href", href);
    }
  }
}

export const defineIssueLink = (): void => {
  if (!customElements.get("issue-link")) {
    customElements.define("issue-link", IssueLink);
  }
};
