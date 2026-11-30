/**
 * The Dockerfile sections a project's toolchains need.
 *
 * An image-based sandbox has no host toolchain: the image installs the
 * language tools the project's manifests name, and pre-bakes the
 * dependencies the manifests pin, so an install inside the sandbox reuses
 * what the image already downloaded instead of fetching it again.
 *
 * Provider-agnostic and side-effect free: it turns what the project has into
 * Dockerfile text.
 */

import { Effect } from "effect";
import { detectProjectToolchainNeeds } from "./projectToolchain.js";
import type {
  ProjectPackageManager,
  ProjectToolchain,
} from "./projectToolchain.js";

/** The package-cache setting a scaffolded project's config carries. */
export type { PackageCacheSetting } from "./packageCaches.js";

/** The Dockerfile sections a project needs: one for root, one for the agent. */
export interface DockerfileToolchains {
  /**
   * The section the image runs as root: the system packages the toolchains
   * need.
   */
  readonly root: string;
  /**
   * The section the image runs as the agent user: the toolchain it installs
   * into its own home, and the dependencies it pre-bakes.
   */
  readonly agent: string;
}

/** The system packages each toolchain needs, installed as root. */
const SYSTEM_PACKAGES: Record<ProjectToolchain, readonly string[]> = {
  node: [],
  python: ["python3", "python3-pip", "python3-venv"],
  rust: [],
  go: ["golang-go"],
  java: ["default-jdk"],
};

/** The lockfile each JavaScript package manager writes. */
const LOCKFILES: Record<ProjectPackageManager, readonly string[]> = {
  npm: ["package-lock.json"],
  pnpm: ["pnpm-lock.yaml"],
  yarn: ["yarn.lock"],
  bun: ["bun.lock", "bun.lockb"],
};

/** The install command each JavaScript package manager runs. */
const INSTALL_COMMANDS: Record<ProjectPackageManager, string> = {
  npm: "npm ci",
  pnpm: "pnpm install --frozen-lockfile",
  yarn: "yarn install --frozen-lockfile",
  bun: "bun install --frozen-lockfile",
};

/** The line that puts a package manager on the PATH. */
const PACKAGE_MANAGER_SETUP: Record<ProjectPackageManager, string> = {
  npm: "",
  pnpm: "RUN corepack enable",
  yarn: "RUN corepack enable",
  bun: "RUN npm install -g bun",
};

/** The files copied into the image to pre-bake a dependency set. */
const preBakeFiles = (
  toolchain: ProjectToolchain,
  packageManager: ProjectPackageManager,
  files: readonly string[],
): readonly string[] => {
  switch (toolchain) {
    case "node": {
      const lockfile = LOCKFILES[packageManager].find((file) =>
        files.includes(file),
      );
      return lockfile === undefined
        ? ["package.json"]
        : ["package.json", lockfile];
    }
    case "python": {
      return files.includes("requirements.txt") ? ["requirements.txt"] : [];
    }
    case "rust": {
      return files.includes("Cargo.toml") ? ["Cargo.toml"] : [];
    }
    case "go": {
      return files.includes("go.mod") ? ["go.mod"] : [];
    }
    case "java": {
      return [];
    }
  }
};

/** The command that pre-bakes a dependency set. */
const preBakeCommand = (
  toolchain: ProjectToolchain,
  packageManager: ProjectPackageManager,
  files: readonly string[],
): string | undefined => {
  switch (toolchain) {
    case "node": {
      const lockfile = LOCKFILES[packageManager].find((file) =>
        files.includes(file),
      );
      // `npm ci` needs the lockfile; without one, `npm install` resolves it.
      return packageManager === "npm" && lockfile === undefined
        ? "npm install"
        : INSTALL_COMMANDS[packageManager];
    }
    case "python": {
      return files.includes("requirements.txt")
        ? "pip install --no-cache-dir -r requirements.txt"
        : undefined;
    }
    case "rust": {
      return files.includes("Cargo.toml") ? "cargo fetch" : undefined;
    }
    case "go": {
      return files.includes("go.mod") ? "go mod download" : undefined;
    }
    case "java": {
      return undefined;
    }
  }
};

