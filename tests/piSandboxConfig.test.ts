import { exec, spawn } from "node:child_process";
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { describe, expect, it, vi } from "vitest";
import {
  createBindMountSandboxProvider,
  createSandbox,
  pi,
} from "@ai-hero/sandcastle";

// A sandbox gets a private home, so pi inside it starts with none of the
// host's configuration: a model the host knows through its own pi catalog
// would be missing. These tests pin that the catalog reaches the sandbox, and
// that the credential it names reaches the agent through `.sandcastle/.env`.

const MODEL = "tokenharbor/deepseek-v4.1-flash";
const API_KEY_VAR = "TOKENHARBOR_API_KEY";
const API_KEY = "thk_test_key";

// The fake pi is a POSIX shell script run through `sh`, and the bind-mount
// provider stands in for bwrap; Windows has neither, and its native sandbox
// is no-sandbox. The catalog logic runs on the Linux and macOS jobs.
const isWindows = process.platform === "win32";

const CATALOG = {
  providers: {
    tokenharbor: {
      baseUrl: "https://tokenharbor.example/v1",
      apiKey: `$${API_KEY_VAR}`,
      api: "openai-completions",
      models: [{ id: "deepseek-v4.1-flash", name: "deepseek-v4.1-flash" }],
    },
  },
};

/**
 * A fake `pi` that reports what the sandbox gave it: the credential its
 * catalog names, and the catalog itself.
 */
const FAKE_PI = `#!/bin/sh
cat > /dev/null
catalog="$(cat "$HOME/.pi/agent/models.json" 2>/dev/null | tr -d '\\n ')"
printf '{"type":"agent_end","messages":[{"role":"assistant","content":[{"type":"text","text":"key=%s catalog=%s"}]}]}\\n' "$TOKENHARBOR_API_KEY" "$catalog"
`;

/** Run a command; rejects on a non-zero exit, as `promisify(exec)` does. */
const execAsync = async (
  command: string,
  options: { cwd: string },
): Promise<{ stdout: string; stderr: string }> =>
  new Promise((resolve, reject) => {
    exec(command, options, (error, stdout, stderr) => {
      if (error) {
        reject(error);
        return;
      }
      resolve({ stdout, stderr });
    });
  });

/**
 * A bind-mount provider whose sandbox home is a private host directory, like
 * bwrap's: the agent's `HOME` is there, and a file copied in lands there.
 */
const privateHomeProvider = (binDir: string, sandboxHome: string) =>
  createBindMountSandboxProvider({
    name: "private-home",
    sandboxHomedir: sandboxHome,
    create: async (opts) => ({
      worktreePath: opts.worktreePath,
      sandboxHomedir: sandboxHome,
      exec: async (command, execOpts) =>
        new Promise((resolve, reject) => {
          const proc = spawn("sh", ["-c", command], {
            cwd: execOpts?.cwd ?? opts.worktreePath,
            env: {
              ...opts.env,
              PATH: `${binDir}:${process.env.PATH}`,
              HOME: sandboxHome,
            },
            stdio: ["pipe", "pipe", "pipe"],
          });
          let stdout = "";
          let stderr = "";
          proc.stdout.on("data", (chunk: Buffer) => {
            stdout += chunk.toString();
          });
          proc.stderr.on("data", (chunk: Buffer) => {
            stderr += chunk.toString();
          });
          proc.stdin.end();
          createInterface({ input: proc.stdout }).on("line", (line) => {
            execOpts?.onLine?.(line);
          });
          proc.on("error", reject);
          proc.on("close", (code) => {
            resolve({ stdout, stderr, exitCode: code ?? 0 });
          });
        }),
      copyFileIn: async (hostPath, sandboxPath) => {
        await mkdir(dirname(sandboxPath), { recursive: true });
        await copyFile(hostPath, sandboxPath);
      },
      copyFileOut: async () => {},
      close: async () => {},
    }),
  });

