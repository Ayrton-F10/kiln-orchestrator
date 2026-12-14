import { FileSystem } from "@effect/platform";
import { Config, Effect, Option, Schema } from "effect";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { assertBwrapUsable } from "./bwrapPreflight.js";
import { InitError } from "./errors.js";
import { projectDockerfileSections } from "./projectDockerfile.js";
import type {
  DockerfileToolchains,
  PackageCacheSetting,
} from "./projectDockerfile.js";

import { assertSeatbeltUsable } from "./seatbeltPreflight.js";
import { SANDBOX_REPO_DIR } from "./SandboxFactory.js";
import { detectRepoVcs, ensureRepository } from "./vcs.js";
import type { Vcs } from "./vcs.js";

const GITIGNORE = `.env
logs/
worktrees/
workspaces/
reviews/
dashboard-state.json
dashboard-state.lock
dashboard-state.corrupt-*.json
dashboard-state.backup-*.json
dashboard-ids/
orchestrate-*.md
orchestrate-*.json
`;

/**
 * Filename of the setup prompt scaffolded for the `custom` issue tracker.
 * Both the per-agent `setupCommand` and the in-scaffold sentinels point at it,
 * so it is defined once here.
 */
const SETUP_ISSUE_TRACKER_DOC = "SETUP_ISSUE_TRACKER.md";
const SETUP_ISSUE_TRACKER_PATH = `.sandcastle/${SETUP_ISSUE_TRACKER_DOC}`;

/** Which review engine `kiln orchestrate` uses by default. */
export type ReviewAgent = "builtin" | "pr-agent";

/** The known keys of `.sandcastle/config.json`, plus any newer keys it holds. */
export interface ScaffoldConfig {
  readonly agent?: string;
  readonly model?: string;
  readonly sandboxProvider?: string;
  readonly issueTracker?: string;
  readonly template?: string;
  readonly vcs?: Vcs;
  readonly reviewAgent?: ReviewAgent;
  /**
   * The package caches the project shares with its sandboxes: `true` to
   * detect them from the project's manifests, a list of host paths, or
   * `false` for none.
   */
  readonly packageCaches?: PackageCacheSetting;
  readonly [key: string]: unknown;
}

const CONFIG_FILENAME = "config.json";
const DEFAULT_TEMPLATE = "blank";
const DEFAULT_REVIEW_AGENT: ReviewAgent = "pr-agent";
const configPath = (repoDir: string): string =>
  join(repoDir, ".sandcastle", CONFIG_FILENAME);

export interface TemplateMetadata {
  name: string;
  description: string;
  /**
   * Host-side npm packages the template's `main` file imports directly (e.g.
   * the planner templates import `zod` for their `<plan>` output schema). Init
   * offers to install these with the detected package manager so that
   * `npx tsx .sandcastle/main.ts` doesn't crash with ERR_MODULE_NOT_FOUND.
   */
  dependencies?: readonly string[];
}

const TEMPLATES: TemplateMetadata[] = [
  {
    name: "blank",
    description: "Bare scaffold — write your own prompt and orchestration",
  },
  {
    name: "simple-loop",
    description: "Picks issues one by one and closes them",
  },
  {
    name: "sequential-reviewer",
    description:
      "Implements issues one by one, with a code review step after each",
  },
  {
    name: "parallel-planner",
    description:
      "Plans parallelizable issues, executes on separate branches, merges",
    dependencies: ["zod"],
  },
  {
    name: "parallel-planner-with-review",
    description:
      "Plans parallelizable issues, executes with per-branch review, merges",
    dependencies: ["zod"],
  },
];

export const listTemplates = (): TemplateMetadata[] => TEMPLATES;

/**
 * Host-side npm packages the given template imports directly. Empty when the
 * template name is unknown or the template declares no extra dependencies.
 */
export const getTemplateDependencies = (
  templateName: string,
): readonly string[] =>
  TEMPLATES.find((t) => t.name === templateName)?.dependencies ?? [];

// ---------------------------------------------------------------------------
// Package manager detection (internal — not part of public API)
// ---------------------------------------------------------------------------

const PACKAGE_MANAGERS = ["npm", "pnpm", "yarn", "bun"] as const;

/** A package manager Sandcastle can detect on the host and build install commands for. */
export type PackageManager = (typeof PACKAGE_MANAGERS)[number];

// Lockfiles checked in priority order. bun.lock / bun.lockb are both valid bun
// lockfiles (text vs binary), so both map to bun.
const LOCKFILES: readonly (readonly [string, PackageManager])[] = [
  ["bun.lockb", "bun"],
  ["bun.lock", "bun"],
  ["pnpm-lock.yaml", "pnpm"],
  ["yarn.lock", "yarn"],
  ["package-lock.json", "npm"],
];

const PackageJson = Schema.parseJson(
  Schema.Record({ key: Schema.String, value: Schema.Unknown }),
);

/**
 * The host project's package.json, or None when it is missing, unreadable, or
 * not a JSON object.
 */
const readHostPackageJson = (
  repoDir: string,
): Effect.Effect<
  Option.Option<Record<string, unknown>>,
  never,
  FileSystem.FileSystem
> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pkgPath = join(repoDir, "package.json");
    const exists = yield* fs
      .exists(pkgPath)
      .pipe(Effect.orElseSucceed(() => false));
    if (!exists) {
      return Option.none();
    }
    const content = yield* fs
      .readFileString(pkgPath)
      .pipe(Effect.orElseSucceed(() => ""));
    return Schema.decodeUnknownOption(PackageJson)(content);
  });

/**
 * Detect the host project's package manager. An explicit corepack-style
 * `packageManager` field in package.json wins; otherwise the first matching
 * lockfile decides. Defaults to npm when nothing matches.
 */
export const detectPackageManager = (
  repoDir: string,
): Effect.Effect<PackageManager, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    // A missing or malformed package.json falls through to lockfile detection.
    const pkg = yield* readHostPackageJson(repoDir);
    const field = Option.getOrUndefined(pkg)?.["packageManager"];
    if (typeof field === "string") {
      const [name] = field.split("@");
      const match = PACKAGE_MANAGERS.find((pm) => pm === name);
      if (match) {
        return match;
      }
    }

    for (const [file, pm] of LOCKFILES) {
      const exists = yield* fs
        .exists(join(repoDir, file))
        .pipe(Effect.orElseSucceed(() => false));
      if (exists) {
        return pm;
      }
    }

    return "npm";
  });

/** Build the command that adds a runtime dependency for the given package manager. */
export const addDependencyCommand = (
  packageManager: PackageManager,
  pkg: string,
): string => {
  switch (packageManager) {
    case "pnpm": {
      return `pnpm add ${pkg}`;
    }
    case "yarn": {
      return `yarn add ${pkg}`;
    }
    case "bun": {
      return `bun add ${pkg}`;
    }
    case "npm": {
      return `npm install ${pkg}`;
    }
  }
};

/** Build the command that runs a package.json script for the given package manager. */
const runScriptCommand = (
  packageManager: PackageManager,
  script: string,
): string => `${packageManager} run ${script}`;

/** Build the command that installs all dependencies for the given package manager. */
const installCommand = (packageManager: PackageManager): string =>
  `${packageManager} install`;

/**
 * Whether the host package.json already declares `pkg` in any of its dependency
 * maps. Used so init doesn't offer to install something already present.
 */
export const hostHasDependency = (
  repoDir: string,
  pkg: string,
): Effect.Effect<boolean, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const parsed = yield* readHostPackageJson(repoDir);
    if (Option.isNone(parsed)) {
      return false;
    }
    const depMaps = [
      "dependencies",
      "devDependencies",
      "peerDependencies",
      "optionalDependencies",
    ];
    return depMaps.some((key) => {
      const deps = parsed.value[key];
      return typeof deps === "object" && deps !== null && pkg in deps;
    });
  });

// ---------------------------------------------------------------------------
// Agent registry (internal — not part of public API)
// ---------------------------------------------------------------------------

export interface AgentEntry {
  readonly name: string;
  readonly label: string;
  readonly defaultModel: string;
  readonly factoryImport: string;
  readonly dockerfileTemplate: string;
  /** Lines to include in the generated `.env.example` for this agent's API key. */
  readonly envExample: string;
  /**
   * Copy-pasteable interactive command that feeds the custom-issue-tracker
   * setup prompt to this agent's CLI on the host. Printed in init's next steps
   * when the `custom` issue tracker is selected. Runs on the host (the
   * sandbox image isn't built yet), so the user must have the CLI installed.
   */
  readonly setupCommand: string;
  /**
   * The agent's CLI on the host: the executable a native sandbox provider
   * runs from the host `PATH`, and the command that installs it. Init warns
   * with `install` when a native provider is chosen and `command` is missing.
   */
  readonly hostCli: { readonly command: string; readonly install: string };
  /**
   * The env vars that carry this agent's credential. Any one of them is
   * enough. A credential only reaches a sandbox when the project declares the
   * variable in `.sandcastle/.env`, so `kiln doctor` checks these against the
   * project's declarations.
   */
  readonly credentialEnvVars: readonly string[];
}

const CLAUDE_CODE_DOCKERFILE = `FROM node:22-bookworm

# Install system dependencies
RUN apt-get update && apt-get install -y \\
  git \\
  curl \\
  jq \\
  && rm -rf /var/lib/apt/lists/*

{{ISSUE_TRACKER_TOOLS}}

# Build-args for UID/GID alignment: sandcastle docker build-image
# defaults these to the host user's UID/GID so image-built files
# and bind-mounted files share an owner without runtime chown.
ARG AGENT_UID=1000
ARG AGENT_GID=1000

# Rename the base image's "node" user to "agent" and align UID/GID.
RUN groupmod -o -g $AGENT_GID node && usermod -o -u $AGENT_UID -g $AGENT_GID -d /home/agent -m -l agent node
USER \${AGENT_UID}:\${AGENT_GID}

# Install Claude Code CLI
RUN curl -fsSL https://claude.ai/install.sh | bash

# Add Claude to PATH
ENV PATH="/home/agent/.local/bin:$PATH"

WORKDIR /home/agent

# In worktree sandbox mode, Sandcastle bind-mounts the git worktree at ${SANDBOX_REPO_DIR}
# and overrides the working directory to ${SANDBOX_REPO_DIR} at container start.
# Structure your Dockerfile so that ${SANDBOX_REPO_DIR} can serve as the project root.
ENTRYPOINT ["sleep", "infinity"]
`;

