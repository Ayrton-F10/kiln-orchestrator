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

const IDENTITY = {
  name: "Sandcastle Test",
  email: "sandcastle@example.com",
};

const repo = async (): Promise<string> => {
  const cwd = await mkdtemp(join(tmpdir(), "run-provisioners-"));
  dirs.push(cwd);
  // Surface a failing fixture command's stderr rather than discarding it, so
  // an environment problem (a missing git identity, say) is not silent.
  const command = (file: string, args: string[]): void => {
    try {
      execFileSync(file, args, { cwd, stdio: ["ignore", "ignore", "pipe"] });
    } catch (error) {
      const stderr =
        error instanceof Error && "stderr" in error ? String(error.stderr) : "";
      throw new Error(
        `Fixture command failed: ${file} ${args.join(" ")}\n${stderr}`,
        { cause: error },
      );
    }
  };
  // `git init -b` needs git >= 2.28, so name the branch explicitly instead.
  command("git", ["init"]);
  command("git", ["symbolic-ref", "HEAD", "refs/heads/main"]);
  await writeFile(join(cwd, "README.md"), "# repo\n");
  command("git", ["add", "."]);
  // A fresh container has no global identity; supply one locally so
  // `git commit` never fails with "Please tell me who you are".
  command("git", [
    "-c",
    `user.name=${IDENTITY.name}`,
    "-c",
    `user.email=${IDENTITY.email}`,
    "-c",
    "commit.gpgsign=false",
    "commit",
    "-m",
    "baseline",
  ]);
  return cwd;
};

const agent: AgentProvider = {
  name: "provisioner-run-fixture",
  env: {},
  captureSessions: false,
  buildPrintCommand: () => ({
    command: `printf 'provisioned\\n' > provisioned.txt && printf '<promise>COMPLETE</promise>\\n'`,
  }),
  parseStreamLine: (line) => [{ type: "text", text: line }],
};

describe("run provisioners", () => {
  it("hands the hook the sandbox, the agent and the repo dir", async () => {
    const cwd = await repo();
    const seen: SandboxProvisionerInput[] = [];
    const recording: SandboxProvisioner = {
      id: "recording",
      beforeAgentRun: (input) => {
        seen.push(input);
      },
    };

    const result = await run({
      agent,
      sandbox: noSandbox(),
      cwd,
      prompt: "Write the provisioned file",
      branchStrategy: { type: "head" },
      logging: { type: "file", path: join(cwd, "run.log") },
      extensions: { provisioners: [recording] },
    });

    expect(result.completionSignal).toBe("<promise>COMPLETE</promise>");
    expect(seen).toHaveLength(1);
    const [input] = seen;
    expect(input?.sandbox.exec).toBeTypeOf("function");
    expect(input?.sandbox.copyIn).toBeTypeOf("function");
    expect(input?.agent.name).toBe("provisioner-run-fixture");
    expect(input?.repoDir).toBe(cwd);
  }, 30_000);

  it("keeps running when a provisioner throws or rejects", async () => {
    const cwd = await repo();
    const logPath = join(cwd, "run.log");
    const seen: SandboxProvisionerInput[] = [];
    const throwing: SandboxProvisioner = {
      id: "throwing",
      beforeAgentRun: () => {
        throw new Error("synchronous provisioner failure");
      },
    };
    const rejecting: SandboxProvisioner = {
      id: "rejecting",
      beforeAgentRun: async () => {
        throw new Error("asynchronous provisioner failure");
      },
    };
    const recording: SandboxProvisioner = {
      id: "recording",
      beforeAgentRun: (input) => {
        seen.push(input);
      },
    };

    const result = await run({
      agent,
      sandbox: noSandbox(),
      cwd,
      prompt: "Write the provisioned file",
      branchStrategy: { type: "head" },
      logging: { type: "file", path: logPath },
      extensions: { provisioners: [throwing, rejecting, recording] },
    });

    expect(result.completionSignal).toBe("<promise>COMPLETE</promise>");
    expect(seen).toHaveLength(1);
    expect(seen[0]?.agent.name).toBe("provisioner-run-fixture");
    // Swallowing the failure must not hide it: both the synchronous throw and
    // the rejection reach the run log, so the run's later behaviour can be
    // traced back to the provisioner that could not prepare the sandbox.
    const log = await readFile(logPath, "utf8");
    expect(log).toContain("synchronous provisioner failure");
    expect(log).toContain("asynchronous provisioner failure");
  }, 30_000);
});
