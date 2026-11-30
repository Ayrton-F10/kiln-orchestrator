import type { HistoryEntry } from "./fixtures.js";

export const exportRecovery: HistoryEntry = {
  id: "atlas-queue",
  title: "Make report exports recoverable",
  status: "failed",
  date: "2026-11-24",
  tags: ["Reliability", "Release 4"],
  summary:
    "Let operators retry interrupted exports without duplicating completed work. Record the last successful checkpoint for every report.",
  sessions: [
    {
      phase: "planner",
      status: "completed",
      time: "09:10",
      output:
        "Split the work into checkpoint storage, retry controls, and export coverage.",
    },
    { phase: "merger", status: "queued", time: "09:48" },
  ],
  deliverables: [
    {
      title: "Persist an export checkpoint",
      summary: "Record the last successful page and resume from it on retry.",
      sessions: [
        {
          phase: "implementer",
          status: "completed",
          time: "09:25",
          output:
            "Added checkpoint storage and a resume cursor.\n12 export tests passed.",
        },
        {
          phase: "reviewer",
          status: "completed",
          time: "09:34",
          output:
            "Verified that a retry starts at the next page and keeps completed pages. Approved.",
        },
      ],
    },
    {
      title: "Add a retry control to export history",
      summary: "Show the retry action beside interrupted exports.",
      sessions: [
        {
          phase: "implementer",
          status: "completed",
          time: "09:37",
          output:
            "Added the retry action and disabled it while the request is pending.",
        },
        {
          phase: "reviewer",
          status: "failed",
          time: "09:43",
          output:
            "Two tabs can still submit a retry at the same time. Add a server-side guard.",
        },
        { phase: "fixer", status: "queued", time: "09:46" },
      ],
    },
    {
      title: "Cover interrupted export recovery",
      summary:
        "Exercise recovery after an interrupted job and after a worker restart.",
      sessions: [
        {
          phase: "implementer",
          status: "running",
          time: "09:45",
          output:
            "Running the worker restart scenario against a saved export checkpoint.",
        },
      ],
    },
  ],
};
