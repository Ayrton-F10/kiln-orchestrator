import { access } from "node:fs/promises";
import path from "node:path";
import { configDefaults, defineConfig } from "vitest/config";
import pkg from "./package.json" with { type: "json" };
import {
  DASHBOARD_UI_TESTS,
  E2E_TESTS,
  LOCAL_TESTS,
  TOOLING_TESTS,
} from "./scripts/lint-ratchet-config.ts";

// Three projects:
//
// - e2e:     tests/, the end-to-end tests. They import Sandcastle by package
//            name only; the alias below points each name at its src entry,
//            so they run against the source without a build.
// - tooling: tests of the repo's own scripts (scripts/, .sandcastle/). Not
//            part of the package, so out of scope for the e2e move.
// - legacy:  the unit tests next to the code in src/. They move to tests/
//            under the test ratchet (scripts/lint-ratchet.ts) and only shrink.
//
// tests/local/ is left out of all three: it needs real Docker and Podman, so
// `npm test` and CI never run it. vitest.local.config.ts runs it
// (`npm run test:local`), before a release.
//
// The e2e and tooling globs live in scripts/lint-ratchet-config.ts, which the
// test ratchet reads too.

const aliasesFor = async (
  packageName: string,
  exports: Readonly<Record<string, unknown>>,
  sourceFor: (subpath: string) => string,
) =>
  Promise.all(
    Object.keys(exports).map(async (subpath) => {
      const file = path.resolve(sourceFor(subpath));
      await access(file).catch(() => {
        throw new Error(`${packageName} exports "${subpath}" has no ${file}`);
      });
      const name =
        subpath === "." ? packageName : `${packageName}/${subpath.slice(2)}`;
      return {
        find: new RegExp(`^${name.replaceAll("/", String.raw`\/`)}$`, "u"),
        replacement: file,
      };
    }),
  );

/** Package names resolve to their src entry files, as a user would import them. */
export const entryAliases = [
  ...(await aliasesFor(pkg.name, pkg.exports, (subpath) =>
    subpath === "." ? "src/index.ts" : `src/${subpath.slice(2)}.ts`,
  )),
  ...(await aliasesFor(
    "@kiln/engine",
    {
      ".": {},
      "./sandboxes/bwrap": {},
      "./sandboxes/daytona": {},
      "./sandboxes/docker": {},
      "./sandboxes/e2b": {},
      "./sandboxes/modal": {},
      "./sandboxes/no-sandbox": {},
      "./sandboxes/podman": {},
      "./sandboxes/seatbelt": {},
      "./sandboxes/sprites": {},
      "./sandboxes/vercel": {},
    },
    (subpath) =>
      subpath === "."
        ? "src/kiln/engine/index.ts"
        : `src/${subpath.slice(2)}.ts`,
  )),
];

/** Off by default; scripts/coverage-gate.ts turns it on per run. */
export const coverage = {
  provider: "v8" as const,
  include: ["src/**/*.ts"],
  exclude: [
    "src/**/*.test.ts",
    "src/testSetup.ts",
    "src/testGlobalSetup.ts",
    "src/testSandbox.ts",
    "src/sandboxes/test-*.ts",
  ],
};

// Each project's workers get their own git config.
export const setupFiles = ["src/testSetup.ts"];

export default defineConfig({
  test: {
    // Root only, so it runs once: a project that `extends: true` would run it
    // again, nesting one private TMPDIR inside another.
    globalSetup: ["src/testGlobalSetup.ts"],
    coverage,
    projects: [
      {
        resolve: { alias: entryAliases },
        test: {
          name: "e2e",
          include: [...E2E_TESTS],
          exclude: [...configDefaults.exclude, ...LOCAL_TESTS],
          setupFiles,
        },
      },
      {
        test: {
          name: "tooling",
          setupFiles,
          include: [...TOOLING_TESTS],
          // `sandcastle` checks out worktrees under .sandcastle/worktrees/,
          // each a full copy of the repo. Their tests are not ours.
          exclude: [
            ...configDefaults.exclude,
            ".sandcastle/worktrees/**",
            ".sandcastle/workspaces/**",
          ],
        },
      },
      {
        test: {
          name: "legacy",
          include: ["src/**/*.test.ts"],
          exclude: [...configDefaults.exclude, "src/dashboard/ui/**"],
          setupFiles,
        },
      },
      {
        test: {
          name: "dashboard-ui",
          environment: "jsdom",
          setupFiles: ["./src/dashboard/ui/vitest.setup.ts"],
          include: [...DASHBOARD_UI_TESTS],
        },
      },
    ],
  },
});