const PI_DOCKERFILE = `FROM node:22-bookworm

# Install system dependencies
RUN apt-get update && apt-get install -y \\
  git \\
  curl \\
  jq \\
  && rm -rf /var/lib/apt/lists/*

{{ISSUE_TRACKER_TOOLS}}

# Build-args for UID/GID alignment: sandcastle docker build-image
# defaults these to the host user's UID/GID so image-built files
# and bind-mounted files share an owner without runtime chown.
ARG AGENT_UID=1000
ARG AGENT_GID=1000

# Rename the base image's "node" user to "agent" and align UID/GID.
RUN groupmod -o -g $AGENT_GID node && usermod -o -u $AGENT_UID -g $AGENT_GID -d /home/agent -m -l agent node

# Install pi coding agent (run as root before USER agent)
RUN npm install -g @earendil-works/pi-coding-agent

USER \${AGENT_UID}:\${AGENT_GID}

WORKDIR /home/agent

# In worktree sandbox mode, Sandcastle bind-mounts the git worktree at ${SANDBOX_REPO_DIR}
# and overrides the working directory to ${SANDBOX_REPO_DIR} at container start.
# Structure your Dockerfile so that ${SANDBOX_REPO_DIR} can serve as the project root.
ENTRYPOINT ["sleep", "infinity"]
`;

const CODEX_DOCKERFILE = `FROM node:22-bookworm

# Install system dependencies
RUN apt-get update && apt-get install -y \\
  git \\
  curl \\
  jq \\
  && rm -rf /var/lib/apt/lists/*

{{ISSUE_TRACKER_TOOLS}}

# Build-args for UID/GID alignment: sandcastle docker build-image
# defaults these to the host user's UID/GID so image-built files
# and bind-mounted files share an owner without runtime chown.
ARG AGENT_UID=1000
ARG AGENT_GID=1000

# Rename the base image's "node" user to "agent" and align UID/GID.
RUN groupmod -o -g $AGENT_GID node && usermod -o -u $AGENT_UID -g $AGENT_GID -d /home/agent -m -l agent node

# Install Codex CLI (run as root before USER agent)
RUN npm install -g @openai/codex

USER \${AGENT_UID}:\${AGENT_GID}

WORKDIR /home/agent

# In worktree sandbox mode, Sandcastle bind-mounts the git worktree at ${SANDBOX_REPO_DIR}
# and overrides the working directory to ${SANDBOX_REPO_DIR} at container start.
# Structure your Dockerfile so that ${SANDBOX_REPO_DIR} can serve as the project root.
ENTRYPOINT ["sleep", "infinity"]
`;

const CURSOR_DOCKERFILE = `FROM node:22-bookworm

# Install system dependencies
RUN apt-get update && apt-get install -y \\
  git \\
  curl \\
  jq \\
  && rm -rf /var/lib/apt/lists/*

{{ISSUE_TRACKER_TOOLS}}

# Build-args for UID/GID alignment: sandcastle docker build-image
# defaults these to the host user's UID/GID so image-built files
# and bind-mounted files share an owner without runtime chown.
ARG AGENT_UID=1000
ARG AGENT_GID=1000

# Rename the base image's "node" user to "agent" and align UID/GID.
RUN groupmod -o -g $AGENT_GID node && usermod -o -u $AGENT_UID -g $AGENT_GID -d /home/agent -m -l agent node
USER \${AGENT_UID}:\${AGENT_GID}

# Install Cursor Agent CLI
RUN curl https://cursor.com/install -fsS | bash

# Add Cursor CLI to PATH
ENV PATH="/home/agent/.local/bin:$PATH"

WORKDIR /home/agent

# In worktree sandbox mode, Sandcastle bind-mounts the git worktree at ${SANDBOX_REPO_DIR}
# and overrides the working directory to ${SANDBOX_REPO_DIR} at container start.
# Structure your Dockerfile so that ${SANDBOX_REPO_DIR} can serve as the project root.
ENTRYPOINT ["sleep", "infinity"]
`;

const OPENCODE_DOCKERFILE = `FROM node:22-bookworm

# Install system dependencies
RUN apt-get update && apt-get install -y \\
  git \\
  curl \\
  jq \\
  && rm -rf /var/lib/apt/lists/*

{{ISSUE_TRACKER_TOOLS}}

# Build-args for UID/GID alignment: sandcastle docker build-image
# defaults these to the host user's UID/GID so image-built files
# and bind-mounted files share an owner without runtime chown.
ARG AGENT_UID=1000
ARG AGENT_GID=1000

# Rename the base image's "node" user to "agent" and align UID/GID.
RUN groupmod -o -g $AGENT_GID node && usermod -o -u $AGENT_UID -g $AGENT_GID -d /home/agent -m -l agent node

# Install OpenCode CLI (run as root before USER agent)
RUN npm install -g opencode-ai@latest

USER \${AGENT_UID}:\${AGENT_GID}

WORKDIR /home/agent

# In worktree sandbox mode, Sandcastle bind-mounts the git worktree at ${SANDBOX_REPO_DIR}
# and overrides the working directory to ${SANDBOX_REPO_DIR} at container start.
# Structure your Dockerfile so that ${SANDBOX_REPO_DIR} can serve as the project root.
ENTRYPOINT ["sleep", "infinity"]
`;

const COPILOT_DOCKERFILE = `FROM node:22-bookworm

# Install system dependencies
RUN apt-get update && apt-get install -y \\
  git \\
  curl \\
  jq \\
  && rm -rf /var/lib/apt/lists/*

{{ISSUE_TRACKER_TOOLS}}

# Build-args for UID/GID alignment: sandcastle docker build-image
# defaults these to the host user's UID/GID so image-built files
# and bind-mounted files share an owner without runtime chown.
ARG AGENT_UID=1000
ARG AGENT_GID=1000

# Rename the base image's "node" user to "agent" and align UID/GID.
RUN groupmod -o -g $AGENT_GID node && usermod -o -u $AGENT_UID -g $AGENT_GID -d /home/agent -m -l agent node

# Install GitHub Copilot CLI (run as root before USER agent)
RUN npm install -g @github/copilot

USER \${AGENT_UID}:\${AGENT_GID}

WORKDIR /home/agent

# In worktree sandbox mode, Sandcastle bind-mounts the git worktree at ${SANDBOX_REPO_DIR}
# and overrides the working directory to ${SANDBOX_REPO_DIR} at container start.
# Structure your Dockerfile so that ${SANDBOX_REPO_DIR} can serve as the project root.
ENTRYPOINT ["sleep", "infinity"]
`;

const AGENT_REGISTRY: AgentEntry[] = [
  {
    name: "claude-code",
    label: "Claude Code",
    defaultModel: "claude-opus-4-8",
    factoryImport: "claudeCode",
    dockerfileTemplate: CLAUDE_CODE_DOCKERFILE,
    envExample: `# Claude Code OAuth token — get one by running \`claude setup-token\` on your host.
# Lets the agent use your Claude subscription instead of an API key.
CLAUDE_CODE_OAUTH_TOKEN=
# Or use an Anthropic API key instead — uncomment and fill in:
# ANTHROPIC_API_KEY=`,
    setupCommand: `claude "$(cat ${SETUP_ISSUE_TRACKER_PATH})"`,
    hostCli: {
      command: "claude",
      install: "curl -fsSL https://claude.ai/install.sh | bash",
    },
    credentialEnvVars: ["CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY"],
  },
  {
    name: "pi",
    label: "Pi",
    defaultModel: "claude-sonnet-4-6",
    factoryImport: "pi",
    dockerfileTemplate: PI_DOCKERFILE,
    envExample: `# Anthropic API key
ANTHROPIC_API_KEY=`,
    setupCommand: `pi "$(cat ${SETUP_ISSUE_TRACKER_PATH})"`,
    hostCli: {
      command: "pi",
      install: "npm install -g @earendil-works/pi-coding-agent",
    },
    credentialEnvVars: ["ANTHROPIC_API_KEY"],
  },
  {
    name: "codex",
    label: "Codex",
    defaultModel: "gpt-5.4",
    factoryImport: "codex",
    dockerfileTemplate: CODEX_DOCKERFILE,
    envExample: `# OpenAI API key from platform.openai.com (\`codex exec\` reads CODEX_API_KEY)
CODEX_API_KEY=`,
    setupCommand: `codex "$(cat ${SETUP_ISSUE_TRACKER_PATH})"`,
    hostCli: {
      command: "codex",
      install: "npm install -g @openai/codex",
    },
    credentialEnvVars: ["CODEX_API_KEY"],
  },
  {
    name: "cursor",
    label: "Cursor",
    defaultModel: "composer-2",
    factoryImport: "cursor",
    dockerfileTemplate: CURSOR_DOCKERFILE,
    envExample: `# Cursor API key (recommended)
# You can also pass --api-key directly to the agent CLI.
CURSOR_API_KEY=`,
    setupCommand: `agent "$(cat ${SETUP_ISSUE_TRACKER_PATH})"`,
    hostCli: {
      command: "agent",
      install: "curl https://cursor.com/install -fsS | bash",
    },
    credentialEnvVars: ["CURSOR_API_KEY"],
  },
  {
    name: "opencode",
    label: "OpenCode",
    defaultModel: "opencode/big-pickle",
    factoryImport: "opencode",
    dockerfileTemplate: OPENCODE_DOCKERFILE,
    envExample: `# OpenCode API key
OPENCODE_API_KEY=`,
    setupCommand: `opencode --prompt "$(cat ${SETUP_ISSUE_TRACKER_PATH})"`,
    hostCli: {
      command: "opencode",
      install: "npm install -g opencode-ai@latest",
    },
    credentialEnvVars: ["OPENCODE_API_KEY"],
  },
  {
    name: "copilot",
    label: "GitHub Copilot CLI",
    defaultModel: "claude-sonnet-4.5",
    factoryImport: "copilot",
    dockerfileTemplate: COPILOT_DOCKERFILE,
    envExample: `# GitHub token with the "Copilot Requests" permission
# (a fine-grained PAT, or any token from \`gh auth login\`).
# Copilot CLI reads COPILOT_GITHUB_TOKEN first, then GH_TOKEN, then GITHUB_TOKEN,
# so this key is used even when GH_TOKEN is set for the issue tracker.
COPILOT_GITHUB_TOKEN=`,
    setupCommand: `copilot -i "$(cat ${SETUP_ISSUE_TRACKER_PATH})"`,
    hostCli: {
      command: "copilot",
      install: "npm install -g @github/copilot",
    },
    credentialEnvVars: ["COPILOT_GITHUB_TOKEN", "GH_TOKEN", "GITHUB_TOKEN"],
  },
];

export const listAgents = (): AgentEntry[] => AGENT_REGISTRY;

/** True when `candidate` is a file (or a symlink to one). */
const isFile = (
  fs: FileSystem.FileSystem,
  candidate: string,
): Effect.Effect<boolean> =>
  fs.stat(candidate).pipe(
    Effect.map((info) => info.type === "File"),
    Effect.orElseSucceed(() => false),
  );

