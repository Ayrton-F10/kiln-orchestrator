import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { describe, expect, it, onTestFinished } from "vitest";
import { defaultSandboxProvider } from "@ai-hero/sandcastle";

// `kiln doctor`: the report it prints, and the exit code it leaves behind.
// It runs from src/main.ts through tsx as a subprocess, so it also runs on
// the windows job (which has no build).
//
// The checks here are the host ones, with a provider that needs nothing from
// the host (`no-sandbox` runs the agent on the host, and the agent's CLI
// comes with it), so the report doesn't depend on what the machine has
// installed.

const ROOT = path.resolve(import.meta.dirname, "..");
const MAIN = path.join(ROOT, "src", "main.ts");
const TSX = pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href;

interface CliResult {
  readonly exitCode: number;
  readonly output: string;
}

const doctor = async (
  args: readonly string[],
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<CliResult> =>
  new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ["--import", TSX, MAIN, "doctor", ...args],
      { cwd, env },
    );
    let output = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      output += chunk;
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      output += chunk;
    });
    child.on("error", reject);
    child.on("close", (exitCode) => {
      resolve({ exitCode: exitCode ?? -1, output });
    });
  });

/** A project directory with a `.sandcastle/` holding the given files. */
const project = (files: {
  readonly config?: string;
  readonly env?: string;
}): string => {
  const dir = mkdtempSync(path.join(tmpdir(), "e2e-doctor-"));
  onTestFinished(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  mkdirSync(path.join(dir, ".sandcastle"));
  if (files.config !== undefined) {
    writeFileSync(path.join(dir, ".sandcastle", "config.json"), files.config);
  }
  if (files.env !== undefined) {
    writeFileSync(path.join(dir, ".sandcastle", ".env"), files.env);
  }
  return dir;
};

/** The flags that check the host, with a provider that needs nothing. */
const HOST_ONLY = [
  "--host-only",
  "--agent",
  "claude-code",
  "--sandbox",
  "no-sandbox",
];

describe("kiln doctor --help", () => {
  it("documents its flags", async () => {
    const result = await doctor(["--help"], ROOT);

    expect(result.output).toContain("--host-only");
    expect(result.output).toContain("--agent");
    expect(result.output).toContain("--model");
    expect(result.output).toContain("--sandbox");
  });
});

describe("kiln doctor", () => {
  it("checks the host without starting a sandbox", async () => {
    const dir = project({
      config: JSON.stringify({
        agent: "claude-code",
        model: "claude-opus-4-8",
      }),
      env: "ANTHROPIC_API_KEY=secret\n",
    });

    const result = await doctor(HOST_ONLY, dir);

    expect(result.output).toContain("project");
    expect(result.output).toContain("claude-opus-4-8");
    expect(result.output).toContain("Nothing to fix.");
    expect(result.exitCode).toBe(0);
  });

  it("fails, and says what to fix, when a credential isn't declared", async () => {
    const dir = project({
      config: JSON.stringify({
        agent: "claude-code",
        model: "claude-opus-4-8",
      }),
      env: "SOMETHING_ELSE=1\n",
    });

    const result = await doctor(HOST_ONLY, dir);

    expect(result.output).toContain("ANTHROPIC_API_KEY");
    expect(result.output).toContain("1 check failed.");
    expect(result.exitCode).toBe(1);
  });

  it("fails when the directory has no .sandcastle/", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "e2e-doctor-"));
    onTestFinished(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    const result = await doctor(HOST_ONLY, dir);

    expect(result.output).toContain(".sandcastle");
    expect(result.exitCode).toBe(1);
  });

  it("lets the command line override the project's setup", async () => {
    const dir = project({
      config: JSON.stringify({ agent: "codex", model: "gpt-5.4" }),
      env: "ANTHROPIC_API_KEY=secret\n",
    });

    const result = await doctor(
      [...HOST_ONLY, "--model", "claude-sonnet-4-6"],
      dir,
    );

    expect(result.output).toContain("claude-sonnet-4-6");
    expect(result.output).not.toContain("gpt-5.4");
  });

  it("falls back to the host's default sandbox when the project says nothing", async () => {
    const dir = project({});

    const result = await doctor(["--host-only", "--agent", "claude-code"], dir);

    expect(result.output).toContain(`${defaultSandboxProvider()} sandbox`);
  });
});
