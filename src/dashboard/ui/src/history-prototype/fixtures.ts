import type { PhaseKind, RunStatus } from "../types.js";
import { exportRecovery } from "./export-fixture.js";

export interface Session {
  readonly phase: PhaseKind;
  readonly status: RunStatus;
  readonly time: string;
  readonly output?: string;
}

export interface Deliverable {
  readonly title: string;
  readonly summary: string;
  readonly sessions: readonly Session[];
}

export interface HistoryEntry {
  readonly id: string;
  readonly title: string;
  readonly status: RunStatus;
  readonly date: string;
  readonly tags: readonly string[];
  readonly summary: string;
  readonly archived?: boolean;
  readonly deliverables?: readonly Deliverable[];
  readonly sessions: readonly Session[];
}

export interface Workspace {
  readonly name: string;
  readonly initials: string;
  readonly projectCode?: string;
  readonly path: string;
  readonly defaults: readonly string[];
  readonly history: HistoryEntry[];
}

export const workspaces: readonly Workspace[] = [
  {
    name: "Atlas Reports",
    initials: "AR",
    projectCode: "AR",
    path: "~/work/atlas-reports",
    defaults: ["OpenCode", "big-pickle", "Docker", "PR-Agent"],
    history: [
      exportRecovery,
      {
        id: "atlas-filters",
        title: "Save and share report filters",
        status: "running",
        date: "2026-11-23",
        tags: ["Release 4", "Reporting"],
        summary: "Keep saved report views shareable across a team.",
        deliverables: [],
        sessions: [
          {
            phase: "planner",
            status: "completed",
            time: "14:05",
            output: "Defined shareable filter URLs and access checks.",
          },
          {
            phase: "implementer",
            status: "running",
            time: "14:20",
            output: "Adding a URL builder for saved filters.",
          },
        ],
      },
      {
        id: "atlas-empty",
        title: "Improve the first report experience",
        status: "completed",
        date: "2026-11-22",
        tags: ["Reporting"],
        summary: "Show an example report when a workspace has no data.",
        deliverables: [],
        sessions: [
          {
            phase: "merger",
            status: "completed",
            time: "10:55",
            output: "Integrated the starter report and empty-state copy.",
          },
        ],
      },
      {
        id: "atlas-bench",
        title: "Benchmark exports on large datasets",
        status: "completed",
        date: "2026-11-21",
        tags: [],
        summary:
          "Measure peak memory and throughput on representative exports.",
        sessions: [
          {
            phase: "implementer",
            status: "completed",
            time: "16:42",
            output:
              "Measured 14 MB peak memory per 10,000 rows in the sample dataset.",
          },
        ],
      },
      {
        id: "atlas-retention",
        title: "Set a retention window for expired exports",
        status: "queued",
        date: "2026-11-20",
        tags: ["Release 4", "Reliability"],
        summary:
          "Remove export files after the retention window while preserving audit entries.",
        deliverables: [],
        sessions: [{ phase: "planner", status: "queued", time: "10:00" }],
      },
      {
        id: "atlas-timezones",
        title: "Align scheduled reports with local time",
        status: "completed",
        date: "2026-11-18",
        tags: ["Reporting", "Reliability"],
        summary:
          "Preserve a schedule's local send time through daylight saving changes.",
        deliverables: [],
        sessions: [
          {
            phase: "reviewer",
            status: "completed",
            time: "12:15",
            output: "Verified both daylight saving transitions.",
          },
        ],
      },
      {
        id: "atlas-audit",
        title: "Add an export audit column",
        status: "completed",
        date: "2026-11-17",
        tags: ["Reporting"],
        summary: "Include the export initiator in the audit list.",
        deliverables: [],
        sessions: [
          {
            phase: "implementer",
            status: "completed",
            time: "13:32",
            output: "Added the export initiator to the audit list.",
          },
        ],
      },
      {
        id: "atlas-csv",
        title: "Retire the legacy CSV exporter",
        status: "completed",
        date: "2026-11-14",
        tags: ["Reliability"],
        summary: "Move scheduled exports onto the current writer.",
        archived: true,
        deliverables: [],
        sessions: [
          {
            phase: "merger",
            status: "completed",
            time: "11:18",
            output:
              "Removed the legacy export writer after migrating existing schedules.",
          },
        ],
      },
    ],
  },
  {
    name: "Juniper Studio",
    initials: "JS",
    path: "~/work/juniper-studio",
    defaults: ["Claude Code", "Haiku", "Docker", "Built-in reviewer"],
    history: [
      {
        id: "juniper-draft",
        title: "Restore drafts after reopening a page",
        status: "running",
        date: "2026-11-24",
        tags: ["Reliability", "Editor"],
        summary: "Keep local draft edits available after a browser reload.",
        deliverables: [
          {
            title: "Save draft edits locally",
            summary: "Write drafts as editors type.",
            sessions: [
              {
                phase: "implementer",
                status: "completed",
                time: "13:22",
                output: "Added local draft storage.",
              },
              {
                phase: "reviewer",
                status: "completed",
                time: "13:28",
                output: "Verified drafts survive a reload.",
              },
            ],
          },
          {
            title: "Restore the most recent draft",
            summary: "Offer to load the saved draft when the editor opens.",
            sessions: [
              {
                phase: "implementer",
                status: "running",
                time: "13:32",
                output: "Adding a recovery prompt.",
              },
            ],
          },
        ],
        sessions: [
          {
            phase: "planner",
            status: "completed",
            time: "13:10",
            output: "Plan approved for local draft recovery.",
          },
        ],
      },
      {
        id: "juniper-preview",
        title: "Add device sizes to the page preview",
        status: "completed",
        date: "2026-11-22",
        tags: ["Editor"],
        summary: "Offer desktop, tablet, and phone presets in the preview.",
        deliverables: [],
        sessions: [
          {
            phase: "reviewer",
            status: "completed",
            time: "15:20",
            output: "Verified all three preview sizes.",
          },
        ],
      },
      {
        id: "juniper-formats",
        title: "Audit image format support",
        status: "completed",
        date: "2026-11-20",
        tags: [],
        summary: "Check which asset formats the editor can display and export.",
        sessions: [
          {
            phase: "implementer",
            status: "completed",
            time: "09:20",
            output: "Documented supported formats and fallback behavior.",
          },
        ],
      },
      {
        id: "juniper-gallery",
        title: "Replace the old asset gallery",
        status: "completed",
        date: "2026-11-15",
        tags: ["Editor"],
        summary: "Move the library to the consolidated asset picker.",
        archived: true,
        deliverables: [],
        sessions: [
          {
            phase: "merger",
            status: "completed",
            time: "15:18",
            output: "Integrated the consolidated asset picker.",
          },
        ],
      },
    ],
  },
];

export const sampleDisplayId = (
  workspace: Workspace,
  entry: HistoryEntry,
): string =>
  `${workspace.projectCode ?? "RUN"}-${workspace.history.length - workspace.history.indexOf(entry)}`;