/** True when a file named `command` is in one of the host `PATH` dirs. */
export const isOnHostPath = (
  command: string,
): Effect.Effect<boolean, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathValue = yield* Config.string("PATH").pipe(
      Config.withDefault(""),
      Effect.orElseSucceed(() => ""),
    );
    const pathExt = yield* Config.string("PATHEXT").pipe(
      Config.withDefault(".EXE;.CMD;.BAT"),
      Effect.orElseSucceed(() => ""),
    );
    const extensions =
      process.platform === "win32" ? ["", ...pathExt.split(";")] : [""];
    const candidates = pathValue
      .split(delimiter)
      .filter((dir) => dir !== "")
      .flatMap((dir) => extensions.map((ext) => join(dir, `${command}${ext}`)));
    const found = yield* Effect.all(
      candidates.map((candidate) => isFile(fs, candidate)),
      { concurrency: "unbounded" },
    );
    return found.includes(true);
  });

/**
 * What init warns a native-provider user whose agent CLI isn't on the host
 * `PATH`, or undefined when it is. A native sandbox runs the host's own
 * agent CLI, so without it the first run fails inside the sandbox.
 */
export const agentCliWarning = (
  agent: AgentEntry,
  sandboxProvider: SandboxProviderEntry,
): Effect.Effect<string | undefined, never, FileSystem.FileSystem> =>
  Effect.map(isOnHostPath(agent.hostCli.command), (found) =>
    found
      ? undefined
      : `The ${agent.label} CLI (\`${agent.hostCli.command}\`) isn't on your PATH, and ${sandboxProvider.name}() runs the host's own agent CLI. Install it with: ${agent.hostCli.install}`,
  );

// ---------------------------------------------------------------------------
// Issue tracker registry (internal — not part of public API)
// ---------------------------------------------------------------------------

export interface IssueTrackerEntry {
  readonly name: string;
  readonly label: string;
  readonly templateArgs: {
    readonly LIST_TASKS_COMMAND: string;
    readonly VIEW_TASK_COMMAND: string;
    readonly CLOSE_TASK_COMMAND: string;
    readonly ISSUE_TRACKER_TOOLS: string;
  };
  /** Lines to append to `.env.example` for this issue tracker, or empty string if none needed. */
  readonly envExample: string;
  /**
   * TypeScript source for the properties of a `sandboxOptions` object literal
   * (comment included) that the scaffolded main file passes to every sandbox
   * provider call, or undefined to add none. The scaffold builds one
   * `sandboxOptions` const from these properties and the project's
   * package-cache setting, so a tracker's options and the project's setting
   * share one const. For trackers whose state must reach every sandbox,
   * including worktree sandboxes, which get tracked files only.
   */
  readonly sandboxOptions?: string;
  /**
   * The `sandboxOptions` properties for a native provider, which shows every
   * path at its host path, so mounts must be identity mounts. Falls back to
   * `sandboxOptions` when unset.
   */
  readonly nativeSandboxOptions?: string;
  /**
   * The declarations the native `sandboxOptions` properties need, e.g. the
   * `const beadsDir = ...` its mounts refer to. Written before the
   * `sandboxOptions` const.
   */
  readonly nativeSandboxOptionsPreamble?: string;
}

const GITHUB_CLI_TOOLS = `# Install GitHub CLI
RUN curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg \\
  | dd of=/usr/share/keyrings/githubcli-archive-keyring.gpg \\
  && echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" \\
  | tee /etc/apt/sources.list.d/github-cli.list > /dev/null \\
  && apt-get update && apt-get install -y gh \\
  && rm -rf /var/lib/apt/lists/*`;

// The bd release baked into the beads image. 1.0.4 is the first release whose
// embedded backend lets several bd processes open one database at once (the
// parallel templates' sandboxes plus the host); 1.3.2 is the release this
// scaffold was verified with.
const BEADS_VERSION = "1.3.2";

// Every sandbox, including worktree sandboxes, mounts the host's .beads/ and
// points bd at it, so all phases share the one issue database.
const BEADS_SANDBOX_DIR = "/home/agent/host-beads";
const BEADS_SANDBOX_OPTIONS = `// Beads keeps its database in .beads/, which git ignores, so a worktree
// sandbox never gets it. Mount the host's .beads/ into every sandbox and point
// bd at it, so every phase reads and closes issues in the one shared database.
// Run this file from the repo root (hostPath is relative to the cwd).
mounts: [{ hostPath: ".beads", sandboxPath: "${BEADS_SANDBOX_DIR}" }],
env: { BEADS_DIR: "${BEADS_SANDBOX_DIR}" }`;

// A native sandbox shows every path at its host path, so the host's .beads/
// appears at its own absolute path, and bd (the host's own) is pointed there.
const BEADS_NATIVE_SANDBOX_PREAMBLE = `const beadsDir = \`\${process.cwd()}/.beads\`;`;
const BEADS_NATIVE_SANDBOX_OPTIONS = `// Beads keeps its database in .beads/, which git ignores, so a worktree
// sandbox never gets it. Mount the host's .beads/ into every sandbox, at its
// own path, and point bd at it, so every phase reads and closes issues in the
// one shared database. Run this file from the repo root.
mounts: [{ hostPath: beadsDir, sandboxPath: beadsDir }],
env: { BEADS_DIR: beadsDir }`;

const BEADS_TOOLS = `# Install system dependencies for Beads
RUN apt-get update && apt-get install -y \\
  dpkg-dev \\
  libicu72 \\
  && rm -rf /var/lib/apt/lists/* \\
  && ARCH_DIR=$(dpkg-architecture -qDEB_HOST_MULTIARCH) \\
  && for lib in /usr/lib/$ARCH_DIR/libicu*.so.72; do \\
       ln -s "$lib" "\${lib%.72}.74"; \\
     done

# Pinned bd release. Every sandbox opens your host's beads database (see
# sandboxOptions in main), so keep this equal to the host's \`bd version\`.
ARG BEADS_VERSION=${BEADS_VERSION}
RUN ARCH=$(dpkg --print-architecture) \\
  && BEADS_TARBALL="beads_\${BEADS_VERSION}_linux_\${ARCH}.tar.gz" \\
  && BEADS_URL="https://github.com/gastownhall/beads/releases/download/v\${BEADS_VERSION}" \\
  && cd /tmp \\
  && curl -fsSLO "\${BEADS_URL}/\${BEADS_TARBALL}" \\
  && curl -fsSL "\${BEADS_URL}/checksums.txt" | grep " \${BEADS_TARBALL}$" | sha256sum -c - \\
  && tar -xzf "\${BEADS_TARBALL}" -C /usr/local/bin bd \\
  && rm "\${BEADS_TARBALL}" \\
  && bd version

RUN corepack enable`;

/** `bd version` prints `bd version 1.3.2 (<commit>)`; returns `1.3.2`. */
export const parseBdVersion = (output: string): string | undefined =>
  /\bbd version v?(?<version>\d+\.\d+\.\d+)\b/u.exec(output)?.groups?.version;

const compareVersions = (a: string, b: string): number => {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) {
      return diff;
    }
  }
  return 0;
};

/**
 * What init warns a beads user about the host's bd, or undefined when it
 * matches the image's. Every beads sandbox opens the host's .beads/ with the
 * image's pinned bd. A newer bd migrates the database, after which an older
 * host bd can't create issues (`fk_events_issue`, or "Your bd binary is
 * stale"). init doesn't pin the image to the host's bd instead: the scaffold's
 * BEADS_DIR mount is verified on 1.3.2 only, and bd 1.2.2 with it silently
 * reads an empty database.
 */
export const beadsVersionWarning = (
  hostVersion?: string,
): string | undefined => {
  if (hostVersion === BEADS_VERSION) {
    return undefined;
  }
  const shared = `the image installs bd ${BEADS_VERSION}, and every sandbox opens your .beads/ with it`;
  if (hostVersion === undefined) {
    return `bd isn't on your PATH, and ${shared}. Use bd ${BEADS_VERSION} on the host too, or an older host bd can no longer create issues once a sandbox has opened the database.`;
  }
  if (compareVersions(hostVersion, BEADS_VERSION) < 0) {
    return `Your host runs bd ${hostVersion}, but ${shared}. bd ${BEADS_VERSION} migrates the database, after which host bd ${hostVersion} can no longer create issues in it. Upgrade the host's bd to ${BEADS_VERSION} before you run.`;
  }
  return `Your host runs bd ${hostVersion}, but ${shared}, and an older bd can't safely write a database a newer one has migrated. Set ARG BEADS_VERSION in the Dockerfile to ${hostVersion} and rebuild the image, or use bd ${BEADS_VERSION} on the host.`;
};

// Linear has no official CLI, so the tracker talks to Linear's official
// GraphQL API with curl + jq, both of which every agent image already installs.
// The commands build their JSON bodies with `jq -n`, so the GraphQL text never
// has to survive shell quoting, and `issue(id:)`/`issueUpdate` accept Linear's
// human identifier (e.g. ENG-123) as well as the UUID.
const LINEAR_API_URL = "https://api.linear.app/graphql";

const LINEAR_TOOLS = `# Linear is reached through its official GraphQL API (${LINEAR_API_URL})
# with curl + jq, both of which this image already installs. No extra CLI is
# required, so there is nothing to install here.`;

/** A Linear GraphQL POST whose request body is the given shell expression. */
const linearCurl = (body: string): string =>
  `curl -fsS ${LINEAR_API_URL} -H "Authorization: $LINEAR_API_KEY" -H "Content-Type: application/json" -d "${body}"`;

/**
 * Prints the open Linear issues carrying the ready label as a JSON array. The
 * label defaults to `ready-for-agent` and is overridable with
 * `LINEAR_READY_LABEL`. Fails the run (non-zero exit) on a GraphQL error.
 */
const LINEAR_LIST_TASKS_COMMAND = `${linearCurl(
  `$(jq -n --arg q 'query($l: String!) { issues(filter: { labels: { name: { eq: $l } } }, first: 100) { nodes { identifier title description url state { name } } } }' --arg l "\${LINEAR_READY_LABEL:-ready-for-agent}" '{query: $q, variables: {l: $l}}')`,
)} | jq -e 'if .errors then (.errors | error) else [.data.issues.nodes[] | {number: .identifier, title, body: .description, url, state: .state.name}] end'`;

