#!/usr/bin/env node

// Compare real agent CLIs against the same local model without using chat tokens.
// Run `npm run build`, start Bonsai, then `npx tsx scripts/compare-local-agents.ts`.

import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { run, pi, codex } from "@ai-hero/sandcastle";
import { bwrap } from "@ai-hero/sandcastle/sandboxes/bwrap";

const endpoint = process.env.BENCH_ENDPOINT ?? "http://localhost:18021/v1";
const model = process.env.BENCH_MODEL ?? "bonsai2-27b";
const repeats = Number(process.env.BENCH_REPEATS ?? "1");
const timeoutMs = Number(process.env.BENCH_TIMEOUT_MS ?? "180000");
type AgentName = "pi" | "codex";
type TaskName = "write" | "repair";
interface Result {
  agent: AgentName;
  task: TaskName;
  repetition: number;
  passed: boolean;
  durationMs: number;
  error?: string;
  actual?: string;
}

const selected: AgentName[] = (process.env.BENCH_AGENTS ?? "pi,codex")
  .split(",")
  .map((name): AgentName => {
    if (name !== "pi" && name !== "codex") {
      throw new Error("BENCH_AGENTS supports pi,codex");
    }
    return name;
  });
const tasks: TaskName[] = (process.env.BENCH_TASKS ?? "write,repair")
  .split(",")
  .map((name): TaskName => {
    if (name !== "write" && name !== "repair") {
      throw new Error("BENCH_TASKS supports write,repair");
    }
    return name;
  });
const benchmarkDir = await mkdtemp(join(tmpdir(), "sandcastle-agent-compare-"));
const expected = "SANDBOX-AGENT-OK\n";
const prompt =
  "Create proof.txt in the current directory containing exactly SANDBOX-AGENT-OK followed by one newline. Do not run git or jj. Do not modify other files.";

if (!Number.isInteger(repeats) || repeats < 1 || repeats > 20) {
  throw new Error("BENCH_REPEATS must be an integer from 1 to 20");
}
if (!Number.isInteger(timeoutMs) || timeoutMs < 1000) {
  throw new Error("BENCH_TIMEOUT_MS must be an integer of at least 1000");
}

// bwrap mirrors PATH entries. A host PATH with nested symlinks (for example
// dotnet/latest/shared) can fail before the agent starts, so use only the
// directories needed by this benchmark.
const cliDirs = selected.map((name) => {
  const found = spawnSync("which", [name], { encoding: "utf8" });
  if (found.status !== 0) {
    throw new Error(`${name} is not on PATH`);
  }
  return dirname(found.stdout.trim());
});
process.env.PATH = [
  ...new Set([
    dirname(process.execPath),
    ...cliDirs,
    "/usr/local/bin",
    "/usr/bin",
    "/bin",
  ]),
].join(":");

const command = (name: string, args: string[], cwd: string): void => {
  execFileSync(name, args, { cwd, stdio: "ignore" });
};

const prepareRepo = async (
  name: AgentName,
  task: TaskName,
  index: number,
): Promise<string> => {
  const cwd = join(benchmarkDir, `${name}-${task}-${index}`);
  await mkdir(cwd);
  command("git", ["init", "-q", "-b", "main"], cwd);
  await writeFile(join(cwd, "README.md"), "Isolated agent comparison.\n");
  if (task === "repair") {
    await writeFile(join(cwd, "math.js"), "exports.add = (a, b) => a - b;\n");
    await writeFile(
      join(cwd, "math.test.js"),
      'const { test } = require("node:test");\nconst { strictEqual } = require("node:assert");\nconst { add } = require("./math.js");\ntest("adds signed integers", () => { strictEqual(add(2, 3), 5); strictEqual(add(-2, 3), 1); });\n',
    );
  }
  command("git", ["add", "."], cwd);
  command(
    "git",
    [
      "-c",
      "user.name=Bench",
      "-c",
      "user.email=bench@example.invalid",
      "commit",
      "-qm",
      "Initial",
    ],
    cwd,
  );
  return cwd;
};

