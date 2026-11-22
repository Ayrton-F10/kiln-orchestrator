/**
 * The host package caches a sandbox shares with the host.
 *
 * A native sandbox gives the agent a private home, so `~/.npm`, `~/.cache/pip`
 * and `~/.cargo` are empty inside it, and every install re-downloads what the
 * host already downloaded. Mounting the host's caches fixes that: the tool
 * finds its cache at its usual `$HOME` path, and the install reuses the
 * packages already there.
 *
 * The cost is that a mounted cache is host state: the agent can read it and
 * write to it, and it can hold private package contents.
 *
 * Provider-agnostic: it resolves paths, never mount instructions. The native
 * providers mount a cache at its host path and link it into the sandbox home;
 * the image-based providers mount it at the container home.
 */

import { FileSystem } from "@effect/platform";
import { Effect } from "effect";
import { isAbsolute, relative, resolve } from "node:path";
import { dirname, join } from "node:path";
import { z } from "zod";
import {
  detectProjectToolchainNeeds,
  packageCacheDirs,
  projectPackageCaches,
} from "./projectToolchain.js";

/**
 * How a project asks for its package caches: `true` to detect them from the
 * project's manifests, a list of host paths, or `false` for none.
 */
export type PackageCacheSetting = boolean | readonly string[];

/** A host cache dir, and where it sits relative to the host home. */
export interface ResolvedPackageCache {
  /** The host path, absolute. */
  readonly hostPath: string;
  /**
   * The path relative to the host home, e.g. `.npm`. Undefined when the
   * cache is outside the home, and so gets no link inside the sandbox.
   */
  readonly relativePath: string | undefined;
}

/** The path relative to `home`, or undefined when it is outside the home. */
export const relativeToHome = (
  path: string,
  home: string,
): string | undefined => {
  const rel = relative(home, path);
  if (rel === "" || rel === ".." || rel.startsWith(`..${"/"}`)) {
    return undefined;
  }
  return isAbsolute(rel) ? undefined : rel;
};

/** A user-written path: `~` is the home, a relative path is from the cwd. */
const expandPath = (path: string, home: string): string => {
  if (path === "~") {
    return home;
  }
  if (path.startsWith("~/")) {
    return resolve(home, path.slice(2));
  }
  return isAbsolute(path) ? path : resolve(process.cwd(), path);
};

/** The caches for host paths the core already resolved. */
export const packageCachesFromHostPaths = (
  paths: readonly string[],
  home: string,
): ResolvedPackageCache[] =>
  paths.map((hostPath) => ({
    hostPath,
    relativePath: relativeToHome(hostPath, home),
  }));

/** The cache dirs the project's manifests and package manager name. */
const autoDetectedCachePaths = (options: {
  readonly repoDir: string;
  readonly home: string;
  readonly platform: NodeJS.Platform;
}): Effect.Effect<string[], never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const needs = yield* detectProjectToolchainNeeds(options.repoDir);
    return projectPackageCaches(needs.toolchains, needs.packageManager).flatMap(
      (tool) => packageCacheDirs(tool, options),
    );
  });

/**
 * The caches a setting asks for: the host dirs that exist. `true` detects
 * them from the project's manifests, a list names them, `false` asks for
 * none. A path that doesn't exist on the host is left out — there is nothing
 * to share.
 */
export const resolvePackageCaches = (
  setting: PackageCacheSetting,
  options: {
    /** The repo the sandbox runs in: its manifests decide the caches. */
    readonly repoDir: string;
    /** The host home dir, which the caches resolve against. */
    readonly home: string;
    /** The host platform, which decides the cache layout. */
    readonly platform: NodeJS.Platform;
  },
): Effect.Effect<ResolvedPackageCache[], never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    if (setting === false) {
      return [];
    }
    const fs = yield* FileSystem.FileSystem;
    const paths =
      setting === true
        ? yield* autoDetectedCachePaths(options)
        : setting.map((path) => expandPath(path, options.home));
    const existing = yield* Effect.all(
      paths.map((path) =>
        Effect.map(
          fs.exists(path).pipe(Effect.orElseSucceed(() => false)),
          (exists) => (exists ? path : undefined),
        ),
      ),
    );
    return existing
      .filter((path): path is string => path !== undefined)
      .map((hostPath) => ({
        hostPath,
        relativePath: relativeToHome(hostPath, options.home),
      }));
  });