/** Prints one Linear issue by identifier, including its description and comments. */
const LINEAR_VIEW_TASK_COMMAND = `${linearCurl(
  `$(jq -n --arg q 'query($id: String!) { issue(id: $id) { identifier title description url state { name } comments { nodes { user { name } body } } } }' --arg id '<ID>' '{query: $q, variables: {id: $id}}')`,
)} | jq -er 'if .errors then (.errors | error) else .data.issue | [.identifier + ": " + .title, .url, "State: " + .state.name, "", (.description // "(no description)"), "", "Comments:", ([.comments.nodes[] | "- " + (.user.name // "unknown") + ": " + .body] | if length == 0 then "(none)" else join("\\n") end)] | join("\\n") end'`;

/**
 * Moves one Linear issue by identifier to its team's completed state and leaves
 * a closing comment. Fails the run when the lookup, the comment, or the state
 * change does not succeed.
 */
const LINEAR_CLOSE_TASK_COMMAND =
  `R=$(${linearCurl(`$(jq -n --arg q 'query($id: String!) { issue(id: $id) { id team { states { nodes { id type } } } } }' --arg id '<ID>' '{query: $q, variables: {id: $id}}')`)}) && ` +
  `IUUID=$(printf %s "$R" | jq -er '.data.issue.id') && ` +
  `SID=$(printf %s "$R" | jq -er '[.data.issue.team.states.nodes[] | select(.type == "completed")][0].id') && ` +
  `${linearCurl(`$(jq -n --arg q 'mutation($i: CommentCreateInput!) { commentCreate(input: $i) { success } }' --arg id "$IUUID" '{query: $q, variables: {i: {issueId: $id, body: "Completed by Sandcastle"}}}')`)} > /dev/null && ` +
  `${linearCurl(`$(jq -n --arg q 'mutation($id: String!, $s: String!) { issueUpdate(id: $id, input: { stateId: $s }) { success } }' --arg id "$IUUID" --arg s "$SID" '{query: $q, variables: {id: $id, s: $s}}')`)} | jq -er '.data.issueUpdate.success'`;

const LINEAR_ENV_EXAMPLE = `# Linear personal API key — the agent reads and closes Linear issues with it.
# Create one at https://linear.app/settings/account/security (Personal API keys).
# The agent lists issues carrying the "ready-for-agent" label by default.
# Set LINEAR_READY_LABEL to use a different label.
LINEAR_API_KEY=
LINEAR_READY_LABEL=`;

// Sentinels baked into the scaffold for the `custom` issue tracker. The
// project ships deliberately broken-until-configured; the setup agent finds
// and replaces these markers in place (see SETUP_ISSUE_TRACKER.md). Defined as
// shared constants so the registry entry and the setup doc stay in sync.
const CUSTOM_LIST_TASKS_SENTINEL = `echo 'No issue tracker configured — run ${SETUP_ISSUE_TRACKER_PATH} through your coding agent.' >&2; exit 1`;
const CUSTOM_VIEW_TASK_MARKER = `<view command — see ${SETUP_ISSUE_TRACKER_PATH}>`;
const CUSTOM_CLOSE_TASK_MARKER = `<close command — see ${SETUP_ISSUE_TRACKER_PATH}>`;
const CUSTOM_TRACKER_TOOLS = `# TODO: install your issue tracker's CLI here. See ${SETUP_ISSUE_TRACKER_PATH}`;
const CUSTOM_ENV_EXAMPLE = `# TODO: add any env vars your issue tracker needs (e.g. an API token).
# See ${SETUP_ISSUE_TRACKER_PATH}`;

// A non-empty tuple type, so `[0]` (the default) is known to exist.
const ISSUE_TRACKER_REGISTRY: [IssueTrackerEntry, ...IssueTrackerEntry[]] = [
  {
    name: "github-issues",
    label: "GitHub Issues",
    templateArgs: {
      LIST_TASKS_COMMAND: `gh issue list --state open --label Sandcastle --limit 100 --json number,title,body,labels,comments --jq '[.[] | {number, title, body, labels: [.labels[].name], comments: [.comments[].body]}]'`,
      VIEW_TASK_COMMAND: "gh issue view <ID>",
      CLOSE_TASK_COMMAND: `gh issue close <ID> --comment "Completed by Sandcastle"`,
      ISSUE_TRACKER_TOOLS: GITHUB_CLI_TOOLS,
    },
    envExample: `# GitHub personal access token — the agent uses it to read and manage GitHub Issues
# Create a fine-grained token: https://github.com/settings/personal-access-tokens/new
# Required repository permissions: Issues (Read and write) and Metadata (Read)
# If your prompts have the agent push branches or open pull requests, also grant
# Contents (Read and write) and Pull requests (Read and write)
GH_TOKEN=
# GitHub Enterprise Server hostname, e.g. github.example.com. Leave blank for github.com.
GH_HOST=
# GitHub Enterprise Server only: uncomment and put the token here instead of GH_TOKEN
# GH_ENTERPRISE_TOKEN=`,
  },
  {
    name: "linear",
    label: "Linear",
    templateArgs: {
      LIST_TASKS_COMMAND: LINEAR_LIST_TASKS_COMMAND,
      VIEW_TASK_COMMAND: LINEAR_VIEW_TASK_COMMAND,
      CLOSE_TASK_COMMAND: LINEAR_CLOSE_TASK_COMMAND,
      ISSUE_TRACKER_TOOLS: LINEAR_TOOLS,
    },
    envExample: LINEAR_ENV_EXAMPLE,
  },
  {
    name: "beads",
    label: "Beads",
    templateArgs: {
      LIST_TASKS_COMMAND: "bd ready --json",
      VIEW_TASK_COMMAND: "bd show <ID>",
      CLOSE_TASK_COMMAND: `bd close <ID> --reason="Completed by Sandcastle"`,
      ISSUE_TRACKER_TOOLS: BEADS_TOOLS,
    },
    envExample: "",
    sandboxOptions: BEADS_SANDBOX_OPTIONS,
    nativeSandboxOptions: BEADS_NATIVE_SANDBOX_OPTIONS,
    nativeSandboxOptionsPreamble: BEADS_NATIVE_SANDBOX_PREAMBLE,
  },
  {
    name: "custom",
    label: "Custom",
    templateArgs: {
      // The only real shell expression: PromptPreprocessor fails the run on a
      // non-zero exit and surfaces stderr, so this is the single enforcement
      // point that keeps the scaffold broken until the user configures it.
      LIST_TASKS_COMMAND: CUSTOM_LIST_TASKS_SENTINEL,
      // Inline text markers — replaced by the setup agent, never executed.
      VIEW_TASK_COMMAND: CUSTOM_VIEW_TASK_MARKER,
      CLOSE_TASK_COMMAND: CUSTOM_CLOSE_TASK_MARKER,
      ISSUE_TRACKER_TOOLS: CUSTOM_TRACKER_TOOLS,
    },
    envExample: CUSTOM_ENV_EXAMPLE,
  },
];

export const listIssueTrackers = (): IssueTrackerEntry[] =>
  ISSUE_TRACKER_REGISTRY;

export const getIssueTracker = (name: string): IssueTrackerEntry | undefined =>
  ISSUE_TRACKER_REGISTRY.find((b) => b.name === name);

export const getAgent = (name: string): AgentEntry | undefined =>
  AGENT_REGISTRY.find((a) => a.name === name);

// ---------------------------------------------------------------------------
// Sandbox provider registry (internal — not part of public API)
// ---------------------------------------------------------------------------

/** How init scaffolds and builds the image an image-based provider runs. */
export interface SandboxProviderImage {
  /** Filename written to .sandcastle/ (e.g. "Dockerfile" or "Containerfile") */
  readonly containerfileName: string;
  /** CLI namespace for build/remove commands (e.g. "docker" or "podman") */
  readonly cliNamespace: string;
}

export interface SandboxProviderEntry {
  readonly name: string;
  readonly label: string;
  /**
   * The provider's image, or undefined for a provider that runs without one.
   * Every image-specific init step (containerfile scaffold, build-image
   * prompt and flag, `imageName` rewrite, build-image next step, beads
   * version warning) runs only when this is set.
   */
  readonly image?: SandboxProviderImage;
  /**
   * The one host OS a native provider runs on. Set only for native
   * providers, which init offers first (and preselects) on that OS and
   * doesn't offer on any other. `--sandbox <name>` still accepts it anywhere.
   */
  readonly nativePlatform?: NodeJS.Platform;
  /**
   * The native provider's construction check: throws
   * `NativeSandboxUnavailableError` (whose message names the fix) when the
   * host can't run the provider. Init runs it and warns, but still scaffolds.
   */
  readonly preflight?: () => void;
}

// A non-empty tuple type, so `[0]` (the default) is known to exist.
const SANDBOX_PROVIDER_REGISTRY: [
  SandboxProviderEntry,
  ...SandboxProviderEntry[],
] = [
  {
    name: "docker",
    label: "Docker",
    image: { containerfileName: "Dockerfile", cliNamespace: "docker" },
  },
  {
    name: "podman",
    label: "Podman",
    image: { containerfileName: "Containerfile", cliNamespace: "podman" },
  },
  {
    name: "bwrap",
    label: "Bubblewrap",
    nativePlatform: "linux",
    preflight: assertBwrapUsable,
  },
  {
    name: "seatbelt",
    label: "Seatbelt",
    nativePlatform: "darwin",
    preflight: assertSeatbeltUsable,
  },
];

export const listSandboxProviders = (): SandboxProviderEntry[] =>
  SANDBOX_PROVIDER_REGISTRY;

/**
 * The providers init's interactive prompt offers on `platform`, in order: the
 * host's native provider first (the one to preselect, marked recommended),
 * then the image-based ones. Other OSes' native providers aren't offered.
 */
export const listSandboxProviderChoices = (
  platform: NodeJS.Platform,
): {
  readonly entry: SandboxProviderEntry;
  readonly recommended: boolean;
}[] => {
  const native = SANDBOX_PROVIDER_REGISTRY.filter(
    (p) => p.nativePlatform === platform,
  );
  const others = SANDBOX_PROVIDER_REGISTRY.filter(
    (p) => p.nativePlatform === undefined,
  );
  return [
    ...native.map((entry) => ({ entry, recommended: true })),
    ...others.map((entry) => ({ entry, recommended: false })),
  ];
};

/**
 * Why the host can't run `sandboxProvider`, as a warning naming the fix, or
 * undefined when it can (or the provider has no host check).
 */
export const sandboxProviderPreflightWarning = (
  sandboxProvider: SandboxProviderEntry,
): string | undefined => {
  try {
    sandboxProvider.preflight?.();
    return undefined;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return `This host can't run ${sandboxProvider.name}() yet, so the scaffolded main file fails until you fix it. ${reason}`;
  }
};

export const getSandboxProvider = (
  name: string,
): SandboxProviderEntry | undefined =>
  SANDBOX_PROVIDER_REGISTRY.find((p) => p.name === name);

