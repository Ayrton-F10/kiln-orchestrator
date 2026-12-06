import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { run } from "@ai-hero/sandcastle";
import type { AgentProvider } from "@ai-hero/sandcastle";
import {
  NATIVE_PROVIDERS,
  assertUsable,
  skipsHere,
} from "./helpers/nativeProviders.js";

// The host's opencode provider definitions must reach a sandbox, or an agent
// inside it cannot use a model the host reaches through a configured
// provider: it fails with `provider.no-route`.

const BWRAP = NATIVE_PROVIDERS.find((p) => p.name === "bwrap()");
if (BWRAP === undefined) {
  throw new Error("NATIVE_PROVIDERS has no bwrap() entry");
}

const dirs: string[] = [];
const originalConfigHome = process.env["XDG_CONFIG_HOME"];
afterEach(async () => {
  if (originalConfigHome === undefined) {
    delete process.env["XDG_CONFIG_HOME"];
  } else {
    process.env["XDG_CONFIG_HOME"] = originalConfigHome;
  }
  await Promise.all(
    dirs
      .splice(0)
      .map(async (dir) => rm(dir, { recursive: true, force: true })),
  );
});

/** A host opencode config: one provider with an env key, one with a literal. */
const hostConfig = async (): Promise<string> => {
  const configHome = await mkdtemp(join(tmpdir(), "opencode-config-home-"));
  dirs.push(configHome);
  const dir = join(configHome, "opencode");
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, "opencode.json"),
    JSON.stringify({
      $schema: "https://opencode.ai/config.json",
      provider: {
        gateway: {
          npm: "@ai-sdk/openai-compatible",
          options: {
            baseURL: "https://gateway.example/v1",
            apiKey: "{env:GATEWAY_KEY}",
          },
          models: { "some-model": { name: "Some Model" } },
        },
        local: {
          npm: "@ai-sdk/openai-compatible",
          options: {
            baseURL: "http://localhost:1234/v1",
            apiKey: "sk-literal-must-not-travel",
          },
          models: { "local-model": { name: "Local Model" } },
        },
      },
      mcp: { secret: { url: "https://mcp.example" } },
    }),
  );
  return configHome;
};

const repo = async (): Promise<string> => {
  const cwd = await mkdtemp(join(tmpdir(), "opencode-config-repo-"));
  dirs.push(cwd);
  execFileSync("git", ["init", "-b", "main"], { cwd, stdio: "ignore" });
  await writeFile(join(cwd, "README.md"), "# repo\n");
  execFileSync("git", ["add", "."], { cwd, stdio: "ignore" });
  execFileSync("git", ["commit", "-m", "baseline"], { cwd, stdio: "ignore" });
  return cwd;
};

/** The agent copies the sandbox's opencode config out, so the test can read it. */
const agent: AgentProvider = {
  name: "opencode-config-fixture",
  env: {},
  captureSessions: false,
  buildPrintCommand: () => ({
    command: String.raw`cat "$HOME/.config/opencode/opencode.json" > opencode-config.json 2>/dev/null || echo MISSING > opencode-config.json; printf '<promise>COMPLETE</promise>\n'`,
  }),
  parseStreamLine: (line) => [{ type: "text", text: line }],
};

describe.skipIf(skipsHere(BWRAP))("opencode provider configuration", () => {
  it("reaches a sandbox, without the host's literal keys", async () => {
    assertUsable(BWRAP);
    const configHome = await hostConfig();
    const cwd = await repo();
    process.env["XDG_CONFIG_HOME"] = configHome;

    await run({
      agent,
      sandbox: BWRAP.make(),
      cwd,
      prompt: "Copy the opencode config out",
      branchStrategy: { type: "head" },
      logging: { type: "file", path: join(cwd, "run.log") },
    });

    const carried = await readFile(join(cwd, "opencode-config.json"), "utf8");
    expect(carried).not.toBe("MISSING");

    // The provider definitions travel, with their models and base URL.
    expect(carried).toContain('"gateway"');
    expect(carried).toContain('"local"');
    expect(carried).toContain('"https://gateway.example/v1"');
    expect(carried).toContain('"some-model"');

    // An environment reference travels: the sandbox's own environment
    // supplies the value.
    expect(carried).toContain("{env:GATEWAY_KEY}");

    // A literal key never travels.
    expect(carried).not.toContain("sk-literal-must-not-travel");

    // Neither does the rest of the host's configuration.
    expect(carried).not.toContain("mcp");
  }, 60_000);
});
