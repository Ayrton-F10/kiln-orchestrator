/**
 * What a project needs from the host: the language toolchains its manifests
 * name, and where each tool's package cache lives.
 *
 * A native sandbox has no image, so nothing is pre-baked: the agent runs the
 * host's tools, and the host's package caches are invisible unless they are
 * mounted. A cache dir the host has already filled is what stops every
 * install from re-downloading what the host already has.
 *
 * Provider-agnostic: it reads manifests and returns paths, never mount
 * instructions. The native sandbox providers mount the caches; the
 * image-based providers pre-bake the toolchains.
 */

import { FileSystem } from "@effect/platform";
import { Effect } from "effect";
import { join } from "node:path";

/** The language toolchains a project can use. */
export type ProjectToolchain = "node" | "python" | "rust" | "go" | "java";

/** The JavaScript package managers, whose choice follows the project. */
export type ProjectPackageManager = "npm" | "pnpm" | "yarn" | "bun";

/** Every tool with a package cache a sandbox can share with the host. */
export type PackageCacheTool =
  | ProjectPackageManager
  | "cargo"
  | "pip"
  | "uv"
  | "go"
  | "gradle"
  | "maven";

/** The manifests that name each toolchain. */
const TOOLCHAIN_MANIFESTS: Record<ProjectToolchain, readonly string[]> = {
  node: ["package.json"],
  python: ["pyproject.toml", "requirements.txt", "Pipfile"],
  rust: ["Cargo.toml"],
  go: ["go.mod"],
  java: ["pom.xml", "build.gradle", "build.gradle.kts"],
};

/** The lockfile each JavaScript package manager writes. */
const PACKAGE_MANAGER_LOCKFILES: Record<
  ProjectPackageManager,
  readonly string[]
> = {
  npm: ["package-lock.json", "npm-shrinkwrap.json"],
  pnpm: ["pnpm-lock.yaml"],
  yarn: ["yarn.lock"],
  bun: ["bun.lock", "bun.lockb"],
};

const isPackageManager = (name: string): name is ProjectPackageManager =>
  name === "npm" || name === "pnpm" || name === "yarn" || name === "bun";

/**
 * The toolchains the given manifest files name: a `package.json` means Node, a
 * `pyproject.toml` means Python, and so on. A project with no manifest for a
 * toolchain doesn't use it.
 */
export const toolchainsFor = (
  manifests: readonly string[],
): readonly ProjectToolchain[] =>
  (Object.keys(TOOLCHAIN_MANIFESTS) as ProjectToolchain[]).filter((toolchain) =>
    TOOLCHAIN_MANIFESTS[toolchain].some((manifest) =>
      manifests.includes(manifest),
    ),
  );

/**
 * The JavaScript package manager a project uses: its `packageManager` field
 * first, then its lockfile, then npm. A project with no JavaScript manifest
 * at all is npm's, so the answer is never empty.
 */
export const packageManagerFor = (args: {
  /** The `packageManager` field of the project's package.json, if it has one. */
  readonly packageManagerField?: string | undefined;
  /** The lockfile names present in the project. */
  readonly lockfiles?: readonly string[] | undefined;
}): ProjectPackageManager => {
  const field = args.packageManagerField?.split("@")[0];
  if (field !== undefined && isPackageManager(field)) {
    return field;
  }
  const lockfiles = args.lockfiles ?? [];
  const manager = (
    Object.keys(PACKAGE_MANAGER_LOCKFILES) as ProjectPackageManager[]
  ).find((candidate) =>
    PACKAGE_MANAGER_LOCKFILES[candidate].some((file) =>
      lockfiles.includes(file),
    ),
  );
  return manager ?? "npm";
};

/**
 * The host dirs a tool's package cache lives in, for `platform`. A tool may
 * have more than one: yarn keeps a classic cache and a Berry cache.
 *
 * The paths are resolved against `home`, so a caller gets absolute host dirs
 * it can mount.
 */