/**
 * The sandbox provider a host defaults to: its own native provider
 * (Bubblewrap on Linux, Seatbelt on macOS), or Docker where the host has no
 * native one. The one mapping, shared by `init`, `sandcastle orchestrate` and
 * `kiln doctor`.
 */
export const defaultSandboxProvider = (
  platform: NodeJS.Platform = process.platform,
): string =>
  SANDBOX_PROVIDER_REGISTRY.find((p) => p.nativePlatform === platform)?.name ??
  "docker";

/** The registry entry for the host's default provider. */
const defaultSandboxProviderEntry = (): SandboxProviderEntry =>
  getSandboxProvider(defaultSandboxProvider()) ?? SANDBOX_PROVIDER_REGISTRY[0];

// ---------------------------------------------------------------------------
// Next steps
// ---------------------------------------------------------------------------

/** Notes under the "set the env vars" next step, for the agent and tracker. */
const envNotes = (
  issueTracker: IssueTrackerEntry,
  agent: AgentEntry,
  sandboxProvider: SandboxProviderEntry,
): string[] => [
  ...(agent.name === "claude-code"
    ? [
        "   To use your Claude subscription instead of an API key, run `claude setup-token` on your host and paste the result into CLAUDE_CODE_OAUTH_TOKEN.",
      ]
    : []),
  // A native sandbox hides the host's gh login, so gh authenticates only
  // from the env Sandcastle passes in.
  ...(issueTracker.name === "github-issues" &&
  sandboxProvider.image === undefined
    ? [
        `   ${sandboxProvider.name}() hides your host's \`gh\` login from the agent, so put a GH_TOKEN in .sandcastle/.env for \`gh\` to use.`,
      ]
    : []),
];

/**
 * The custom issue tracker scaffolds a broken-until-configured project, so
 * its next steps are about running the setup prompt — not the template's
 * normal "set env vars and go" flow.
 */
const customTrackerNextSteps = (
  agent: AgentEntry,
  sandboxProvider: SandboxProviderEntry,
): string[] => {
  const hasImage = sandboxProvider.image !== undefined;
  return [
    "Next steps:",
    "1. Your custom issue tracker isn't wired up yet — runs hard-fail until you configure it.",
    `2. Feed the setup prompt to ${agent.label} on your host to finish wiring it up:`,
    `   ${agent.setupCommand}`,
    hasImage
      ? `   (Runs on the host — you need the ${agent.label} CLI installed locally, since the sandbox image isn't built yet.)`
      : `   (Runs on the host — you need the ${agent.label} CLI installed locally.)`,
    hasImage
      ? `3. Follow .sandcastle/${SETUP_ISSUE_TRACKER_DOC} to edit the scaffolded files in place, build the image, and verify.`
      : `3. Follow .sandcastle/${SETUP_ISSUE_TRACKER_DOC} to edit the scaffolded files in place and verify.`,
  ];
};

/** The blank template's next steps: env vars, prompt, then the main file. */
const blankTemplateNextSteps = ({
  mainFilename,
  notes,
  runStep,
}: {
  readonly mainFilename: string;
  /** Lines under the env-var step (see `envNotes`). */
  readonly notes: readonly string[];
  readonly runStep: string;
}): string[] => [
  "Next steps:",
  `1. Set the required env vars in .sandcastle/.env (see .sandcastle/.env.example)`,
  ...notes,
  "2. Read and customize .sandcastle/prompt.md to describe what you want the agent to do",
  `3. Customize .sandcastle/${mainFilename} — it uses the JS API (\`run()\`) to control how the agent runs`,
  `4. Add "sandcastle": "npx tsx .sandcastle/${mainFilename}" to your package.json scripts`,
  `5. ${runStep}`,
];

/** Template step about `copyToWorktree` and the install hook. */
const copyToWorktreeStep = (packageManager: PackageManager): string =>
  `Templates use \`copyToWorktree: ["node_modules"]\` to copy your host node_modules into the sandbox for fast startup — the \`npm install\` in the onSandboxReady hook is a safety net for platform-specific binaries. ${
    packageManager === "npm"
      ? "Adjust both if you use a different package manager"
      : `This project uses ${packageManager}, so change the hook to \`${installCommand(packageManager)}\` and check \`copyToWorktree\` suits it`
  }`;

/** Template step for a planner whose `<plan>` schema needs Zod installed. */
const planSchemaStep = (packageManager: PackageManager): string =>
  `Install a schema validator for the planner's \`<plan>\` output — the template uses Zod (\`${addDependencyCommand(packageManager, "zod")}\`), but Valibot, ArkType, or any Standard Schema library works (https://standardschema.dev)`;

export const getNextStepsLines = (
  template: string,
  mainFilename: string,
  issueTracker: IssueTrackerEntry,
  agent: AgentEntry,
  packageManager: PackageManager,
  /** Template dependencies the host already has (declared, or installed by init). */
  installedDependencies: readonly string[],
  /** The chosen sandbox provider. Defaults to the host native provider (bwrap on Linux, seatbelt on macOS) or Docker. */
  sandboxProvider: SandboxProviderEntry = defaultSandboxProviderEntry(),
): string[] => {
  const runStep = `Run \`${runScriptCommand(packageManager, "sandcastle")}\` to start the agent`;
  // The custom issue tracker's steps win over template-specific steps
  // regardless of the chosen template.
  if (issueTracker.name === "custom") {
    return customTrackerNextSteps(agent, sandboxProvider);
  }
  if (template === "blank") {
    return blankTemplateNextSteps({
      mainFilename,
      notes: envNotes(issueTracker, agent, sandboxProvider),
      runStep,
    });
  }
  const hasReviewer = template.includes("review");
  const needsPlanSchema =
    getTemplateDependencies(template).includes("zod") &&
    !installedDependencies.includes("zod");
  let step = 1;
  const lines: string[] = [
    "Next steps:",
    `${step++}. Set the required env vars in .sandcastle/.env (see .sandcastle/.env.example)`,
    ...envNotes(issueTracker, agent, sandboxProvider),
    `${step++}. Add "sandcastle": "npx tsx .sandcastle/${mainFilename}" to your package.json scripts`,
    `${step++}. ${copyToWorktreeStep(packageManager)}`,
  ];
  if (needsPlanSchema) {
    lines.push(`${step++}. ${planSchemaStep(packageManager)}`);
  }
  lines.push(
    `${step++}. Read and customize the prompt files in .sandcastle/ — they shape what the agent does`,
  );
  if (hasReviewer) {
    lines.push(
      `${step++}. Customize .sandcastle/CODING_STANDARDS.md with your project's standards — the reviewer agent loads it during review`,
    );
  }
  lines.push(`${step++}. ${runStep}`);
  return lines;
};

// ---------------------------------------------------------------------------
// Scaffolding helpers
// ---------------------------------------------------------------------------

const getTemplatesDir = (): string => {
  const thisFile = fileURLToPath(import.meta.url);
  return join(dirname(thisFile), "templates");
};

const getTemplateDir = (
  templateName: string,
): Effect.Effect<string, InitError> =>
  Effect.gen(function* () {
    const template = TEMPLATES.find((t) => t.name === templateName);
    if (!template) {
      const names = TEMPLATES.map((t) => t.name).join(", ");
      return yield* new InitError({
        message: `Unknown template: "${templateName}". Available: ${names}`,
      });
    }
    return join(getTemplatesDir(), templateName);
  });

const COMPILED_FILE_EXTENSIONS = [
  ".js",
  ".js.map",
  ".d.ts",
  ".d.ts.map",
  ".mjs",
  ".mjs.map",
  ".d.mts",
  ".d.mts.map",
];

/**
 * Copies the template's files that are missing, leaving existing files (and
 * any user edits in them) untouched. Returns the names it created.
 */
const copyTemplateFiles = (
  templateDir: string,
  destDir: string,
  mainFilename: string,
): Effect.Effect<string[], InitError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const files = yield* fs
      .readDirectory(templateDir)
      .pipe(Effect.mapError((e) => new InitError({ message: e.message })));
    const created: string[] = [];
    for (const file of files) {
      if (
        file === "template.json" ||
        file === ".env.example" ||
        COMPILED_FILE_EXTENSIONS.some((ext) => file.endsWith(ext))
      ) {
        continue;
      }
      const destName = file === "main.mts" ? mainFilename : file;
      const dest = join(destDir, destName);
      const exists = yield* fs
        .exists(dest)
        .pipe(Effect.mapError((e) => new InitError({ message: e.message })));
      if (exists) {
        continue;
      }
      yield* fs
        .copyFile(join(templateDir, file), dest)
        .pipe(Effect.mapError((e) => new InitError({ message: e.message })));
      created.push(destName);
    }
    return created;
  });

/** What gets written into the scaffolded main file. */
interface MainFileChoices {
  readonly configDir: string;
  readonly mainFilename: string;
  readonly agent: AgentEntry;
  readonly model: string;
  readonly sandboxProvider: SandboxProviderEntry;
  readonly issueTracker: IssueTrackerEntry;
  readonly templateName: string;
  readonly vcs: Vcs;
  readonly reviewAgent: ReviewAgent;
  readonly imageName: string | undefined;
}

/** The settings `sandcastle orchestrate` reads back from .sandcastle/. */
const configDefaults = (choices: MainFileChoices): ScaffoldConfig => ({
  agent: choices.agent.name,
  model: choices.model,
  sandboxProvider: choices.sandboxProvider.name,
  issueTracker: choices.issueTracker.name,
  template: choices.templateName,
  vcs: choices.vcs,
  reviewAgent: choices.reviewAgent,
  // Share the host's package caches by default: an install inside the
  // sandbox then reuses what the host already downloaded.
  packageCaches: true,
});

/** Whether `value` is a plain JSON object, not an array or null. */
const isJsonObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const ConfigJson = Schema.parseJson(Schema.Unknown);
const PrettyConfigJson = Schema.parseJson(Schema.Unknown, { space: 2 });

/** Parses config text, failing with the path when it is not a JSON object. */
const parseConfigText = (
  path: string,
  text: string,
): Effect.Effect<ScaffoldConfig, InitError> =>
  Schema.decodeUnknown(ConfigJson)(text).pipe(
    Effect.mapError(
      (error) =>
        new InitError({
          message: `${path} is not valid JSON: ${error.message}`,
        }),
    ),
    Effect.flatMap((parsed) =>
      isJsonObject(parsed)
        ? Effect.succeed(parsed)
        : Effect.fail(
            new InitError({
              message: `${path} must contain a JSON object.`,
            }),
          ),
    ),
  );

