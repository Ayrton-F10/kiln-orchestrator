/**
 * Provider-agnostic mount prep for the native sandbox providers (`bwrap()`,
 * `seatbelt()`): the mounts each sets up besides its private dirs, and the
 * host package caches it shares so an install reuses what the host already
 * downloaded.
 */

import { homedir } from "node:os";
import type { FileSystem } from "@effect/platform";
import { Effect } from "effect";
import type { IdentityMount } from "./identityMounts.js";
import {
  linkPackageCaches,
  sandboxPackageCaches,
} from "./packageCaches.js";
import type {
  PackageCacheSetting,
  ResolvedPackageCache,
} from "./packageCaches.js";

export type { PackageCacheSetting } from "./packageCaches.js";

/** The mounts a native sandbox sets up besides the private dirs. */
export interface NativeSandboxMounts {
  /** The mounts the user configured, resolved to host paths. */
  readonly userMounts: readonly IdentityMount[];
  /** Host caches, bind-mounted read-write at their own host paths. */
  readonly packageCaches: readonly ResolvedPackageCache[];
}

/**
 * Resolves the caches a native sandbox shares and links them into its private
 * home, so a tool finds each at its usual `$HOME` path.
 */
export const preparePackageCaches = (
  home: string,
  setting: PackageCacheSetting | undefined,
  cache: {
    readonly corePaths: readonly string[] | undefined;
    readonly repoDir: string;
  },
): Effect.Effect<
  readonly ResolvedPackageCache[],
  never,
  FileSystem.FileSystem
> =>
  Effect.gen(function* () {
    const caches = yield* sandboxPackageCaches(setting, cache.corePaths, {
      repoDir: cache.repoDir,
      home: homedir(),
      platform: process.platform,
    });
    yield* linkPackageCaches(home, caches);
    return caches;
  });
