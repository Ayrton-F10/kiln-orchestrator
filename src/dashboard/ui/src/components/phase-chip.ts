import { PHASE_LABEL } from "../group-runs.js";
import type { ChipStatus } from "../group-runs.js";
import type { PhaseKind } from "../types.js";

const GLYPHS: Record<PhaseKind, string> = {
  planner: "P",
  implementer: "I",
  reviewer: "R",
  fixer: "F",
  "re-reviewer": "R2",
  merger: "M",
};

const styles = `
  * { box-sizing: border-box; }
  :host { display: inline-flex; max-width: 100%; }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    max-width: 100%;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: var(--bg-elev);
    color: var(--fg);
    font: inherit;
    font-size: 11px;
    line-height: 1.2;
    padding: 3px 9px 3px 7px;
    cursor: pointer;
    white-space: nowrap;
  }
  .chip[aria-disabled="true"] { cursor: default; }
  .chip:hover { border-color: var(--fg-muted); }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .dot {
    width: 8px;
    height: 8px;
    border-radius: 999px;
    flex: 0 0 auto;
    background: var(--fg-muted);
  }
  .glyph {
    color: var(--fg-muted);
    font-family: var(--mono);
    font-size: 9px;
    letter-spacing: .02em;
  }
  .name { overflow: hidden; text-overflow: ellipsis; }
  .queued .dot { background: var(--fg-muted); }
  .running .dot { background: var(--accent); }
  .completed .dot { background: var(--success); }
  .failed .dot { background: var(--danger); }
  .aborted .dot { background: var(--warn); }
  /* Blocked shares queued's grey and earns a shape instead of a new colour. */
  .blocked .dot { position: relative; background: var(--fg-muted); }
  .blocked .dot::after {
    content: "";
    position: absolute;
    inset: -1px;
    border-top: 2px solid var(--bg-elev);
    transform: rotate(-45deg);
  }
  /* Partial coverage is a shape on a completed chip. */
  .partial { border-style: dashed; }
  .compact { padding: 5px; gap: 0; }
  .compact .name { display: none; }
  /* Selection is a rail in the foreground colour, never a status colour. */
  .active {
    border-color: var(--fg);
    box-shadow: inset 3px 0 0 var(--fg);
  }
  .active .name { font-weight: 600; }
`;

export class PhaseChip extends HTMLElement {
  static observedAttributes = [
    "phase",
    "status",
    "label",
    "run-id",
    "compact",
    "partial",
    "active",
  ] as const;

  private readonly root: ShadowRoot;

  constructor() {
    super();
    this.root = this.attachShadow({ mode: "open" });
    this.root.innerHTML = `<style>${styles}</style>
      <button class="chip" type="button" part="chip">
        <span class="dot" aria-hidden="true"></span>
        <span class="glyph" aria-hidden="true"></span>
        <span class="name"></span>
      </button>`;
    this.root.querySelector(".chip")?.addEventListener("click", () => {
      this.select();
    });
  }

  connectedCallback(): void {
    this.render();
  }

  attributeChangedCallback(): void {
    this.render();
  }

  private render(): void {
    const chip = this.root.querySelector<HTMLButtonElement>(".chip");
    if (chip === null) return;
    const phase = (this.getAttribute("phase") ?? "implementer") as PhaseKind;
    const status = (this.getAttribute("status") ?? "queued") as ChipStatus;
    const label = this.getAttribute("label") ?? PHASE_LABEL[phase] ?? phase;
    // A failed chip always keeps its name: shape alone cannot carry a failure.
    const compact = this.hasAttribute("compact") && status !== "failed";
    const partial = this.hasAttribute("partial");
    const active = this.hasAttribute("active");
    const runId = this.getAttribute("run-id");

    chip.className = [
      "chip",
      status,
      ...(compact ? ["compact"] : []),
      ...(partial ? ["partial"] : []),
      ...(active ? ["active"] : []),
    ].join(" ");
    const description = `${label}, ${status}${partial ? ", partial coverage" : ""}`;
    chip.setAttribute("aria-label", description);
    chip.title = description;
    chip.toggleAttribute("aria-current", active);
    if (active) chip.setAttribute("aria-current", "true");
    if (runId === null || runId === "") {
      chip.setAttribute("aria-disabled", "true");
    } else {
      chip.removeAttribute("aria-disabled");
    }
    this.root.querySelector(".glyph")!.textContent = GLYPHS[phase] ?? "";
    this.root.querySelector(".name")!.textContent = label;
  }

  /** Select the run this chip represents, when it has one. */
  select(): void {
    const runId = this.getAttribute("run-id");
    if (runId === null || runId === "") return;
    this.dispatchEvent(
      new CustomEvent("select-run", {
        bubbles: true,
        composed: true,
        detail: { runId },
      }),
    );
  }
}

export const definePhaseChip = (): void => {
  if (!customElements.get("phase-chip")) {
    customElements.define("phase-chip", PhaseChip);
  }
};
