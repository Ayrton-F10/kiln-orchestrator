import { describe, expect, it } from "vitest";
import { resolveOrchestrateConfig } from "@f10-io/kiln-orchestrator";
import type { CascadeConfig } from "@f10-io/kiln-orchestrator";
import { defaultSandboxProvider } from "@kiln/engine";

const DEFAULTS = {
  agents: 4,
  agent: "opencode",
  model: "opencode/big-pickle",
  sandbox: defaultSandboxProvider(),
  vcs: "jj",
  maxIterations: 10,
  reviewAgent: "pr-agent" as const,
  supervisor: true,
  supervisorModel: "",
  packageCaches: undefined,
  cascade: undefined,
  local: false,
};

describe("resolveOrchestrateConfig", () => {
  it("uses opencode, the host's default sandbox, jj and four agents when nothing is configured", () => {
    expect(resolveOrchestrateConfig({})).toStrictEqual({
      ...DEFAULTS,
      issueTracker: undefined,
      template: undefined,
      port: undefined,
      packageCaches: undefined,
    });
  });

  it("reads settings from .sandcastle/config.json", () => {
    const config = resolveOrchestrateConfig({
      file: {
        agent: "claude-code",
        model: "claude-opus-4-8",
        sandboxProvider: "docker",
        issueTracker: "github-issues",
        template: "parallel-planner-with-review",
      },
      detectedVcs: "jj",
    });

    expect(config).toStrictEqual({
      agents: 4,
      agent: "claude-code",
      model: "claude-opus-4-8",
      sandbox: "docker",
      issueTracker: "github-issues",
      template: "parallel-planner-with-review",
      vcs: "jj",
      port: undefined,
      maxIterations: 10,
      reviewAgent: "pr-agent",
      supervisor: true,
      supervisorModel: "",
      packageCaches: undefined,
      cascade: undefined,
      local: false,
    });
  });

  it("lets flags override the file and the detected VCS", () => {
    const config = resolveOrchestrateConfig({
      flags: {
        agents: 2,
        agent: "opencode",
        model: "custom-model",
        sandbox: "no-sandbox",
        vcs: "git",
        port: 3000,
        maxIterations: 3,
        reviewAgent: "builtin",
      },
      file: {
        agent: "claude-code",
        model: "claude-opus-4-8",
        sandboxProvider: "docker",
      },
      detectedVcs: "jj",
    });

    expect(config).toStrictEqual({
      agents: 2,
      agent: "opencode",
      model: "custom-model",
      sandbox: "no-sandbox",
      issueTracker: undefined,
      template: undefined,
      vcs: "git",
      port: 3000,
      maxIterations: 3,
      reviewAgent: "builtin",
      supervisor: true,
      supervisorModel: "",
      packageCaches: undefined,
      cascade: undefined,
      local: false,
    });
  });

  it("drops the file's model when --agent selects a different agent", () => {
    const config = resolveOrchestrateConfig({
      flags: { agent: "opencode" },
      file: { agent: "claude-code", model: "claude-opus-4-8" },
    });

    expect(config.agent).toBe("opencode");
    expect(config.model).toBe("opencode/big-pickle");
  });

  it("keeps a complete Cascade gateway role map", () => {
    const role = (profile: string) => ({
      profile,
      capabilities: {
        contextWindow: 1_000_000,
        maxOutputTokens: 8192,
        tools: true,
        vision: false,
      },
    });
    const cascade = {
      roles: {
        plan: role("kiln-plan"),
        implement: role("kiln-code"),
        review: role("kiln-review"),
        fix: role("kiln-code"),
        supervisor: role("kiln-plan"),
      },
    } satisfies CascadeConfig;

    expect(
      resolveOrchestrateConfig({ file: { cascade } }).cascade,
    ).toStrictEqual(cascade);
    expect(resolveOrchestrateConfig({}).cascade).toBeUndefined();
  });

  it("uses a file model that has no file agent", () => {
    const config = resolveOrchestrateConfig({
      file: { model: "custom-model" },
    });

    expect(config.agent).toBe("opencode");
    expect(config.model).toBe("custom-model");
  });

  it("reads the review engine from the config file", () => {
    const config = resolveOrchestrateConfig({
      file: { reviewAgent: "builtin" },
    });

    expect(config.reviewAgent).toBe("builtin");
  });

  it("reads the package cache setting from the config file", () => {
    expect(
      resolveOrchestrateConfig({ file: { packageCaches: false } })
        .packageCaches,
    ).toBe(false);
    expect(
      resolveOrchestrateConfig({ file: { packageCaches: ["~/.npm"] } })
        .packageCaches,
    ).toStrictEqual(["~/.npm"]);
    expect(resolveOrchestrateConfig({}).packageCaches).toBeUndefined();
  });

  it("reads the VCS from the config file", () => {
    const config = resolveOrchestrateConfig({
      file: { vcs: "git" },
      detectedVcs: "jj",
    });

    expect(config.vcs).toBe("git");
  });

  it("prefers the detected repo over the jj fallback", () => {
    expect(resolveOrchestrateConfig({ detectedVcs: "git" }).vcs).toBe("git");
    expect(resolveOrchestrateConfig({ detectedVcs: "jj" }).vcs).toBe("jj");
    expect(resolveOrchestrateConfig({}).vcs).toBe("jj");
  });

  it("uses the embedded dashboard only when --local is set", () => {
    expect(resolveOrchestrateConfig({}).local).toBe(false);
    expect(resolveOrchestrateConfig({ flags: { local: true } }).local).toBe(
      true,
    );
  });

  it("clamps concurrency and iteration counts to at least one", () => {
    const config = resolveOrchestrateConfig({
      flags: { agents: 0, maxIterations: -5 },
    });

    expect(config.agents).toBe(1);
    expect(config.maxIterations).toBe(1);
  });
});
