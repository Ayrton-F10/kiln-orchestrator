import { spawn } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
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

/** A pi config dir whose catalog names one custom provider. */
const piCatalog = (modelIds: readonly string[]): string => {
  const dir = mkdtempSync(path.join(tmpdir(), "e2e-pi-"));
  onTestFinished(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  writeFileSync(
    path.join(dir, "models.json"),
    JSON.stringify({
      providers: {
        tokenharbor: {
          baseUrl: "https://tokenharbor.example/v1",
          apiKey: "$TOKENHARBOR_API_KEY",
          api: "openai-completions",
          models: modelIds.map((id) => ({ id, name: id })),
        },
      },
    }),
  );
  return dir;
};

/**
 * A fake `pi` on PATH. POSIX only: Windows cannot run a shebang script from
 * `spawn` without a shell, and the host-checks tests already cover the
 * platform-independent paths.
 */
const fakePi = (authJson: string): string => {
  const dir = mkdtempSync(path.join(tmpdir(), "e2e-pi-bin-"));
  onTestFinished(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  const binary = path.join(dir, "pi");
  writeFileSync(
    binary,
    `#!/usr/bin/env node
const [command] = process.argv.slice(2);
if (command === "auth") {
  console.log(${JSON.stringify(authJson)});
  process.exit(0);
}
console.log("pi 0.1.0");
`,
  );
  chmodSync(binary, 0o755);
  return dir;
};

/** `env` with `dir` first on PATH. */
const withPath = (dir: string, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv => ({
  ...env,
  PATH: [dir, env.PATH ?? ""]
    .filter((entry) => entry !== "")
    .join(path.delimiter),
});

/** The flags that check the host, with a provider that needs nothing. */
const HOST_ONLY = [
  "--host-only",
  "--agent",
  "claude-code",
  "--sandbox",
  "no-sandbox",
];

// Every case starts the CLI through tsx, and Windows CI instruments the
// subprocess for coverage, so the default 5s is tight there.
const CLI_TIMEOUT = 20_000;

describe("kiln doctor --help", { timeout: CLI_TIMEOUT }, () => {
  it("documents its flags", async () => {
    const result = await doctor(["--help"], ROOT);

    expect(result.output).toContain("--host-only");
    expect(result.output).toContain("--agent");
    expect(result.output).toContain("--model");
    expect(result.output).toContain("--sandbox");
  });
});

describe("kiln doctor", { timeout: CLI_TIMEOUT }, () => {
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

  it("keeps an unknown agent as a name, so the doctor can report it", async () => {
    const dir = project({});

    const result = await doctor(["--host-only", "--agent", "nonexistent"], dir);

    expect(result.output).toContain("nonexistent");
  });

  it("resolves a model against the host's pi catalog", async () => {
    const dir = project({
      config: JSON.stringify({
        agent: "pi",
        model: "tokenharbor/deepseek-v4.1-flash",
      }),
      env: "TOKENHARBOR_API_KEY=secret\n",
    });

    const result = await doctor(["--host-only"], dir, {
      ...process.env,
      PI_CODING_AGENT_DIR: piCatalog(["deepseek-v4.1-flash"]),
      TOKENHARBOR_API_KEY: "secret",
    });

    expect(result.output).toContain("is in");
    expect(result.output).toContain("1 provider");
  });

  it("warns when the model isn't in the host's pi catalog", async () => {
    const dir = project({
      config: JSON.stringify({ agent: "pi", model: "tokenharbor/other-model" }),
      env: "TOKENHARBOR_API_KEY=secret\n",
    });

    const result = await doctor(["--host-only"], dir, {
      ...process.env,
      PI_CODING_AGENT_DIR: piCatalog(["deepseek-v4.1-flash"]),
      TOKENHARBOR_API_KEY: "secret",
    });

    expect(result.output).toContain("isn't in");
  });

  it("warns about a declared var that carries no value", async () => {
    const dir = project({
      config: JSON.stringify({ agent: "codex" }),
      env: "CODEX_API_KEY=\n",
    });

    const result = await doctor(["--host-only"], dir);

    expect(result.output).toContain("declared env vars");
    expect(result.output).toContain("CODEX_API_KEY");
  });

  it.skipIf(process.platform === "win32")(
    "reads pi's own credential answer",
    async () => {
      const dir = project({
        config: JSON.stringify({
          agent: "pi",
          model: "tokenharbor/deepseek-v4.1-flash",
        }),
        env: "TOKENHARBOR_API_KEY=secret\n",
      });
      const bin = fakePi(
        JSON.stringify({
          status: "not_ready",
          provider: "tokenharbor",
          reason: "credentials_not_configured",
        }),
      );

      const result = await doctor(["--host-only"], dir, {
        ...withPath(bin, process.env),
        PI_CODING_AGENT_DIR: piCatalog(["deepseek-v4.1-flash"]),
        TOKENHARBOR_API_KEY: "secret",
      });

      expect(result.output).toContain("pi has no credential for");
    },
  );

  it.skipIf(process.platform === "win32")(
    "warns, and keeps checking, when the pi provisioner can't prepare the sandbox",
    async () => {
      const dir = project({
        config: JSON.stringify({
          agent: "pi",
          model: "tokenharbor/deepseek-v4.1-flash",
        }),
        env: "TOKENHARBOR_API_KEY=secret\n",
      });
      // A private home for the started sandbox, so the provisioner's copy
      // never touches the machine running the test.
      const home = mkdtempSync(path.join(tmpdir(), "e2e-pi-home-"));
      onTestFinished(() => {
        rmSync(home, { recursive: true, force: true });
      });

      // `no-sandbox` has no `copyIn`, so the pi provisioner fails to carry the
      // catalog in. The doctor must warn and name the cause, not hide it.
      const result = await doctor(["--sandbox", "no-sandbox"], dir, {
        ...process.env,
        HOME: home,
        PI_CODING_AGENT_DIR: piCatalog(["deepseek-v4.1-flash"]),
        TOKENHARBOR_API_KEY: "secret",
      });

      expect(result.output).toContain("sandbox provisioning");
      expect(result.output).toContain("provisioner failed");
      // The doctor kept going: the catalog check still runs, so its failure
      // isn't mistaken for the provisioner never having prepared the sandbox.
      expect(result.output).toContain("pi catalog in the sandbox");
    },
  );
});
