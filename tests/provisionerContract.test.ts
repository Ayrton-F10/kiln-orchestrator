import { describe, expect, it } from "vitest";
import type {
  AgentProvider,
  SandboxProvisioner,
  SandboxProvisionerInput,
  SandcastleExtensions,
} from "@ai-hero/sandcastle";

const agent: AgentProvider = {
  name: "provisioner-fixture",
  env: {},
  captureSessions: false,
  buildPrintCommand: () => ({ command: "true" }),
  parseStreamLine: (line) => [{ type: "text", text: line }],
};

describe("sandbox provisioner contract", () => {
  it("hands the hook the sandbox, agent, repo dir and home", async () => {
    const seen: SandboxProvisionerInput[] = [];
    const provisioner: SandboxProvisioner = {
      id: "fixture",
      beforeAgentRun: (input) => {
        seen.push(input);
      },
    };
    const extensions: SandcastleExtensions = { provisioners: [provisioner] };
    const input: SandboxProvisionerInput = {
      sandbox: {
        exec: async () => ({ stdout: "" }),
        copyIn: async () => undefined,
      },
      agent,
      repoDir: "/home/agent/workspace",
      sandboxHomedir: "/home/agent",
    };

    await extensions.provisioners?.[0]?.beforeAgentRun?.(input);

    expect(seen).toHaveLength(1);
    expect(seen[0]?.repoDir).toBe("/home/agent/workspace");
    expect(seen[0]?.sandboxHomedir).toBe("/home/agent");
    expect(seen[0]?.agent.name).toBe("provisioner-fixture");
  });
});
