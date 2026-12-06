import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { piProvisioner } from "@ai-hero/sandcastle";
import type {
  AgentProvider,
  SandboxProvisionerInput,
} from "@ai-hero/sandcastle";

// The pi provisioner carries the host's pi model catalog into a sandbox's pi
// config dir — the same copy `agentSandboxConfig.ts` makes, on the
// promise-based provisioner hook. These tests pin what the hook runs and what
// it leaves untouched.

const piAgent: AgentProvider = {
  name: "pi",
  env: {},
  captureSessions: false,
  buildPrintCommand: () => ({ command: "true" }),
  parseStreamLine: (line) => [{ type: "text", text: line }],
};

const otherAgent: AgentProvider = { ...piAgent, name: "codex" };

interface Recorded {
  readonly exec: string[];
  readonly copyIn: { hostPath: string; sandboxPath: string }[];
}

const dirs: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(
    dirs
      .splice(0)
      .map(async (dir) => rm(dir, { recursive: true, force: true })),
  );
});

/** A fresh host directory, cleaned up after the test. */
const tempDir = async (prefix: string): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
};

/** Write a readable catalog to `configDir`, returning its path. */
const hostCatalog = async (configDir: string): Promise<string> => {
  await mkdir(configDir, { recursive: true });
  const modelsPath = join(configDir, "models.json");
  await writeFile(modelsPath, JSON.stringify({ providers: {} }));
  return modelsPath;
};

/** A sandbox that records what the hook asks it to do. */
const recordingSandbox = (
  recorded: Recorded,
  options: { readonly home?: string; readonly failHome?: boolean } = {},
): SandboxProvisionerInput["sandbox"] => ({
  exec: async (command) => {
    recorded.exec.push(command);
    if (command === "echo $HOME" && options.failHome === true) {
      throw new Error("no HOME in this sandbox");
    }
    return { stdout: `${options.home ?? "/home/agent"}\n` };
  },
  copyIn: async (hostPath, sandboxPath) => {
    recorded.copyIn.push({ hostPath, sandboxPath });
  },
});

const hookInput = (
  recorded: Recorded,
  agent: AgentProvider,
  options: {
    readonly sandboxHomedir?: string;
    readonly home?: string;
    readonly failHome?: boolean;
  } = {},
): SandboxProvisionerInput => ({
  sandbox: recordingSandbox(recorded, options),
  agent,
  repoDir: "/home/agent/workspace",
  ...(options.sandboxHomedir === undefined
    ? {}
    : { sandboxHomedir: options.sandboxHomedir }),
});

const recorded = (): Recorded => ({ exec: [], copyIn: [] });