/** The system packages a project needs, as one apt-get line. */
const systemPackageSection = (packages: readonly string[]): string =>
  packages.length === 0
    ? ""
    : [
        "# The toolchains this project uses (from its manifests).",
        "RUN apt-get update && apt-get install -y \\",
        ...packages.map((name) => `  ${name} \\`),
        "  && rm -rf /var/lib/apt/lists/*",
      ].join("\n");

/** The toolchain setup lines that install tools into the agent's environment. */
const agentSetupSection = (
  toolchains: readonly ProjectToolchain[],
  packageManager: ProjectPackageManager,
  files: readonly string[],
): string[] => {
  const agent: string[] = [];
  if (toolchains.includes("rust")) {
    agent.push(
      [
        "# Rust, installed into the agent's home so the toolchain resolves.",
        'RUN curl --proto "=https" --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal',
        'ENV PATH="/home/agent/.cargo/bin:$PATH"',
      ].join("\n"),
    );
  }
  if (toolchains.includes("node")) {
    const setup = PACKAGE_MANAGER_SETUP[packageManager];
    if (setup !== "") {
      agent.push(
        [
          `# ${packageManager}, the package manager this project uses.`,
          setup,
        ].join("\n"),
      );
    }
  }
  if (toolchains.includes("python") && files.includes("requirements.txt")) {
    agent.push(
      [
        "# Python, in a virtualenv so the project's dependencies are importable.",
        "RUN python3 -m venv /home/agent/.venv",
        'ENV PATH="/home/agent/.venv/bin:$PATH"',
      ].join("\n"),
    );
  }
  return agent;
};

/** The pre-baked dependency lines, one per toolchain that has a step. */
const preBakeSection = (
  toolchains: readonly ProjectToolchain[],
  packageManager: ProjectPackageManager,
  files: readonly string[],
): string[] => {
  const agent: string[] = [];
  for (const toolchain of toolchains) {
    const copied = preBakeFiles(toolchain, packageManager, files);
    const command = preBakeCommand(toolchain, packageManager, files);
    if (copied.length === 0 || command === undefined) {
      continue;
    }
    agent.push(
      [
        `# Pre-baked ${toolchain} dependencies, so an install inside the sandbox`,
        "# reuses what the image already downloaded.",
        `COPY --chown=agent:agent ${copied.join(" ")} ./`,
        `RUN ${command}`,
      ].join("\n"),
    );
  }
  return agent;
};

/**
 * The Dockerfile sections for a project: the system packages its toolchains
 * need, and the toolchain setup and pre-baked dependencies that follow.
 *
 * `files` are the manifest and lockfile names the project has, so a
 * pre-bake step only appears when the file it copies exists.
 */
export const projectDockerfileToolchains = (args: {
  /** The language toolchains the project's manifests name. */
  readonly toolchains: readonly ProjectToolchain[];
  /** The JavaScript package manager the project uses. */
  readonly packageManager: ProjectPackageManager;
  /** The manifest and lockfile names present in the project. */
  readonly files: readonly string[];
}): DockerfileToolchains => {
  const { toolchains, packageManager, files } = args;
  const root = systemPackageSection(
    toolchains.flatMap((toolchain) => SYSTEM_PACKAGES[toolchain]),
  );
  const agent = [
    ...agentSetupSection(toolchains, packageManager, files),
    ...preBakeSection(toolchains, packageManager, files),
  ];
  return { root, agent: agent.join("\n\n") };
};

/**
 * The Dockerfile sections for the project at `repoDir`: the toolchain needs
 * detected from its manifests, turned into {@link projectDockerfileToolchains}.
 * The scaffold's one call site, so it needs only this module.
 */
export const projectDockerfileSections = (
  repoDir: string,
): Effect.Effect<DockerfileToolchains> =>
  Effect.map(detectProjectToolchainNeeds(repoDir), (needs) =>
    projectDockerfileToolchains({
      toolchains: needs.toolchains,
      packageManager: needs.packageManager,
      files: needs.files,
    }),
  );
