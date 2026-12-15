import { resolve } from "node:path";
import { once } from "node:events";
import { claudeCode } from "@ai-hero/sandcastle";
import { startDashboard } from "@f10-io/kiln-orchestrator";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";

const cwd = resolve(process.argv[2] ?? process.cwd());
const dashboard = await startDashboard({ cwd, port: 3000 });
console.log(`Sandcastle dashboard: ${dashboard.url}`);

const tasks = [
  {
    label: "Planner A",
    prompt:
      "Create docs/plan-a.md with a short plan for improving developer onboarding. Edit files only; Sandcastle manages jj.",
  },
  {
    label: "Planner B",
    prompt:
      "Create docs/plan-b.md with a short plan for improving test feedback. Edit files only; Sandcastle manages jj.",
  },
];

try {
  await Promise.all(
    tasks.map(async ({ label, prompt }) =>
      dashboard.trackRun(
        {
          cwd,
          vcs: "jj",
          name: label,
          agent: claudeCode("claude-haiku-5-5"),
          sandbox: docker(),
          prompt,
          branchStrategy: { type: "merge-to-head" },
        },
        label,
      ),
    ),
  );
  console.log(
    "Both runs finished. The dashboard remains available until Ctrl+C.",
  );
  await once(process, "SIGINT");
} finally {
  await dashboard.close();
}