export const packageCacheDirs = (
  tool: PackageCacheTool,
  options: {
    /** The host home dir the paths resolve against. */
    readonly home: string;
    /** The host platform, which decides the cache layout. */
    readonly platform: NodeJS.Platform;
  },
): readonly string[] => {
  const { home, platform } = options;
  const mac = platform === "darwin";
  const dirs = (relative: readonly string[]): string[] =>
    relative.map((path) => join(home, path));
  switch (tool) {
    case "npm": {
      return dirs([".npm"]);
    }
    case "pnpm": {
      return dirs([mac ? "Library/pnpm/store" : ".local/share/pnpm/store"]);
    }
    case "yarn": {
      return dirs([
        mac ? "Library/Caches/Yarn" : ".cache/yarn",
        ".yarn/berry/cache",
      ]);
    }
    case "bun": {
      return dirs([".bun/install/cache"]);
    }
    case "cargo": {
      return dirs([".cargo"]);
    }
    case "pip": {
      return dirs([mac ? "Library/Caches/pip" : ".cache/pip"]);
    }
    case "uv": {
      return dirs([".cache/uv"]);
    }
    case "go": {
      return dirs(["go/pkg/mod"]);
    }
    case "gradle": {
      return dirs([".gradle"]);
    }
    case "maven": {
      return dirs([".m2/repository"]);
    }
  }
};

/** The package managers each toolchain's cache belongs to. */
const CACHE_TOOLS: Record<ProjectToolchain, readonly PackageCacheTool[]> = {
  node: [],
  python: ["pip", "uv"],
  rust: ["cargo"],
  go: ["go"],
  java: ["gradle", "maven"],
};

/**
 * The caches a project can share with the host: the JavaScript package
 * manager's, plus the ones each of its toolchains uses.
 */
export const projectPackageCaches = (
  toolchains: readonly ProjectToolchain[],
  packageManager: ProjectPackageManager,
): readonly PackageCacheTool[] => [
  packageManager,
  ...toolchains.flatMap((toolchain) => CACHE_TOOLS[toolchain]),
];

/** Whether `dir` holds `name`. */
const hasFile = (
  fs: FileSystem.FileSystem,
  dir: string,
  name: string,
): Effect.Effect<boolean> =>
  fs.exists(join(dir, name)).pipe(Effect.orElseSucceed(() => false));

/** The `packageManager` field of a `package.json`, or undefined. */
const readPackageManagerField = (
  fs: FileSystem.FileSystem,
  repoDir: string,
): Effect.Effect<string | undefined> =>
  fs.readFileString(join(repoDir, "package.json")).pipe(
    Effect.map((text) => {
      try {
        const parsed: unknown = JSON.parse(text);
        if (
          typeof parsed !== "object" ||
          parsed === null ||
          Array.isArray(parsed)
        ) {
          return undefined;
        }
        const field = (parsed as Record<string, unknown>)["packageManager"];
        return typeof field === "string" ? field : undefined;
      } catch {
        return undefined;
      }
    }),
    Effect.catchAll(() => Effect.succeed(undefined)),
  );

/** What a project needs from the host: its toolchains and its package manager. */
export interface ProjectToolchainNeeds {
  /** The language toolchains the project's manifests name. */
  readonly toolchains: readonly ProjectToolchain[];
  /** The JavaScript package manager the project uses. */
  readonly packageManager: ProjectPackageManager;
  /** The manifest and lockfile names present in the project. */
  readonly files: readonly string[];
}

/**
 * What the project in `repoDir` needs from the host: the toolchains its
 * manifests name, the package manager it uses, and the manifest and lockfile
 * names it has.
 */
export const detectProjectToolchainNeeds = (
  repoDir: string,
): Effect.Effect<ProjectToolchainNeeds, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const manifests = yield* Effect.all(
      [
        ...Object.values(TOOLCHAIN_MANIFESTS).flat(),
        ...Object.values(PACKAGE_MANAGER_LOCKFILES).flat(),
      ].map((name) =>
        Effect.map(hasFile(fs, repoDir, name), (exists) =>
          exists ? name : undefined,
        ),
      ),
    ).pipe(
      Effect.map((names) =>
        names.filter((name): name is string => name !== undefined),
      ),
    );
    const packageManagerField = yield* readPackageManagerField(fs, repoDir);
    return {
      toolchains: toolchainsFor(manifests),
      packageManager: packageManagerFor({
        packageManagerField,
        lockfiles: manifests,
      }),
      files: manifests,
    };
  });