describe("pi catalog provisioner", () => {
  it("copies the host catalog into the sandbox's pi config dir", async () => {
    const configDir = await tempDir("pi-provisioner-host-");
    const modelsPath = await hostCatalog(configDir);
    vi.stubEnv("PI_CODING_AGENT_DIR", configDir);
    const calls = recorded();

    await piProvisioner.beforeAgentRun?.(
      hookInput(calls, piAgent, { sandboxHomedir: "/home/agent" }),
    );

    expect(calls.exec).toStrictEqual(["mkdir -p '/home/agent/.pi/agent'"]);
    expect(calls.copyIn).toStrictEqual([
      {
        hostPath: modelsPath,
        sandboxPath: "/home/agent/.pi/agent/models.json",
      },
    ]);
  });

  it("asks the sandbox for its home when the handle reports none", async () => {
    const configDir = await tempDir("pi-provisioner-host-");
    await hostCatalog(configDir);
    vi.stubEnv("PI_CODING_AGENT_DIR", configDir);
    const calls = recorded();

    await piProvisioner.beforeAgentRun?.(hookInput(calls, piAgent));

    expect(calls.exec).toStrictEqual([
      "echo $HOME",
      "mkdir -p '/home/agent/.pi/agent'",
    ]);
    expect(calls.copyIn).toHaveLength(1);
  });

  it("treats an explicit undefined sandbox home like an omitted one", async () => {
    const configDir = await tempDir("pi-provisioner-host-");
    await hostCatalog(configDir);
    vi.stubEnv("PI_CODING_AGENT_DIR", configDir);
    const calls = recorded();

    await piProvisioner.beforeAgentRun?.({
      ...hookInput(calls, piAgent),
      sandboxHomedir: undefined,
    });

    expect(calls.exec).toStrictEqual([
      "echo $HOME",
      "mkdir -p '/home/agent/.pi/agent'",
    ]);
    expect(calls.copyIn).toHaveLength(1);
  });

  it("falls back to /home/agent when the sandbox reports no home", async () => {
    const configDir = await tempDir("pi-provisioner-host-");
    await hostCatalog(configDir);
    vi.stubEnv("PI_CODING_AGENT_DIR", configDir);
    const calls = recorded();

    await piProvisioner.beforeAgentRun?.(
      hookInput(calls, piAgent, { failHome: true }),
    );

    expect(calls.exec).toStrictEqual([
      "echo $HOME",
      "mkdir -p '/home/agent/.pi/agent'",
    ]);
    expect(calls.copyIn).toHaveLength(1);
  });

  it("falls back to /home/agent when the sandbox reports an empty home", async () => {
    const configDir = await tempDir("pi-provisioner-host-");
    await hostCatalog(configDir);
    vi.stubEnv("PI_CODING_AGENT_DIR", configDir);
    const calls = recorded();

    await piProvisioner.beforeAgentRun?.(
      hookInput(calls, piAgent, { home: "" }),
    );

    expect(calls.exec).toStrictEqual([
      "echo $HOME",
      "mkdir -p '/home/agent/.pi/agent'",
    ]);
    expect(calls.copyIn).toStrictEqual([
      {
        hostPath: join(configDir, "models.json"),
        sandboxPath: "/home/agent/.pi/agent/models.json",
      },
    ]);
  });

  it("leaves a sandbox that shares the host's catalog alone", async () => {
    const sandboxHome = await tempDir("pi-provisioner-home-");
    const configDir = join(sandboxHome, ".pi", "agent");
    await hostCatalog(configDir);
    vi.stubEnv("PI_CODING_AGENT_DIR", configDir);
    const calls = recorded();

    await piProvisioner.beforeAgentRun?.(
      hookInput(calls, piAgent, { sandboxHomedir: sandboxHome }),
    );

    expect(calls.exec).toStrictEqual([]);
    expect(calls.copyIn).toStrictEqual([]);
  });

  it("does nothing for an agent that is not pi", async () => {
    const configDir = await tempDir("pi-provisioner-host-");
    await hostCatalog(configDir);
    vi.stubEnv("PI_CODING_AGENT_DIR", configDir);
    const calls = recorded();

    await piProvisioner.beforeAgentRun?.(
      hookInput(calls, otherAgent, { sandboxHomedir: "/home/agent" }),
    );

    expect(calls.exec).toStrictEqual([]);
    expect(calls.copyIn).toStrictEqual([]);
  });

  it("does nothing when the host has no readable catalog", async () => {
    const configDir = await tempDir("pi-provisioner-empty-");
    vi.stubEnv("PI_CODING_AGENT_DIR", configDir);
    const calls = recorded();

    await piProvisioner.beforeAgentRun?.(
      hookInput(calls, piAgent, { sandboxHomedir: "/home/agent" }),
    );

    expect(calls.exec).toStrictEqual([]);
    expect(calls.copyIn).toStrictEqual([]);
  });

  it("does nothing when the host catalog is not valid JSON", async () => {
    const configDir = await tempDir("pi-provisioner-bad-");
    await writeFile(join(configDir, "models.json"), "{ not json");
    vi.stubEnv("PI_CODING_AGENT_DIR", configDir);
    const calls = recorded();

    await piProvisioner.beforeAgentRun?.(
      hookInput(calls, piAgent, { sandboxHomedir: "/home/agent" }),
    );

    expect(calls.exec).toStrictEqual([]);
    expect(calls.copyIn).toStrictEqual([]);
  });
});