/**
 * Reads `.sandcastle/config.json`. A missing file is `undefined`; malformed
 * JSON is an error, so init never overwrites a config it cannot understand.
 */
const readConfigFile = (
  path: string,
): Effect.Effect<
  ScaffoldConfig | undefined,
  InitError,
  FileSystem.FileSystem
> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const exists = yield* fs
      .exists(path)
      .pipe(Effect.orElseSucceed(() => false));
    if (!exists) {
      return undefined;
    }
    const text = yield* fs
      .readFileString(path)
      .pipe(Effect.mapError((e) => new InitError({ message: e.message })));
    return yield* parseConfigText(path, text);
  });

export const readScaffoldConfig = (
  repoDir: string,
): Effect.Effect<
  ScaffoldConfig | undefined,
  InitError,
  FileSystem.FileSystem
> => readConfigFile(configPath(repoDir));

/**
 * Write the selected setup as `.sandcastle/config.json`, keeping every value
 * an older config already has and adding the keys it lacks.
 */
const writeConfigJson = (
  choices: MainFileChoices,
): Effect.Effect<void, InitError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = join(choices.configDir, CONFIG_FILENAME);
    const existing = yield* readConfigFile(path);
    const kept = Object.fromEntries(
      Object.entries(existing ?? {}).filter(
        ([, value]) => value !== undefined && value !== null,
      ),
    );
    const merged = { ...configDefaults(choices), ...kept };
    const encoded = yield* Schema.encode(PrettyConfigJson)(merged).pipe(
      Effect.mapError((e) => new InitError({ message: e.message })),
    );
    yield* fs
      .writeFileString(path, `${encoded}\n`)
      .pipe(Effect.mapError((e) => new InitError({ message: e.message })));
  });

/**
 * Rewrites the scaffolded main file with `edit`, if the file exists. `edit`
 * returns the new content.
 */
const editMainFile = (
  choices: MainFileChoices,
  edit: (content: string) => Effect.Effect<string, InitError>,
): Effect.Effect<void, InitError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const mainTsPath = join(choices.configDir, choices.mainFilename);

    const exists = yield* fs
      .exists(mainTsPath)
      .pipe(Effect.mapError((e) => new InitError({ message: e.message })));
    if (!exists) {
      return;
    }

    const content = yield* fs
      .readFileString(mainTsPath)
      .pipe(Effect.mapError((e) => new InitError({ message: e.message })));

    const updated = yield* edit(content);

    yield* fs
      .writeFileString(mainTsPath, updated)
      .pipe(Effect.mapError((e) => new InitError({ message: e.message })));
  });

/** The main file's text with the chosen agent, model and sandbox provider. */
const rewriteMainContent = (
  original: string,
  choices: MainFileChoices,
): string => {
  const { agent, model, sandboxProvider, imageName } = choices;
  let content = original;
  // Templates use main.mts as the canonical filename in comments.
  // When the target is main.ts, rewrite those references.
  if (choices.mainFilename === "main.ts") {
    content = content.replaceAll("main.mts", "main.ts");
  }

  // Replace factory function name in imports (e.g. claudeCode → pi)
  // and all factory calls with the correct model.
  // Templates always use claudeCode as the placeholder factory.
  content = content.replaceAll(/\bclaudeCode\b/gu, agent.factoryImport);
  // Replace model strings in factory calls: factoryImport("any-model")
  const factoryCallRe = new RegExp(
    `${agent.factoryImport}\\(["']([^"']+)["']\\)`,
    "gu",
  );
  content = content.replaceAll(
    factoryCallRe,
    `${agent.factoryImport}("${model}")`,
  );

  // Replace the sandbox provider. Templates always use `docker` as the
  // placeholder, where the registry name doubles as both the factory function
  // name and the `/sandboxes/<name>` import subpath segment. A single
  // case-sensitive word-boundary replace therefore rewrites the named import,
  // the import subpath, and every factory call site — and is a no-op when
  // docker is selected.
  content = content.replaceAll(/\bdocker\b/gu, sandboxProvider.name);

  // A custom image name (init --image-name) must reach every sandbox factory
  // call, or the scaffolded run starts the default-named image instead of
  // the one init built.
  if (imageName !== undefined && sandboxProvider.image !== undefined) {
    content = content.replaceAll(
      new RegExp(`\\b${sandboxProvider.name}\\(\\)`, "gu"),
      `${sandboxProvider.name}({ imageName: ${JSON.stringify(imageName)} })`,
    );
  }
  return content;
};

/**
 * Replace the agent factory and sandbox provider in a scaffolded main.ts.
 *
 * Templates use `claudeCode` as the default agent factory and `docker` as the
 * default sandbox provider. When a different agent, model, or sandbox provider
 * is selected, this function rewrites the imports and factory calls.
 */
const rewriteMainTs = (
  choices: MainFileChoices,
): Effect.Effect<void, InitError, FileSystem.FileSystem> =>
  editMainFile(choices, (content) =>
    Effect.succeed(rewriteMainContent(content, choices)),
  );

/**
 * The `sandboxOptions` const the scaffolded main file passes to every sandbox
 * provider call: the project's package-cache setting, plus the issue
 * tracker's own options. One const, so neither replaces the other.
 */
const buildSandboxOptions = (choices: MainFileChoices): string => {
  const { issueTracker, sandboxProvider } = choices;
  const native = sandboxProvider.image === undefined;
  const properties = native
    ? (issueTracker.nativeSandboxOptions ?? issueTracker.sandboxOptions)
    : issueTracker.sandboxOptions;
  const preamble = native
    ? issueTracker.nativeSandboxOptionsPreamble
    : undefined;
  const indented = (properties ?? "")
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => `  ${line}`);
  return [
    ...(preamble === undefined ? [] : [preamble]),
    "const sandboxOptions = {",
    "  packageCaches: true,",
    ...indented,
    "};",
  ].join("\n");
};

/**
 * Pass the `sandboxOptions` const to every sandbox provider call in a
 * scaffolded main file: declare the options after the provider import, then
 * rewrite each bare `<provider>()` call to `<provider>(sandboxOptions)`. Runs
 * after `rewriteMainTs`, so the provider name is already the selected one.
 */
const applySandboxOptions = (
  choices: MainFileChoices,
): Effect.Effect<void, InitError, FileSystem.FileSystem> => {
  const { issueTracker, sandboxProvider, mainFilename } = choices;
  const sandboxOptions = buildSandboxOptions(choices);
  const provider = sandboxProvider.name;
  const importRe = new RegExp(
    `^import \\{ ${provider} \\} from "@f10-io/sandcastle/sandboxes/${provider}";$`,
    "mu",
  );
  return editMainFile(choices, (content) =>
    importRe.test(content)
      ? Effect.succeed(
          content
            .replace(importRe, (line) => `${line}\n\n${sandboxOptions}`)
            .replaceAll(
              new RegExp(`\\b${provider}\\(\\)`, "gu"),
              `${provider}(sandboxOptions)`,
            ),
        )
      : Effect.fail(
          new InitError({
            message: `Cannot apply ${issueTracker.label} sandbox options: ${mainFilename} has no ${provider} import.`,
          }),
        ),
  );
};

/**
 * When the user opted out of the Sandcastle label, strip ` --label Sandcastle`
 * from all `.md` files in the scaffolded config directory so that `gh issue list`
 * commands work without a label filter.
 */
const rewritePromptFiles = (
  configDir: string,
  only?: ReadonlySet<string>,
): Effect.Effect<void, InitError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const files = yield* fs
      .readDirectory(configDir)
      .pipe(Effect.mapError((e) => new InitError({ message: e.message })));
    const mdFiles = files.filter(
      (f) => f.endsWith(".md") && (only === undefined || only.has(f)),
    );
    yield* Effect.all(
      mdFiles.map((f) =>
        Effect.gen(function* () {
          const filePath = join(configDir, f);
          const content = yield* fs
            .readFileString(filePath)
            .pipe(
              Effect.mapError((e) => new InitError({ message: e.message })),
            );
          const updated = content.replaceAll(" --label Sandcastle", "");
          if (updated !== content) {
            yield* fs
              .writeFileString(filePath, updated)
              .pipe(
                Effect.mapError((e) => new InitError({ message: e.message })),
              );
          }
        }),
      ),
      { concurrency: "unbounded" },
    );
  });

/** Text file extensions eligible for `{{KEY}}` template argument substitution. */
const TEXT_FILE_EXTENSIONS = new Set([
  ".md",
  ".txt",
  ".env",
  ".example",
  // Dockerfile / Containerfile have no extension — handled by name check below
]);

const isTextFile = (filename: string): boolean => {
  if (
    filename === "Dockerfile" ||
    filename === "Containerfile" ||
    filename === ".gitignore"
  ) {
    return true;
  }
  const dotIdx = filename.lastIndexOf(".");
  if (dotIdx === -1) {
    return false;
  }
  return TEXT_FILE_EXTENSIONS.has(filename.slice(dotIdx));
};

/** Fills the issue tracker's `{{KEY}}` placeholders in one text value. */
const applyTemplateArgs = (
  content: string,
  issueTracker: IssueTrackerEntry,
): string => {
  let updated = content;
  for (const [key, value] of Object.entries(issueTracker.templateArgs)) {
    updated = updated.replaceAll(new RegExp(`\\{\\{${key}\\}\\}`, "gu"), value);
  }
  return updated;
};

/**
 * Replace `{{KEY}}` template arguments from the issue tracker's
 * `templateArgs` map in the text files this run created. Existing files are
 * user content: init leaves them alone.
 */
const substituteTemplateArgs = (
  configDir: string,
  issueTracker: IssueTrackerEntry,
  only?: ReadonlySet<string>,
): Effect.Effect<void, InitError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const files = yield* fs
      .readDirectory(configDir)
      .pipe(Effect.mapError((e) => new InitError({ message: e.message })));
    const textFiles = files.filter(
      (f) => isTextFile(f) && (only === undefined || only.has(f)),
    );
    yield* Effect.all(
      textFiles.map((f) =>
        Effect.gen(function* () {
          const filePath = join(configDir, f);
          const content = yield* fs
            .readFileString(filePath)
            .pipe(
              Effect.mapError((e) => new InitError({ message: e.message })),
            );
          const updated = applyTemplateArgs(content, issueTracker);
          if (updated !== content) {
            yield* fs
              .writeFileString(filePath, updated)
              .pipe(
                Effect.mapError((e) => new InitError({ message: e.message })),
              );
          }
        }),
      ),
      { concurrency: "unbounded" },
    );
  });

/**
 * Build the `SETUP_ISSUE_TRACKER.md` prompt scaffolded for the `custom` issue
 * tracker. It addresses the user's coding agent and walks it through wiring up
 * the tracker by editing the scaffolded files in place. The build command is
 * provider-parameterized so it names the actual CLI namespace (docker/podman).
 */
