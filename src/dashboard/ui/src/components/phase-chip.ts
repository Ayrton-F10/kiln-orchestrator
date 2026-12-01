import { mustQuery } from "../dom.js";
import { PHASE_LABEL } from "../group-runs.js";
import type { ChipStatus } from "../group-runs.js";
import type { PhaseKind } from "../types.js";

const PHASE_KINDS: ReadonlySet<string> = new Set(Object.keys(PHASE_LABEL));
const isPhaseKind = (value: string): value is PhaseKind =>
  PHASE_KINDS.has(value);

const CHIP_STATUSES: ReadonlySet<string> = new Set([
  "queued",
  "running",
  "completed",
  "failed",
  "aborted",
  "blocked",
]);
const isChipStatus = (value: string): value is ChipStatus =>
  CHIP_STATUSES.has(value);

const phaseOf = (raw: string | null): PhaseKind =>
  raw !== null && isPhaseKind(raw) ? raw : "implementer";

const statusOf = (raw: string | null): ChipStatus =>
  raw !== null && isChipStatus(raw) ? raw : "queued";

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
    border: 0;
    border-radius: 999px;
    background: var(--bg-strong);
    color: var(--fg);
    font: inherit;
    font-size: 11px;
    line-height: 1.2;
    padding: 3px 9px 3px 7px;
    cursor: pointer;
    white-space: nowrap;
  }
  .chip[aria-disabled="true"] { cursor: default; }
  .chip:not(.active):not([aria-disabled="true"]):hover {
    background: color-mix(in srgb, var(--fg) 8%, var(--bg-strong));
  }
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
    background: linear-gradient(var(--bg) 2px, transparent 2px);
    transform: rotate(-45deg);
  }
  .partial .dot { background: linear-gradient(90deg, var(--success) 50%, var(--fg-muted) 50%); }
  .compact { padding: 5px; gap: 0; }
  .compact .name { display: none; }
  .chip.active { background: var(--selected); }
  .active .name { font-weight: 600; }
`;

interface ChipFlags {
  readonly compact: boolean;
  readonly partial: boolean;
  readonly active: boolean;
}

const chipClass = (status: ChipStatus, flags: ChipFlags): string =>
  [
    "chip",
    status,
    ...(flags.compact ? ["compact"] : []),
    ...(flags.partial ? ["partial"] : []),
    ...(flags.active ? ["active"] : []),
  ].join(" ");

const applyActive = (chip: HTMLButtonElement, active: boolean): void => {
  chip.toggleAttribute("aria-current", active);
  if (active) {
    chip.setAttribute("aria-current", "true");
  }
};

const applyDisabled = (chip: HTMLButtonElement, runId: string | null): void => {
  if (runId === null || runId === "") {
    chip.setAttribute("aria-disabled", "true");
  } else {
    chip.removeAttribute("aria-disabled");
  }
};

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
    const chip = mustQuery(this.root, ".chip", HTMLButtonElement);
    const phase = phaseOf(this.getAttribute("phase"));
    const status = statusOf(this.getAttribute("status"));
    const label = this.getAttribute("label") ?? PHASE_LABEL[phase] ?? phase;
    // A failed chip always keeps its name: shape alone cannot carry a failure.
    const compact = this.hasAttribute("compact") && status !== "failed";
    const partial = this.hasAttribute("partial");
    const active = this.hasAttribute("active");
    const runId = this.getAttribute("run-id");

    chip.className = chipClass(status, { compact, partial, active });
    const description = `${label}, ${status}${partial ? ", partial coverage" : ""}`;
    chip.setAttribute("aria-label", description);
    chip.title = description;
    applyActive(chip, active);
    applyDisabled(chip, runId);
    mustQuery(this.root, ".glyph", HTMLSpanElement).textContent =
      GLYPHS[phase] ?? "";
    mustQuery(this.root, ".name", HTMLSpanElement).textContent = label;
  }

  /** Select the run this chip represents, when it has one. */
  select(): void {
    const runId = this.getAttribute("run-id");
    if (runId === null || runId === "") {
      return;
    }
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
