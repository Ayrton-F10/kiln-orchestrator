import { icon } from "../dashboard-icons.js";
import { formatRunDay } from "../format-run-time.js";
import type { OrchestrationGroupModel } from "../group-runs.js";
import {
  buildIdentity,
  buildTaskList,
  button,
  chipElement,
  element,
  groupSignature,
  span,
  statusDot,
  styles,
  taskBodyId,
} from "./orchestration-card-view.js";
import type { CardView } from "./orchestration-card-view.js";
import { orchestrationTitle } from "../orchestration-presentation.js";
import { defineIssueLink } from "./issue-link.js";
import { definePhaseChip } from "./phase-chip.js";

export class OrchestrationCard extends HTMLElement {
  private readonly root: ShadowRoot;
  private _group: OrchestrationGroupModel | null = null;
  private _selectedRunId: string | null = null;
  private overviewSelected = false;
  private collapsedByUser: boolean | undefined;
  private openTaskKey: string | null = null;
  private lastSignature = "";

  constructor() {
    super();
    definePhaseChip();
    defineIssueLink();
    this.root = this.attachShadow({ mode: "open" });
    this.root.innerHTML = `<style>${styles}</style><div class="host"></div>`;
  }

  get group(): OrchestrationGroupModel | null {
    return this._group;
  }

  set group(value: OrchestrationGroupModel | null) {
    this._group = value;
    this.render();
  }

  get selectedRunId(): string | null {
    return this._selectedRunId;
  }

  set selectedRunId(value: string | null) {
    if (this._selectedRunId === value) {
      return;
    }
    this._selectedRunId = value;
    this.render();
    this.updateSelection();
    for (const chip of this.root.querySelectorAll("phase-chip")) {
      chip.toggleAttribute(
        "active",
        value !== null && chip.getAttribute("run-id") === value,
      );
    }
  }

  get overviewActive(): boolean {
    return this.overviewSelected;
  }

  set overviewActive(value: boolean) {
    if (this.overviewSelected === value) {
      return;
    }
    this.overviewSelected = value;
    this.render();
    this.updateSelection();
  }

  private get collapsed(): boolean {
    return (
      this.collapsedByUser ??
      (!this.overviewSelected &&
        this._group?.status !== "running" &&
        (this._selectedRunId === null ||
          this._group?.runIds.includes(this._selectedRunId) !== true))
    );
  }

  private updateSelection(): void {
    this.root
      .querySelector(".orch")
      ?.classList.toggle(
        "active",
        this.overviewSelected ||
          (this._selectedRunId !== null &&
            this._group?.runIds.includes(this._selectedRunId) === true),
      );
    const overview = this.root.querySelector(".overview");
    if (this.overviewSelected) {
      overview?.setAttribute("aria-current", "true");
    } else {
      overview?.removeAttribute("aria-current");
    }
  }

  private render(): void {
    const host = this.root.querySelector<HTMLElement>(".host");
    const group = this._group;
    if (host === null) {
      return;
    }
    const { collapsed } = this;
    const signature = groupSignature(group, collapsed, this.openTaskKey);
    if (signature === this.lastSignature) {
      return;
    }
    this.lastSignature = signature;
    if (group === null) {
      host.replaceChildren();
      return;
    }
    const compact = this.hasAttribute("compact");
    host.replaceChildren(
      compact ? this.compactArticle(group) : this.fullArticle(group, collapsed),
    );
    if (!compact) {
      this.updateSelection();
    }
  }

  private compactArticle(group: OrchestrationGroupModel): HTMLElement {
    const overview = button("overview");
    overview.type = "button";
    const title = orchestrationTitle(group.name, group.tasks);
    overview.title = title;
    overview.setAttribute(
      "aria-label",
      `${group.displayId === undefined ? "" : `${group.displayId} `}${title}, ${group.status}`,
    );
    overview.addEventListener("click", () => {
      this.selectOrchestration(group.orchestrationId);
    });
    const marker = document.createElement("span");
    marker.innerHTML = icon(group.status);
    overview.append(
      marker,
      buildIdentity(group, title),
      span("row-date", formatRunDay(group.startedAt)),
    );
    const article = element("article", "orch");
    article.append(overview);
    return article;
  }