/**
 * The `sandcastle <provider> build-image` command that builds the image the
 * scaffolded main file runs, including `--image-name` when one was chosen.
 */
export const buildImageShellCommand = (
  image: SandboxProviderImage,
  imageName?: string,
): string =>
  `sandcastle ${image.cliNamespace} build-image${
    imageName === undefined ? "" : ` --image-name ${imageName}`
  }`;

/** The setup doc's step for installing the tracker's CLI in the image. */
const imageToolsStep = (buildCommand: string | undefined): string =>
  buildCommand === undefined
    ? ""
    : `- **Dockerfile / Containerfile** — replace the line

  \`\`\`
  ${CUSTOM_TRACKER_TOOLS}
  \`\`\`

  with the install steps for your tracker's CLI (if it needs one).

`;

/** The setup doc's closing steps: build the image (if any), then verify. */
const verifySteps = (buildCommand: string | undefined): string =>
  buildCommand === undefined
    ? `## 4. Verify

Run your **list** command and confirm it returns the open tasks as JSON. If it errors, fix the command or the auth.
`
    : `## 4. Build the image

Once the files are wired up, build the sandbox image:

\`\`\`
${buildCommand}
\`\`\`

## 5. Verify

Run your **list** command inside the built image and confirm it returns the open tasks as JSON. If it errors, fix the command or the auth and rebuild.
`;

const buildSetupIssueTrackerDoc = (
  /** The build-image command, or undefined for a provider with no image. */
  buildCommand: string | undefined,
): string =>
  `# Set up your custom issue tracker

You are a coding agent. Finish wiring up the **custom issue tracker** for this Sandcastle project. It was scaffolded in a deliberately broken-until-configured state: until you complete the steps below, every Sandcastle run hard-fails with a pointer back to this file.

## Goal

Wire up the issue tracker so the scaffolded prompts can **list**, **view**, and **close** tasks. There is no runtime abstraction to implement — the tracker commands are baked into the scaffolded files, so you edit those files **in place**.

## 1. Interview the user

Ask the user:

- Which issue tracker do they use (e.g. Jira, Linear, a GitHub repo other than this one, an internal API)?
- How should the sandbox authenticate — a CLI that is already logged in, or an API token? If a token, what is the environment variable name?

## 2. Produce three commands

Work out, together with the user, the shell commands for:

- **list** — print all open tasks **as JSON** (match the shape the built-in trackers emit: an array of objects, each with at least an id/number, title, and body). This is what the agent reads at the start of every iteration.
- **view** \`<ID>\` — show a single task by id.
- **close** \`<ID>\` — close a single task by id.

## 3. Edit the scaffolded files in place

${imageToolsStep(buildCommand)}- **Prompt files (\`.sandcastle/*.md\`)** — replace the sentinel

  \`\`\`
  ${CUSTOM_LIST_TASKS_SENTINEL}
  \`\`\`

  with your **list** command. In the prompt file the sentinel sits inside a Sandcastle **shell expression** — a leading \`!\` followed by the command in backticks — whose output is injected into the prompt before each run. Keep that \`!\` and the surrounding backticks; replace only the command between them, and **remove the \`exit 1\`** (leaving it keeps every run hard-failing). Then replace the \`${CUSTOM_VIEW_TASK_MARKER}\` and \`${CUSTOM_CLOSE_TASK_MARKER}\` markers with your **view** and **close** commands.

- **\`.env.example\`** — replace the \`# TODO\` block with the real env var(s) your tracker needs, then tell the user to set them in \`.sandcastle/.env\`.

${verifySteps(buildCommand)}`;

// ---------------------------------------------------------------------------
// Main scaffold function
// ---------------------------------------------------------------------------

export interface ScaffoldOptions {
  agent: AgentEntry;
  model: string;
  templateName?: string;
  createLabel?: boolean;
  issueTracker?: IssueTrackerEntry;
  sandboxProvider?: SandboxProviderEntry;
  /**
   * Custom image name (`init --image-name`). When set, every sandbox factory
   * call in the main file is scaffolded as `<provider>({ imageName })`.
   * Omit to keep the provider's default, repo-scoped image name.
   */
  imageName?: string;
  /** Version control system orchestration uses. Defaults to jj. */
  vcs?: Vcs;
  /** Review engine orchestration uses. Defaults to pr-agent. */
  reviewAgent?: ReviewAgent;
}

export interface ScaffoldResult {
  mainFilename: string;
  /** Whether `.sandcastle/` existed before this run. */
  updated: boolean;
  /** Files this run created; existing files are never returned. */
  createdFiles: readonly string[];
}

/** Everything `initializeWorkspace` may override; the rest comes from config. */
export interface InitializeWorkspaceOptions {
  agent?: AgentEntry;
  model?: string;
  templateName?: string;
  issueTracker?: IssueTrackerEntry;
  sandboxProvider?: SandboxProviderEntry;
  imageName?: string;
  vcs?: Vcs;
  reviewAgent?: ReviewAgent;
}

export interface InitializeWorkspaceResult extends ScaffoldResult {
  vcs: Vcs;
}

/**
 * Detect whether the project's package.json has `"type": "module"`.
 * If so, we can use plain `.ts`; otherwise we use `.mts` to ensure ESM.
 */
const detectMainFilename = (
  repoDir: string,
): Effect.Effect<string, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const pkg = yield* readHostPackageJson(repoDir);
    return Option.getOrUndefined(pkg)?.["type"] === "module"
      ? "main.ts"
      : "main.mts";
  });

/** Creates `.sandcastle/`, or keeps the existing directory. */
const ensureConfigDir = (
  configDir: string,
): Effect.Effect<void, InitError, FileSystem.FileSystem> =>
  FileSystem.FileSystem.pipe(
    Effect.flatMap((fs) => fs.makeDirectory(configDir, { recursive: true })),
    Effect.mapError((e) => new InitError({ message: e.message })),
  );

/** Writes `content` unless the file exists; returns whether it was created. */
const writeFileIfMissing = (
  path: string,
  content: string,
): Effect.Effect<boolean, InitError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const exists = yield* fs
      .exists(path)
      .pipe(Effect.orElseSucceed(() => false));
    if (exists) {
      return false;
    }
    yield* fs
      .writeFileString(path, content)
      .pipe(Effect.mapError((e) => new InitError({ message: e.message })));
    return true;
  });

/** Appends the lines of `generated` that `current` does not already contain. */
const mergeLines = (
  path: string,
  generated: string,
): Effect.Effect<void, InitError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const exists = yield* fs
      .exists(path)
      .pipe(Effect.orElseSucceed(() => false));
    if (!exists) {
      yield* fs
        .writeFileString(path, generated)
        .pipe(Effect.mapError((e) => new InitError({ message: e.message })));
      return;
    }
    const current = yield* fs
      .readFileString(path)
      .pipe(Effect.mapError((e) => new InitError({ message: e.message })));
    const present = new Set(current.split("\n").map((line) => line.trim()));
    const missing = generated
      .split("\n")
      .filter((line) => line.trim() !== "" && !present.has(line.trim()));
    if (missing.length === 0) {
      return;
    }
    const separator = current.endsWith("\n") ? "" : "\n";
    yield* fs
      .writeFileString(path, `${current}${separator}${missing.join("\n")}\n`)
      .pipe(Effect.mapError((e) => new InitError({ message: e.message })));
  });

/** The env keys an `.env.example` line declares, commented or not. */
const envLineKey = (line: string): string | undefined =>
  /^#?\s*(?<key>[A-Z][A-Z0-9_]*)\s*=/u.exec(line)?.groups?.["key"];

/** The separator to put before appended lines, keeping one blank line. */
const appendedLineSeparator = (current: string): string => {
  if (current.endsWith("\n\n")) {
    return "";
  }
  return current.endsWith("\n") ? "\n" : "\n\n";
};

/**
 * The generated env keys `current` lacks, each with the explanatory comments
 * that precede it. A key already present is never repeated.
 */
const envExampleAdditions = (current: string, generated: string): string[] => {
  const present = new Set(
    current
      .split("\n")
      .map((line) => envLineKey(line))
      .filter((key) => key !== undefined),
  );
  const additions: string[] = [];
  let comments: string[] = [];
  for (const line of generated.split("\n")) {
    const key = envLineKey(line);
    if (key !== undefined) {
      if (!present.has(key)) {
        additions.push(...comments, line);
        present.add(key);
      }
      comments = [];
      continue;
    }
    if (line.trim().startsWith("#")) {
      comments.push(line);
    } else {
      comments = [];
    }
  }
  return additions;
};

/**
 * Adds the generated env keys an older `.env.example` lacks, carrying their
 * explanatory comments with them. Existing lines are never rewritten.
 */
const mergeEnvExample = (
  path: string,
  generated: string,
): Effect.Effect<boolean, InitError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const exists = yield* fs
      .exists(path)
      .pipe(Effect.orElseSucceed(() => false));
    if (!exists) {
      yield* fs
        .writeFileString(path, generated)
        .pipe(Effect.mapError((e) => new InitError({ message: e.message })));
      return true;
    }
    const current = yield* fs
      .readFileString(path)
      .pipe(Effect.mapError((e) => new InitError({ message: e.message })));
    const additions = envExampleAdditions(current, generated);
    if (additions.length === 0) {
      return false;
    }
    const separator = appendedLineSeparator(current);
    yield* fs
      .writeFileString(path, `${current}${separator}${additions.join("\n")}\n`)
      .pipe(Effect.mapError((e) => new InitError({ message: e.message })));
    return false;
  });

/**
 * The toolchain sections of the scaffolded Dockerfile: the system packages
 * the project's toolchains need, and the toolchain setup and pre-baked
 * dependencies that follow. The root section goes where the issue tracker's
 * tools are installed, the agent section after the working directory.
 */
const withToolchainSections = (
  dockerfile: string,
  sections: DockerfileToolchains,
): string => {
  let content = dockerfile;
  if (sections.root !== "") {
    content = content.replace(
      "{{ISSUE_TRACKER_TOOLS}}",
      (block) => `${block}\n\n${sections.root}`,
    );
  }
  if (sections.agent !== "") {
    content = content.replace(
      "WORKDIR /home/agent",
      (line) => `${line}\n\n${sections.agent}`,
    );
  }
  return content;
};

/**
 * Writes the Dockerfile for an image provider: the agent's template with the
 * toolchain sections the project's manifests call for, and only when the file
 * doesn't exist yet. Returns the created file name, or undefined.
 */