const preparePiAgent = async (cwd: string): Promise<ReturnType<typeof pi>> => {
  const agentDir = join(cwd, ".sandcastle", "pi-agent");
  await mkdir(agentDir, { recursive: true });
  await writeFile(
    join(agentDir, "models.json"),
    JSON.stringify({
      providers: {
        bonsai: {
          baseUrl: endpoint,
          api: "openai-completions",
          apiKey: "local",
          models: [
            {
              id: model,
              reasoning: false,
              contextWindow: 262_144,
              maxTokens: 8192,
            },
          ],
        },
      },
    }),
  );
  return pi(model, {
    thinking: "off",
    captureSessions: false,
    env: { PI_CODING_AGENT_DIR: agentDir },
  });
};

const prepareCodexAgent = async (
  cwd: string,
): Promise<ReturnType<typeof codex>> => {
  const codexHome = join(cwd, ".sandcastle", "codex");
  await mkdir(codexHome, { recursive: true });
  await writeFile(
    join(codexHome, "config.toml"),
    [
      'model_provider = "bonsai"',
      "[model_providers.bonsai]",
      'name = "Bonsai local"',
      `base_url = ${JSON.stringify(endpoint)}`,
      'env_key = "CODEX_API_KEY"',
      'wire_api = "responses"',
      "",
    ].join("\n"),
  );
  return codex(model, {
    captureSessions: false,
    env: { CODEX_HOME: codexHome, CODEX_API_KEY: "local" },
  });
};

const prepareAgent = async (
  name: AgentName,
  cwd: string,
): Promise<ReturnType<typeof pi> | ReturnType<typeof codex>> =>
  name === "pi" ? preparePiAgent(cwd) : prepareCodexAgent(cwd);

const grade = async (
  task: TaskName,
  cwd: string,
): Promise<{ passed: boolean; actual?: string }> => {
  if (task === "write") {
    const actual = await readFile(join(cwd, "proof.txt"), "utf8").catch(
      () => undefined,
    );
    return { passed: actual === expected, actual };
  }
  try {
    command("node", ["--test", "math.test.js"], cwd);
    return { passed: true };
  } catch {
    return { passed: false, actual: "node --test math.test.js failed" };
  }
};

const runOne = async (
  name: AgentName,
  task: TaskName,
  index: number,
): Promise<Result> => {
  const cwd = await prepareRepo(name, task, index);
  const agent = await prepareAgent(name, cwd);
  const started = performance.now();
  let error: string | undefined;
  let output = "";
  try {
    const result = await run({
      cwd,
      agent,
      sandbox: bwrap(),
      prompt:
        task === "write"
          ? prompt
          : "Fix math.js so node --test math.test.js passes. Edit only math.js. Run the test before finishing. Do not run git or jj.",
      branchStrategy: { type: "head" },
      maxIterations: 1,
      signal: AbortSignal.timeout(timeoutMs),
      logging: {
        type: "file",
        path: join(cwd, "agent-run.log"),
        verbose: true,
      },
    });
    output = result.stdout;
  } catch (error_) {
    error = error_ instanceof Error ? error_.message : String(error_);
  }
  const durationMs = Math.round(performance.now() - started);
  const gradeResult = await grade(task, cwd);
  const passed = error === undefined && gradeResult.passed;
  const record: Result = {
    agent: name,
    task,
    repetition: index,
    passed,
    durationMs,
    error,
    actual: gradeResult.actual,
  };
  await writeFile(join(cwd, "agent-stdout.log"), output);
  console.log(
    `${name} ${task} #${index}: ${passed ? "PASS" : "FAIL"} (${durationMs} ms)`,
  );
  return record;
};

// Keep inference sequential so the runs do not compete for the local GPU.
const jobs = selected.flatMap((name) =>
  tasks.flatMap((task) =>
    Array.from({ length: repeats }, (_, index) => ({
      name,
      task,
      index: index + 1,
    })),
  ),
);
const results = await jobs.reduce<Promise<Result[]>>(async (previous, job) => {
  const completed = await previous;
  const result = await runOne(job.name, job.task, job.index);
  return [...completed, result];
}, Promise.resolve([]));

const report = {
  model,
  endpoint,
  tasks,
  results,
  summary: Object.fromEntries(
    selected.map((name) => {
      const group = results.filter((result) => result.agent === name);
      return [
        name,
        {
          passed: group.filter((result) => result.passed).length,
          total: group.length,
        },
      ];
    }),
  ),
};
const reportPath = join(benchmarkDir, "report.json");
await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
console.log(`Report: ${reportPath}`);
process.exitCode = results.every((result) => result.passed) ? 0 : 1;