const setup = async (options: { readonly catalog?: unknown } = {}) => {
  const root = await mkdtemp(join(tmpdir(), "pi-sandbox-config-"));
  const hostDir = join(root, "repo");
  const binDir = join(root, "bin");
  const sandboxHome = join(root, "home");
  const piConfigDir = join(root, "pi-config");
  await mkdir(hostDir);
  await mkdir(binDir);
  await mkdir(sandboxHome);
  await mkdir(piConfigDir);
  await mkdir(join(hostDir, ".sandcastle"));
  await execAsync("git init -b main", { cwd: hostDir });
  await execAsync('git config user.email "test@example.com"', { cwd: hostDir });
  await execAsync('git config user.name "Test"', { cwd: hostDir });
  await writeFile(join(hostDir, "init.txt"), "init");
  await execAsync("git add init.txt && git commit -m init", { cwd: hostDir });
  // The provider's key, declared the way a project's credentials are.
  await writeFile(
    join(hostDir, ".sandcastle", ".env"),
    `${API_KEY_VAR}=${API_KEY}\n`,
  );

  const fakePi = join(binDir, "pi");
  await writeFile(fakePi, FAKE_PI);
  await chmod(fakePi, 0o755);

  if (options.catalog !== undefined) {
    await writeFile(
      join(piConfigDir, "models.json"),
      JSON.stringify(options.catalog),
    );
  }

  return { root, hostDir, binDir, sandboxHome, piConfigDir };
};

/** Run the agent with the pi provider and return what it reported. */
const runPi = async (
  setupResult: Awaited<ReturnType<typeof setup>>,
  branch: string,
) => {
  const sandbox = await createSandbox({
    branch,
    cwd: setupResult.hostDir,
    sandbox: privateHomeProvider(setupResult.binDir, setupResult.sandboxHome),
  });
  try {
    const result = await sandbox.run({
      agent: pi(MODEL),
      prompt: "go",
      logging: { type: "file", path: join(setupResult.root, "run.log") },
    });
    return result.stdout;
  } finally {
    await sandbox.close();
  }
};

/** Point pi at a host config dir, so the developer's own pi setup is out of it. */
const withHostPiConfig = async <T>(
  piConfigDir: string,
  run: () => Promise<T>,
): Promise<T> => {
  vi.stubEnv("PI_CODING_AGENT_DIR", piConfigDir);
  try {
    return await run();
  } finally {
    vi.unstubAllEnvs();
  }
};

describe.skipIf(isWindows)("pi's model catalog in a sandbox", () => {
  it("reaches the agent with the credential it names", async () => {
    const setupResult = await setup({ catalog: CATALOG });
    try {
      const stdout = await withHostPiConfig(setupResult.piConfigDir, async () =>
        runPi(setupResult, "pi-catalog"),
      );

      // The credential the catalog names reaches the agent.
      expect(stdout).toContain(`key=${API_KEY}`);
      // The catalog is in the sandbox, in pi's own config dir.
      expect(stdout).toContain("tokenharbor");
    } finally {
      await rm(setupResult.root, { recursive: true, force: true });
    }
  });

  it("is copied into the sandbox's pi config dir", async () => {
    const setupResult = await setup({ catalog: CATALOG });
    try {
      await withHostPiConfig(setupResult.piConfigDir, async () =>
        runPi(setupResult, "pi-catalog-file"),
      );

      const copied = await readFile(
        join(setupResult.sandboxHome, ".pi", "agent", "models.json"),
        "utf8",
      );
      expect(JSON.parse(copied)).toStrictEqual(CATALOG);
    } finally {
      await rm(setupResult.root, { recursive: true, force: true });
    }
  });

  it("is left out when the host has no pi catalog", async () => {
    const setupResult = await setup();
    try {
      const stdout = await withHostPiConfig(setupResult.piConfigDir, async () =>
        runPi(setupResult, "pi-no-catalog"),
      );

      expect(stdout).not.toContain("tokenharbor");
    } finally {
      await rm(setupResult.root, { recursive: true, force: true });
    }
  });
});
