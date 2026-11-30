import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defaultSandboxProvider } from "@ai-hero/sandcastle";
import { createTempGitRepo, runCli } from "./helpers/runCli.js";

// `init` has no library API, so these tests drive the real `sandcastle` CLI,
// run from source in a subprocess, with no TTY: every choice comes from a flag.

const hasJj = (process.env.PATH ?? "")
  .split(delimiter)
  .some((dir) => existsSync(join(dir, "jj")));

const isJsonObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const jsonObject = (value: unknown): Record<string, unknown> => {
  if (!isJsonObject(value)) {
    throw new TypeError("expected a JSON object");
  }
  return value;
};

const nativeInitFlags = [
  "--sandbox",
  "bwrap",
  "--agent",
  "claude-code",
  "--issue-tracker",
  "github-issues",
  "--create-label",
  "false",
  "--template",
  "blank",
] as const;

describe("sandcastle init (non-interactive)", () => {
  let repo: { readonly dir: string; readonly cleanup: () => void };

  beforeEach(() => {
    repo = createTempGitRepo();
  });

  afterEach(() => {
    repo.cleanup();
  });

  it("scaffolds the main file and Dockerfile for --sandbox docker", async () => {
    const result = await runCli(
      [
        "init",
        "--sandbox",
        "docker",
        "--agent",
        "claude-code",
        "--issue-tracker",
        "github-issues",
        "--create-label",
        "false",
        "--template",
        "blank",
        "--build-image",
        "false",
      ],
      { cwd: repo.dir },
    );

    expect(result).toMatchObject({ exitCode: 0 });
    expect(existsSync(join(repo.dir, ".sandcastle", "main.mts"))).toBe(true);
    expect(existsSync(join(repo.dir, ".sandcastle", "Dockerfile"))).toBe(true);
  }, 60_000);

  // A native provider runs the host's own toolchain, so init scaffolds no
  // image: no Dockerfile, no build-image prompt, no build-image next step.
  // The scaffolded text is the same on every OS, so seatbelt runs here too.
  it.each(["bwrap", "seatbelt"])(
    "scaffolds a main file importing %s, with no image",
    async (provider) => {
      const result = await runCli(
        [
          "init",
          "--sandbox",
          provider,
          "--agent",
          "claude-code",
          "--issue-tracker",
          "github-issues",
          "--create-label",
          "false",
          "--template",
          "blank",
        ],
        { cwd: repo.dir },
      );

      expect(result).toMatchObject({ exitCode: 0 });
      const main = readFileSync(
        join(repo.dir, ".sandcastle", "main.mts"),
        "utf8",
      );
      expect(main).toContain(
        `import { ${provider} } from "@ai-hero/sandcastle/sandboxes/${provider}";`,
      );
      expect(main).not.toMatch(/\bdocker\b/u);
      expect(existsSync(join(repo.dir, ".sandcastle", "Dockerfile"))).toBe(
        false,
      );
      expect(existsSync(join(repo.dir, ".sandcastle", "Containerfile"))).toBe(
        false,
      );
      expect(`${result.stdout}${result.stderr}`).not.toMatch(/build-image/iu);
    },
    60_000,
  );

  describe("host checks for a native provider", () => {
    // A PATH with nothing on it: no sandbox tool, no agent CLI.
    let emptyPath: string;

    beforeEach(() => {
      emptyPath = mkdtempSync(join(tmpdir(), "e2e-empty-path-"));
    });

    afterEach(() => {
      rmSync(emptyPath, { recursive: true, force: true });
    });

    const initNative = async (
      provider: string,
      agent = "claude-code",
    ): Promise<Awaited<ReturnType<typeof runCli>>> =>
      runCli(
        [
          "init",
          "--sandbox",
          provider,
          "--agent",
          agent,
          "--issue-tracker",
          "github-issues",
          "--create-label",
          "false",
          "--template",
          "blank",
        ],
        { cwd: repo.dir, path: emptyPath },
      );

    // The install command is read from the distro, so this is Linux only.
    it.runIf(process.platform === "linux")(
      "warns with Bubblewrap's install command when bwrap isn't on PATH, and still writes the files",
      async () => {
        const result = await initNative("bwrap");

        expect(result).toMatchObject({ exitCode: 0 });
        expect(`${result.stdout}${result.stderr}`).toMatch(
          /sudo [a-z]+ (?<verb>install|-S|add) bubblewrap/u,
        );
        expect(existsSync(join(repo.dir, ".sandcastle", "main.mts"))).toBe(
          true,
        );
      },
      60_000,
    );

    // The agent CLI check reads only PATH, so it runs on every OS.
    it.each([
      ["claude-code", "curl -fsSL https://claude.ai/install.sh | bash"],
      ["codex", "npm install -g @openai/codex"],
    ])(
      "warns with the install command when the %s CLI isn't on PATH, and still writes the files",
      async (agent, installCommand) => {
        const result = await initNative("bwrap", agent);

        expect(result).toMatchObject({ exitCode: 0 });
        expect(`${result.stdout}${result.stderr}`).toContain(installCommand);
        expect(existsSync(join(repo.dir, ".sandcastle", "main.mts"))).toBe(
          true,
        );
      },
      60_000,
    );

    it.skipIf(process.platform === "win32")(
      "doesn't warn about an agent CLI that is on PATH",
      async () => {
        const claude = join(emptyPath, "claude");
        writeFileSync(claude, "#!/bin/sh\n");
        chmodSync(claude, 0o755);

        const result = await initNative("bwrap");

        expect(result).toMatchObject({ exitCode: 0 });
        expect(`${result.stdout}${result.stderr}`).not.toContain(
          "claude.ai/install.sh",
        );
      },
      60_000,
    );
  });

  it.each([
    ["bwrap", "blank"],
    ["seatbelt", "simple-loop"],
  ])(
    "tells a %s user (%s template) to put GH_TOKEN in the Sandcastle env file",
    async (provider, template) => {
      const result = await runCli(
        [
          "init",
          "--sandbox",
          provider,
          "--agent",
          "claude-code",
          "--issue-tracker",
          "github-issues",
          "--create-label",
          "false",
          "--template",
          template,
        ],
        { cwd: repo.dir },
      );

      expect(result).toMatchObject({ exitCode: 0 });
      expect(`${result.stdout}${result.stderr}`).toMatch(
        /GH_TOKEN[^\n]*\.sandcastle\/\.env/u,
      );
    },
    60_000,
  );

  it("doesn't add the GH_TOKEN step for --sandbox docker", async () => {
    const result = await runCli(
      [
        "init",
        "--sandbox",
        "docker",
        "--agent",
        "claude-code",
        "--issue-tracker",
        "github-issues",
        "--create-label",
        "false",
        "--template",
        "blank",
        "--build-image",
        "false",
      ],
      { cwd: repo.dir },
    );

    expect(result).toMatchObject({ exitCode: 0 });
    expect(`${result.stdout}${result.stderr}`).not.toContain("GH_TOKEN");
  }, 60_000);

  describe("beads", () => {
    const initBeads = async (
      provider: string,
    ): Promise<Awaited<ReturnType<typeof runCli>>> =>
      runCli(
        [
          "init",
          "--sandbox",
          provider,
          "--agent",
          "claude-code",
          "--issue-tracker",
          "beads",
          "--template",
          "blank",
          "--build-image",
          "false",
        ],
        { cwd: repo.dir },
      );

    /**
     * The scaffolded `sandboxOptions`, evaluated as the main file would be
     * when run from `cwd`. The declaration is plain JavaScript.
     */
    const scaffoldedSandboxOptions = (main: string, cwd: string): unknown => {
      const declaration = /^const sandboxOptions = \{$[\s\S]*?^\};$/mu.exec(
        main,
      )?.[0];
      expect(declaration).toBeDefined();
      const prelude = main.slice(0, main.indexOf(declaration ?? ""));
      const helpers = prelude
        .split("\n")
        .filter((line) => line.startsWith("const "))
        .join("\n");
      // Evaluated in its own context; the clone gives plain objects of this realm.
      const options: unknown = runInNewContext(
        `${helpers}\n${declaration ?? ""}\nsandboxOptions;`,
        { process: { cwd: () => cwd } },
      );
      return structuredClone(options);
    };

    // Native providers run on POSIX hosts only, where the scaffold's paths use `/`.
    it.skipIf(process.platform === "win32").each(["bwrap", "seatbelt"])(
      "scaffolds an identity mount of .beads/ and a matching BEADS_DIR for %s, with no bd version warning",
      async (provider) => {
        const result = await initBeads(provider);

        expect(result).toMatchObject({ exitCode: 0 });
        expect(`${result.stdout}${result.stderr}`).not.toMatch(/\bbd\b/u);
        const main = readFileSync(
          join(repo.dir, ".sandcastle", "main.mts"),
          "utf8",
        );
        expect(main).toContain(`${provider}(sandboxOptions)`);
        const beadsDir = join(repo.dir, ".beads");
        expect(scaffoldedSandboxOptions(main, repo.dir)).toStrictEqual({
          packageCaches: true,
          mounts: [{ hostPath: beadsDir, sandboxPath: beadsDir }],
          env: { BEADS_DIR: beadsDir },
        });
      },
      60_000,
    );

    it("keeps the Docker beads mount at /home/agent/host-beads", async () => {
      const result = await initBeads("docker");

      expect(result).toMatchObject({ exitCode: 0 });
      const main = readFileSync(
        join(repo.dir, ".sandcastle", "main.mts"),
        "utf8",
      );
      expect(main).toContain("docker(sandboxOptions)");
      expect(scaffoldedSandboxOptions(main, repo.dir)).toStrictEqual({
        packageCaches: true,
        mounts: [{ hostPath: ".beads", sandboxPath: "/home/agent/host-beads" }],
        env: { BEADS_DIR: "/home/agent/host-beads" },
      });
    }, 60_000);
  });

  it("initializes the directory passed as the positional argument", async () => {
    const target = mkdtempSync(join(tmpdir(), "e2e-init-target-"));
    try {
      const result = await runCli(
        ["init", ...nativeInitFlags, "--vcs", "git", target],
        { cwd: repo.dir },
      );

      expect(result).toMatchObject({ exitCode: 0 });
      expect(existsSync(join(target, ".sandcastle", "config.json"))).toBe(true);
      expect(existsSync(join(target, ".git"))).toBe(true);
      expect(existsSync(join(repo.dir, ".sandcastle"))).toBe(false);
    } finally {
      rmSync(target, { recursive: true, force: true });
    }
  }, 60_000);

  it("updates an existing scaffold with no flags and keeps user changes", async () => {
    const first = await runCli(
      [
        "init",
        "--sandbox",
        "docker",
        "--agent",
        "claude-code",
        "--issue-tracker",
        "github-issues",
        "--create-label",
        "false",
        "--template",
        "blank",
        "--build-image",
        "false",
      ],
      { cwd: repo.dir },
    );
    expect(first).toMatchObject({ exitCode: 0 });

    const mainPath = join(repo.dir, ".sandcastle", "main.mts");
    const editedMain = `${readFileSync(mainPath, "utf8")}\n// custom\n`;
    writeFileSync(mainPath, editedMain);
    const configPath = join(repo.dir, ".sandcastle", "config.json");
    const oldConfig = jsonObject(JSON.parse(readFileSync(configPath, "utf8")));
    delete oldConfig.vcs;
    delete oldConfig.reviewAgent;
    writeFileSync(configPath, `${JSON.stringify(oldConfig, null, 2)}\n`);
    rmSync(join(repo.dir, ".sandcastle", "prompt.md"));

    const second = await runCli(["init"], { cwd: repo.dir });

    expect(second).toMatchObject({ exitCode: 0 });
    expect(readFileSync(mainPath, "utf8")).toBe(editedMain);
    expect(existsSync(join(repo.dir, ".sandcastle", "prompt.md"))).toBe(true);
    expect(JSON.parse(readFileSync(configPath, "utf8"))).toMatchObject({
      ...oldConfig,
      vcs: "git",
      reviewAgent: "pr-agent",
    });
  }, 60_000);

  it.skipIf(!hasJj)(
    "defaults to a colocated jj repo when the folder has no repo",
    async () => {
      const target = mkdtempSync(join(tmpdir(), "e2e-init-jj-"));
      try {
        const result = await runCli(["init", ...nativeInitFlags], {
          cwd: target,
        });

        expect(result).toMatchObject({ exitCode: 0 });
        expect(existsSync(join(target, ".jj"))).toBe(true);
        expect(existsSync(join(target, ".git"))).toBe(true);
        expect(
          JSON.parse(
            readFileSync(join(target, ".sandcastle", "config.json"), "utf8"),
          ),
        ).toMatchObject({ vcs: "jj" });
      } finally {
        rmSync(target, { recursive: true, force: true });
      }
    },
    60_000,
  );

  it("refuses to orchestrate before the project is initialized", async () => {
    writeFileSync(join(repo.dir, "task.md"), "# Do the thing\n");

    const result = await runCli(["orchestrate", "task.md"], {
      cwd: repo.dir,
    });

    expect(result.exitCode).not.toBe(0);
    expect(`${result.stdout}${result.stderr}`).toContain("kiln init");
    expect(existsSync(join(repo.dir, ".sandcastle"))).toBe(false);
  }, 60_000);

  it("uses the host's default provider when no TTY and no --sandbox are given", async () => {
    const result = await runCli(
      [
        "init",
        "--agent",
        "claude-code",
        "--issue-tracker",
        "github-issues",
        "--create-label",
        "false",
        "--template",
        "blank",
        "--build-image",
        "false",
      ],
      { cwd: repo.dir },
    );

    expect(result).toMatchObject({ exitCode: 0 });
    expect(
      JSON.parse(
        readFileSync(join(repo.dir, ".sandcastle", "config.json"), "utf8"),
      ),
    ).toMatchObject({ sandboxProvider: defaultSandboxProvider() });
  }, 60_000);

  it("installs the project's toolchains and pre-bakes its dependencies in the image", async () => {
    writeFileSync(
      join(repo.dir, "package.json"),
      JSON.stringify({ name: "demo" }),
    );
    writeFileSync(join(repo.dir, "package-lock.json"), "{}\n");

    const result = await runCli(
      [
        "init",
        "--sandbox",
        "docker",
        "--agent",
        "claude-code",
        "--issue-tracker",
        "github-issues",
        "--create-label",
        "false",
        "--template",
        "blank",
        "--build-image",
        "false",
      ],
      { cwd: repo.dir },
    );

    expect(result).toMatchObject({ exitCode: 0 });
    const dockerfile = readFileSync(
      join(repo.dir, ".sandcastle", "Dockerfile"),
      "utf8",
    );
    expect(dockerfile).toContain(
      "COPY --chown=agent:agent package.json package-lock.json ./",
    );
    expect(dockerfile).toContain("RUN npm ci");
  }, 60_000);

  it("records the package cache setting, and keeps the one it already has", async () => {
    const first = await runCli(
      [
        "init",
        "--agent",
        "claude-code",
        "--issue-tracker",
        "github-issues",
        "--create-label",
        "false",
        "--template",
        "blank",
        "--build-image",
        "false",
      ],
      { cwd: repo.dir },
    );
    expect(first).toMatchObject({ exitCode: 0 });
    const configPath = join(repo.dir, ".sandcastle", "config.json");
    expect(JSON.parse(readFileSync(configPath, "utf8"))).toMatchObject({
      packageCaches: true,
    });

    // The project turns the caches off; a re-init keeps that choice.
    const configText = readFileSync(configPath, "utf8");
    writeFileSync(
      configPath,
      configText.replace('"packageCaches": true', '"packageCaches": false'),
    );
    const second = await runCli(["init"], { cwd: repo.dir });

    expect(second).toMatchObject({ exitCode: 0 });
    expect(JSON.parse(readFileSync(configPath, "utf8"))).toMatchObject({
      packageCaches: false,
    });
  }, 60_000);
});
