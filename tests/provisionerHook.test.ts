import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { run } from "@ai-hero/sandcastle";
import type {
  AgentProvider,
  SandboxProvisioner,
  SandboxProvisionerInput,
} from "@ai-hero/sandcastle";
import { noSandbox } from "@ai-hero/sandcastle/sandboxes/no-sandbox";

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(
    dirs
      .splice(0)
      .map(async (dir) => rm(dir, { recursive: true, force: true })),
  );
});

const repo = async (): Promise<string> => {
  const cwd = await mkdtemp(join(tmpdir(), "provisioner-hook-"));
  dirs.push(cwd);
  execFileSync("git", ["init", "-b", "main"], { cwd, stdio: "ignore" });
  await writeFile(join(cwd, "README.md"), "# repo\n");
  execFileSync("git", ["add", "."], { cwd, stdio: "ignore" });
  execFileSync("git", ["commit", "-m", "baseline"], { cwd, stdio: "ignore" });
  return cwd;
};

const agent: AgentProvider = {
  name: "provisioner-hook-fixture",
  env: {},
  captureSessions: false,
  buildPrintCommand: () => ({
    command: `printf 'prepared\\n' > prepared.txt && printf '<promise>COMPLETE</promise>\\n'`,
  }),
  parseStreamLine: (line) => [{ type: "text", text: line }],
};

describe("orchestrator provisioner hook", () => {
  it("runs each provisioner once before the agent, with the sandbox, agent and repo dir", async () => {
    const cwd = await repo();
    const seen: SandboxProvisionerInput[] = [];
    const outputs: { stdout: string }[] = [];
    const provisioner: SandboxProvisioner = {
      id: "recording",
      beforeAgentRun: async (input) => {
        seen.push(input);
        outputs.push(await input.sandbox.exec("printf hello"));
      },
    };

    const result = await run({
      agent,
      sandbox: noSandbox(),
      cwd,
      prompt: "Write the prepared file",
      branchStrategy: { type: "head" },
      logging: { type: "file", path: join(cwd, "run.log") },
      extensions: { provisioners: [provisioner] },
    });

    expect(result.completionSignal).toBe("<promise>COMPLETE</promise>");
    expect(seen).toHaveLength(1);
    expect(seen[0]?.agent.name).toBe("provisioner-hook-fixture");
    expect(seen[0]?.repoDir).toBe(cwd);
    // The Effect-based sandbox in scope reaches the promise-based hook.
    expect(outputs).toStrictEqual([{ stdout: "hello" }]);
  }, 30_000);

  it("survives a provisioner that throws or rejects", async () => {
    const cwd = await repo();
    const throwing: SandboxProvisioner = {
      id: "throwing",
      beforeAgentRun: () => {
        throw new Error("provisioner threw");
      },
    };
    const rejecting: SandboxProvisioner = {
      id: "rejecting",
      beforeAgentRun: async () => {
        throw new Error("provisioner rejected");
      },
    };

    const result = await run({
      agent,
      sandbox: noSandbox(),
      cwd,
      prompt: "Write the prepared file",
      branchStrategy: { type: "head" },
      logging: { type: "file", path: join(cwd, "run.log") },
      extensions: { provisioners: [throwing, rejecting] },
    });

    expect(result.completionSignal).toBe("<promise>COMPLETE</promise>");
  }, 30_000);

  it("surfaces a provisioner failure in the run log without failing the run", async () => {
    const cwd = await repo();
    const logPath = join(cwd, "run.log");
    const failing: SandboxProvisioner = {
      id: "pi-catalog-fixture",
      beforeAgentRun: () => {
        throw new Error("model catalog copy failed");
      },
    };

    const result = await run({
      agent,
      sandbox: noSandbox(),
      cwd,
      prompt: "Write the prepared file",
      branchStrategy: { type: "head" },
      logging: { type: "file", path: logPath },
      extensions: { provisioners: [failing] },
    });

    expect(result.completionSignal).toBe("<promise>COMPLETE</promise>");
    // The failure is not masked: it reaches the run log, where the agent's
    // later "model not found"-style failure can be traced back to it.
    const log = await readFile(logPath, "utf8");
    expect(log).toContain("pi-catalog-fixture");
    expect(log).toContain("model catalog copy failed");
  }, 30_000);
});