  private fullArticle(
    group: OrchestrationGroupModel,
    collapsed: boolean,
  ): HTMLElement {
    const article = element("article", "orch");
    const parent = element("div", "parent");
    const title = orchestrationTitle(group.name, group.tasks);
    const overview = this.overviewButton(group, title);
    const disclosure = this.disclosureButton(title, collapsed);
    parent.append(overview, disclosure);
    article.append(parent);
    const body = element("div", "body");
    if (collapsed) {
      body.classList.add("hidden");
    }
    this.appendBody(body, group);
    article.append(body);
    return article;
  }

  private overviewButton(
    group: OrchestrationGroupModel,
    title: string,
  ): HTMLButtonElement {
    const overview = button("overview");
    overview.type = "button";
    overview.title = title;
    overview.addEventListener("click", () => {
      this.selectOrchestration(group.orchestrationId);
    });
    overview.append(statusDot(group.status), buildIdentity(group, title));
    return overview;
  }

  private disclosureButton(
    title: string,
    collapsed: boolean,
  ): HTMLButtonElement {
    const disclosure = button("disclosure");
    disclosure.type = "button";
    disclosure.textContent = collapsed ? "›" : "⌄";
    disclosure.setAttribute("aria-expanded", String(!collapsed));
    disclosure.setAttribute(
      "aria-label",
      `${collapsed ? "Expand" : "Collapse"} ${title} phases`,
    );
    disclosure.addEventListener("click", () => {
      this.collapsedByUser = !this.collapsed;
      this.render();
      this.root.querySelector<HTMLButtonElement>(".disclosure")?.focus();
    });
    return disclosure;
  }

  private appendBody(body: HTMLElement, group: OrchestrationGroupModel): void {
    this.appendIssue(body, group);
    if (group.globalChips.length > 0) {
      const globalRow = element("div", "global-chips");
      for (const chip of group.globalChips) {
        globalRow.append(chipElement(chip, this._selectedRunId));
      }
      body.append(globalRow);
    }
    body.append(buildTaskList(group, this.cardView()));
  }

  private appendIssue(body: HTMLElement, group: OrchestrationGroupModel): void {
    const { issue, issueRef } = group;
    if (issue === undefined && issueRef === undefined) {
      return;
    }
    const issueRow = element("div", "issue-row");
    const link = document.createElement("issue-link");
    if (issue !== undefined) {
      link.setAttribute("href", issue.url);
      link.setAttribute("label", `#${String(issue.number)} ${issue.title}`);
    } else if (issueRef !== undefined) {
      link.setAttribute("label", issueRef);
    }
    issueRow.append(link);
    body.append(issueRow);
  }

  private cardView(): CardView {
    return {
      selectedRunId: this._selectedRunId,
      openTaskKey: this.openTaskKey,
      onToggleTask: (key) => {
        this.toggleTask(key);
      },
    };
  }

  private toggleTask(key: string): void {
    this.openTaskKey = this.openTaskKey === key ? null : key;
    this.render();
    const bodyId = taskBodyId(this._group, key);
    this.root.querySelector<HTMLButtonElement>(`#toggle-${bodyId}`)?.focus();
  }

  private selectOrchestration(orchestrationId: string): void {
    this.dispatchEvent(
      new CustomEvent("select-orchestration", {
        bubbles: true,
        composed: true,
        detail: { orchestrationId },
      }),
    );
  }
}

export const defineOrchestrationCard = (): void => {
  if (!customElements.get("orchestration-card")) {
    customElements.define("orchestration-card", OrchestrationCard);
  }
};