const writeDockerfile = (
  choices: MainFileChoices,
  template: string,
): Effect.Effect<string | undefined, InitError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const { image } = choices.sandboxProvider;
    if (image === undefined) {
      return undefined;
    }
    const sections = yield* projectDockerfileSections(
      dirname(choices.configDir),
    );
    const made = yield* writeFileIfMissing(
      join(choices.configDir, image.containerfileName),
      withToolchainSections(template, sections),
    );
    return made ? image.containerfileName : undefined;
  });

/** Writes `.env.example` for the agent and tracker; true when it was created. */
const writeEnvExample = (
  choices: MainFileChoices,
): Effect.Effect<boolean, InitError, FileSystem.FileSystem> => {
  const { configDir, agent, issueTracker } = choices;
  const parts = [agent.envExample];
  if (issueTracker.envExample) {
    parts.push(issueTracker.envExample);
  }
  return mergeEnvExample(
    join(configDir, ".env.example"),
    applyTemplateArgs(`${parts.join("\n")}\n`, issueTracker),
  );
};

/**
 * Writes the Dockerfile (for a provider with an image), `.gitignore`,
 * `.env.example` and `config.json`, and copies the template's files. Every
 * file that already exists is left as it is; config and `.env.example` gain
 * only the keys they lack.
 */
const writeScaffoldFiles = (
  choices: MainFileChoices,
  templateDir: string,
): Effect.Effect<string[], InitError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { configDir, agent } = choices;
    const created: string[] = [];
    const dockerfileMade = yield* writeDockerfile(
      choices,
      agent.dockerfileTemplate,
    );
    if (dockerfileMade !== undefined) {
      created.push(dockerfileMade);
    }
    const gitignorePath = join(configDir, ".gitignore");
    const hadGitignore = yield* fs
      .exists(gitignorePath)
      .pipe(Effect.orElseSucceed(() => false));
    yield* mergeLines(gitignorePath, GITIGNORE);
    if (!hadGitignore) {
      created.push(".gitignore");
    }
    if (yield* writeEnvExample(choices)) {
      created.push(".env.example");
    }
    yield* writeConfigJson(choices);
    created.push(
      ...(yield* copyTemplateFiles(
        templateDir,
        configDir,
        choices.mainFilename,
      )),
    );
    return created;
  });

/**
 * For the custom issue tracker, drop the setup prompt the user feeds to
 * their coding agent. Written after substituteTemplateArgs so it isn't
 * clobbered and references the resolved sentinel markers the agent finds
 * (not the {{KEY}} names, which are gone by now).
 */
const writeSetupIssueTrackerDoc = (
  choices: MainFileChoices,
): Effect.Effect<boolean, InitError, FileSystem.FileSystem> => {
  const { image } = choices.sandboxProvider;
  return writeFileIfMissing(
    join(choices.configDir, SETUP_ISSUE_TRACKER_DOC),
    buildSetupIssueTrackerDoc(
      image === undefined
        ? undefined
        : buildImageShellCommand(image, choices.imageName),
    ),
  );
};

/** The main file an existing scaffold already uses, or the detected default. */
const resolveMainFilename = (
  repoDir: string,
  configDir: string,
): Effect.Effect<string, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const desired = yield* detectMainFilename(repoDir);
    const candidates = [
      desired,
      desired === "main.ts" ? "main.mts" : "main.ts",
    ];
    for (const candidate of candidates) {
      const exists = yield* fs
        .exists(join(configDir, candidate))
        .pipe(Effect.orElseSucceed(() => false));
      if (exists) {
        return candidate;
      }
    }
    return desired;
  });

interface PreparedScaffold {
  readonly choices: MainFileChoices;
  readonly updated: boolean;
}

/** Resolves the scaffold's defaults and prepares `.sandcastle/`. */
const prepareScaffold = (
  repoDir: string,
  options: ScaffoldOptions,
): Effect.Effect<PreparedScaffold, InitError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const {
      templateName = DEFAULT_TEMPLATE,
      issueTracker = ISSUE_TRACKER_REGISTRY[0], // default: github-issues
      sandboxProvider = defaultSandboxProviderEntry(),
      vcs = "jj",
      reviewAgent = DEFAULT_REVIEW_AGENT,
    } = options;
    const fs = yield* FileSystem.FileSystem;
    const configDir = join(repoDir, ".sandcastle");
    const updated = yield* fs
      .exists(configDir)
      .pipe(Effect.orElseSucceed(() => false));
    // Reads package.json only, so it can run before the directory exists.
    const mainFilename = yield* resolveMainFilename(repoDir, configDir);
    yield* ensureConfigDir(configDir);
    return {
      updated,
      choices: {
        configDir,
        mainFilename,
        agent: options.agent,
        model: options.model,
        sandboxProvider,
        issueTracker,
        templateName,
        vcs,
        reviewAgent,
        imageName: options.imageName,
      },
    };
  });

/**
 * Applies the edits that run after the files are written: the main-file
 * rewrites, template-argument substitution, label removal, and the custom
 * tracker setup doc.
 */
const applyScaffoldEdits = (
  { choices }: PreparedScaffold,
  created: Set<string>,
  createLabel: boolean,
): Effect.Effect<void, InitError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    if (created.has(choices.mainFilename)) {
      // Rewrite the new main file with the selected agent factory, model,
      // and sandbox provider, then pass the sandbox options to every call.
      yield* rewriteMainTs(choices);
      yield* applySandboxOptions(choices);
    }
    // Fill template arguments in the files this run created. Existing files
    // are user content and stay untouched.
    yield* substituteTemplateArgs(
      choices.configDir,
      choices.issueTracker,
      created,
    );
    // Strip --label Sandcastle from new prompt files when the user declined
    // label creation.
    if (!createLabel) {
      yield* rewritePromptFiles(choices.configDir, created);
    }
    if (choices.issueTracker.name === "custom") {
      const madeDoc = yield* writeSetupIssueTrackerDoc(choices);
      if (madeDoc) {
        created.add(SETUP_ISSUE_TRACKER_DOC);
      }
    }
  });

export const scaffold = (
  repoDir: string,
  options: ScaffoldOptions,
): Effect.Effect<ScaffoldResult, InitError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const prepared = yield* prepareScaffold(repoDir, options);
    const templateDir = yield* getTemplateDir(prepared.choices.templateName);
    const created = new Set(
      yield* writeScaffoldFiles(prepared.choices, templateDir),
    );
    yield* applyScaffoldEdits(prepared, created, options.createLabel ?? true);
    return {
      mainFilename: prepared.choices.mainFilename,
      updated: prepared.updated,
      createdFiles: [...created],
    };
  });

const configuredVcs = (value: unknown): Vcs | undefined =>
  value === "git" || value === "jj" ? value : undefined;

const configuredReviewAgent = (value: unknown): ReviewAgent | undefined =>
  value === "builtin" || value === "pr-agent" ? value : undefined;

/** The requested agent, then the config's, then init's default. */
const chooseAgent = (
  requested: AgentEntry | undefined,
  existing: ScaffoldConfig | undefined,
): AgentEntry | undefined =>
  requested ??
  (existing?.agent === undefined ? undefined : getAgent(existing.agent)) ??
  getAgent("opencode") ??
  listAgents()[0];

/** The requested sandbox provider, then the config's, then the host default. */
const chooseSandboxProvider = (
  requested: SandboxProviderEntry | undefined,
  existing: ScaffoldConfig | undefined,
): SandboxProviderEntry | undefined =>
  requested ??
  (existing?.sandboxProvider === undefined
    ? undefined
    : getSandboxProvider(existing.sandboxProvider)) ??
  defaultSandboxProviderEntry();

/** The requested issue tracker, then the config's, then github-issues. */
const chooseIssueTracker = (
  requested: IssueTrackerEntry | undefined,
  existing: ScaffoldConfig | undefined,
): IssueTrackerEntry | undefined =>
  requested ??
  (existing?.issueTracker === undefined
    ? undefined
    : getIssueTracker(existing.issueTracker)) ??
  getIssueTracker("github-issues") ??
  listIssueTrackers()[0];

/** The requested template when it is known, else the default template. */
const chooseTemplate = (
  requested: string | undefined,
  existing: ScaffoldConfig | undefined,
): string => {
  const candidate = requested ?? existing?.template;
  if (
    candidate !== undefined &&
    listTemplates().some((template) => template.name === candidate)
  ) {
    return candidate;
  }
  return DEFAULT_TEMPLATE;
};

/** The requested or configured VCS, else the repository's, else jj. */
const chooseVcs = (
  requested: Vcs | undefined,
  existing: ScaffoldConfig | undefined,
  repoDir: string,
): Effect.Effect<Vcs, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const configured = configuredVcs(requested) ?? configuredVcs(existing?.vcs);
    if (configured !== undefined) {
      return configured;
    }
    return (yield* detectRepoVcs(repoDir)) ?? "jj";
  });

/** The requested or configured review engine, else the default. */
const chooseReviewAgent = (
  requested: ReviewAgent | undefined,
  existing: ScaffoldConfig | undefined,
): ReviewAgent =>
  configuredReviewAgent(requested) ??
  configuredReviewAgent(existing?.reviewAgent) ??
  DEFAULT_REVIEW_AGENT;

/**
 * Create or update a workspace without prompts: the dashboard's entry point
 * into init. Values already in `.sandcastle/config.json` win over the
 * defaults, and the folder gets a colocated Jujutsu repo when it has no repo.
 */
export const initializeWorkspace = (
  repoDir: string,
  options: InitializeWorkspaceOptions = {},
): Effect.Effect<InitializeWorkspaceResult, InitError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const existing = yield* readScaffoldConfig(repoDir);
    const agent = chooseAgent(options.agent, existing);
    const sandboxProvider = chooseSandboxProvider(
      options.sandboxProvider,
      existing,
    );
    const issueTracker = chooseIssueTracker(options.issueTracker, existing);
    if (
      agent === undefined ||
      sandboxProvider === undefined ||
      issueTracker === undefined
    ) {
      return yield* new InitError({
        message:
          "No default agent, sandbox provider or issue tracker is registered.",
      });
    }
    const templateName = chooseTemplate(options.templateName, existing);
    const model = options.model ?? existing?.model ?? agent.defaultModel;
    const requestedVcs = yield* chooseVcs(options.vcs, existing, repoDir);
    const vcs = yield* ensureRepository(repoDir, requestedVcs);
    const reviewAgent = chooseReviewAgent(options.reviewAgent, existing);
    const result = yield* scaffold(repoDir, {
      agent,
      model,
      templateName,
      createLabel: false,
      issueTracker,
      sandboxProvider,
      ...(options.imageName === undefined
        ? {}
        : { imageName: options.imageName }),
      vcs,
      reviewAgent,
    });
    return { ...result, vcs };
  });
