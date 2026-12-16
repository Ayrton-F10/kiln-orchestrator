import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";

// The supervision prototype is exercised through its CLI, the same way an
// operator runs it: a dashboard state file, a log, and a verdict. The canned
// verdict keeps the test deterministic; the model call is the one part that
// cannot be pinned down here.

const CLI = join(process.cwd(), "packages/kiln/src/cli/supervise.ts");
const TSX = pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href;
const EXEC_OPTIONS = {
  cwd: process.cwd(),
  maxBuffer: 16 * 1024 * 1024,
  encoding: "utf8" as const,
};

const resultSchema = z.object({
  fingerprint: z.string().regex(/^[0-9a-f]{12}$/u),
  occurrences: z.number().int().positive().optional(),
  incidentPath: z.string().optional(),
  resumePath: z.string().optional(),
  verdict: z.object({
    class: z.string(),
    confidence: z.string(),
    diagnosis: z.string(),
    evidence: z.array(z.string()),
    resumeInstructions: z.string().optional(),
    recommendation: z.string(),
  }),
});

const verdict = {
  class: "deliverable",
  confidence: "high",
  diagnosis:
    "The implementer stopped after the first failing assertion because the brief never said which module owns the check.",
  evidence: ["AssertionError: expected 1 to be 2 at src/thing.test.ts:41"],
  resumeInstructions:
    "In src/thing.ts, make the counter increment before the assertion reads it; do not change the test.",
  incident: {
    title: "Counter increments after the read",
    body: "The implementer read the counter before incrementing it.",
  },
  recommendation: "resume",
} as const;

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map(async (root) => {
      await rm(root, { recursive: true, force: true });
    }),
  );
});

interface Fixture {
  readonly root: string;
  readonly runId: string;
  readonly verdictFile: string;
}

const runCli = (args: readonly string[]): string =>
  execFileSync(process.execPath, ["--import", TSX, CLI, ...args], EXEC_OPTIONS);

const makeFixture = async (): Promise<Fixture> => {
  const root = await mkdtemp(join(tmpdir(), "kiln-supervision-"));
  roots.push(root);
  const runId = "orch:re-reviewer:demo";
  const logDir = join(root, ".sandcastle", "logs");
  await mkdir(logDir, { recursive: true });
  await writeFile(
    join(logDir, `${runId.replaceAll(/[/\\:*?"<>|]/gu, "-")}.log`),
    [
      "Implementing the counter.",
      "shell: npx vitest run src/thing.test.ts",
      "AssertionError: expected 1 to be 2 at src/thing.test.ts:41",
      "The test expects the increment before the read.",
      "Agent stopped",
    ].join("\n"),
    "utf8",
  );
  const state = {
    runs: [
      {
        runId: "orch:implementer:demo",
        label: "implementer-demo",
        status: "completed",
        iteration: 1,
        startedAt: "2026-12-01T10:00:00.000Z",
        meta: {
          orchestrationId: "orch",
          orchestrationName: "demo",
          phase: "implementer",
          taskKey: "demo",
        },
      },
      {
        runId,
        label: "re-reviewer-demo",
        status: "completed",
        startedAt: "2026-12-01T10:04:00.000Z",
        meta: {
          orchestrationId: "orch",
          orchestrationName: "demo",
          phase: "re-reviewer",
          taskKey: "demo",
        },
        events: [
          {
            type: "toolCall",
            name: "edit",
            formattedArgs: '{"path":"src/thing.ts"}',
            iteration: 1,
          },
        ],
      },
    ],
    plans: [
      {
        orchestrationId: "orch",
        name: "demo",
        createdAt: "2026-12-01T09:59:00.000Z",
        tasks: [
          {
            key: "demo",
            title: "Make the counter increment",
            body: "The counter must increment before it is read.",
            branch: "sandcastle/task-demo",
            acceptance: ["The counter reads 2 after one increment."],
            dependsOn: [],
            outcome: {
              status: "failed",
              review: "changes requested",
              detail: "src/thing.ts:12 — the increment happens after the read.",
            },
          },
        ],
      },
    ],
    activeOrchestrations: [],
  };
  await writeFile(
    join(root, ".sandcastle", "dashboard-state.json"),
    JSON.stringify(state),
    "utf8",
  );
  const verdictFile = join(root, "verdict.json");
  await writeFile(verdictFile, JSON.stringify(verdict), "utf8");
  return { root, runId, verdictFile };
};

const supervise = (fixture: Fixture, extra: readonly string[]): unknown =>
  JSON.parse(
    runCli([
      "--root",
      fixture.root,
      "--run",
      fixture.runId,
      "--verdict",
      fixture.verdictFile,
      "--json",
      ...extra,
    ]),
  );

describe("supervision", () => {
  it("writes a case with the review evidence and counts repeat occurrences", async () => {
    const fixture = await makeFixture();
    const first = resultSchema.parse(supervise(fixture, []));
    expect(first.verdict.class).toBe("deliverable");
    expect(first.verdict.evidence[0]).toContain("AssertionError");
    expect(first.occurrences).toBe(1);
    expect(first.incidentPath).toBeDefined();
    expect(first.resumePath).toBeDefined();

    const caseText = await readFile(String(first.incidentPath), "utf8");
    expect(caseText).toContain("Make the counter increment");
    expect(caseText).toContain("src/thing.ts:12");
    expect(caseText).toContain("AssertionError");
    expect(caseText).toContain("occurrences: 1");

    const second = resultSchema.parse(supervise(fixture, []));
    expect(second.fingerprint).toBe(first.fingerprint);
    expect(second.occurrences).toBe(2);
    const repeated = await readFile(String(second.incidentPath), "utf8");
    expect(repeated).toContain("occurrences: 2");
    expect(repeated.match(/## Occurrence/gu)).toHaveLength(1);
  }, 30_000);

  it("builds a prompt that carries the task, the state and the log", async () => {
    const fixture = await makeFixture();
    const stdout = runCli([
      "--root",
      fixture.root,
      "--run",
      fixture.runId,
      "--prompt",
    ]);
    expect(stdout).toContain("Make the counter increment");
    expect(stdout).toContain("The counter must increment before it is read.");
    expect(stdout).toContain("AssertionError");
    expect(stdout).toContain("review: changes requested");
    expect(stdout).toContain("<supervision>");
    expect(stdout.length).toBeLessThan(60_000);
  }, 30_000);

  it("finds the newest failed deliverable without naming a run", async () => {
    const fixture = await makeFixture();
    const parsed = resultSchema.parse(
      JSON.parse(
        runCli([
          "--root",
          fixture.root,
          "--latest-failed",
          "--verdict",
          fixture.verdictFile,
          "--json",
        ]),
      ),
    );
    expect(parsed.verdict.recommendation).toBe("resume");
  }, 30_000);
});