/**
 * The caches a sandbox shares: the provider's own setting when it has one,
 * else the project's setting, already resolved by the core.
 */
export const sandboxPackageCaches = (
  setting: PackageCacheSetting | undefined,
  corePaths: readonly string[] | undefined,
  options: {
    /** The repo the sandbox runs in: its manifests decide the caches. */
    readonly repoDir: string;
    /** The host home dir, which the caches resolve against. */
    readonly home: string;
    /** The host platform, which decides the cache layout. */
    readonly platform: NodeJS.Platform;
  },
): Effect.Effect<ResolvedPackageCache[], never, FileSystem.FileSystem> =>
  setting === undefined
    ? Effect.succeed(packageCachesFromHostPaths(corePaths ?? [], options.home))
    : resolvePackageCaches(setting, options);

/**
 * Links each cache into the sandbox's home, so a tool finds it at its usual
 * `$HOME` path. A cache outside the home gets no link: it is mounted at its
 * host path, and the tool is told where it is.
 */
export const linkPackageCaches = (
  home: string,
  caches: readonly ResolvedPackageCache[],
): Effect.Effect<void, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    for (const cache of caches) {
      if (cache.relativePath === undefined) {
        continue;
      }
      const link = join(home, cache.relativePath);
      yield* fs
        .makeDirectory(dirname(link), { recursive: true })
        .pipe(Effect.catchAll(() => Effect.void));
      yield* fs
        .symlink(cache.hostPath, link)
        .pipe(Effect.catchAll(() => Effect.void));
    }
  });

/**
 * The mounts a container gets for the caches: the host dir at the container
 * home, where the tool looks for it. A cache outside the home keeps its host
 * path, since the container has no home-relative path for it.
 */
export const packageCacheMounts = (
  caches: readonly ResolvedPackageCache[],
  sandboxHomedir: string,
): readonly {
  hostPath: string;
  sandboxPath: string;
  readonly?: boolean;
}[] =>
  caches.map((cache) => ({
    hostPath: cache.hostPath,
    sandboxPath:
      cache.relativePath === undefined
        ? cache.hostPath
        : `${sandboxHomedir}/${cache.relativePath}`,
  }));

/** The `packageCaches` key of `.sandcastle/config.json`. */
const configSchema = z.object({
  packageCaches: z.union([z.boolean(), z.array(z.string())]).optional(),
});

/**
 * The project's `packageCaches` setting, or undefined when the project has
 * none: no config file, no key, or a file that isn't the shape we expect.
 */
export const readPackageCacheSetting = (
  repoDir: string,
): Effect.Effect<
  PackageCacheSetting | undefined,
  never,
  FileSystem.FileSystem
> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const text = yield* fs
      .readFileString(join(repoDir, ".sandcastle", "config.json"))
      .pipe(Effect.catchAll(() => Effect.succeed(undefined)));
    if (text === undefined) {
      return undefined;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return undefined;
    }
    const config = configSchema.safeParse(parsed);
    return config.success ? config.data.packageCaches : undefined;
  });

/**
 * The host cache dirs the project shares with its sandboxes: the setting in
 * `.sandcastle/config.json`, resolved to the dirs that exist. A project with
 * no setting shares none.
 */
export const resolveProjectPackageCaches = (
  repoDir: string,
  options: {
    /** The host home dir, which the caches resolve against. */
    readonly home: string;
    /** The host platform, which decides the cache layout. */
    readonly platform: NodeJS.Platform;
  },
): Effect.Effect<string[], never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const setting = yield* readPackageCacheSetting(repoDir);
    if (setting === undefined) {
      return [];
    }
    const caches = yield* resolvePackageCaches(setting, {
      repoDir,
      ...options,
    });
    return caches.map((cache) => cache.hostPath);
  });
