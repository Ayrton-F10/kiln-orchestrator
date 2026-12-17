// Import boundaries for the end-to-end tests. Run by `npm run lint`, and held
// to scripts/test-baseline.json by the test ratchet (scripts/lint-ratchet.ts).
// See .sandcastle/CODING_STANDARDS.md, "Where tests live".

import { fileURLToPath } from "node:url";

/**
 * The files behind package.json `exports`: the public API. Must match the
 * exports and tsup.config.ts `entry` (checked by scripts/entry-points.test.ts).
 */
export const ENTRY_POINTS =
  "^src/(index|dsh-dashboard|kiln/(server/(store|bootstrap)|client/dashboard))[.]ts$";
/** The internal Kiln execution engine entry points used by the fork tests. */
export const SANDCASTLE_ENTRY_POINTS =
  "^src/(kiln/engine/index|sandboxes/(docker|vercel|podman|daytona|e2b|modal|no-sandbox|bwrap|seatbelt|sprites))[.]ts$";
const KILN_ENTRY_POINT = "^packages/kiln/(src/index[.]ts|dist/index[.]d[.]ts)$";

/** @type {import('dependency-cruiser').IConfiguration} */
const config = {
  forbidden: [
    {
      name: "tests-only-public-api",
      comment:
        "Tests see each package through its public entry points, imported by package name (@f10-io/kiln-orchestrator, @f10-io/kiln-supervision, and the internal @kiln/engine test entry), and other files under tests/.",
      severity: "error",
      from: { path: "^tests/" },
      to: {
        dependencyTypesNot: [
          "npm",
          "npm-dev",
          "npm-optional",
          "npm-peer",
          "core",
        ],
        pathNot: [
          ENTRY_POINTS,
          SANDCASTLE_ENTRY_POINTS,
          KILN_ENTRY_POINT,
          "^@kiln/engine(?:/|$)",
          "^tests/",
        ],
      },
    },
    {
      name: "tests-import-by-package-name",
      comment:
        "Import the entry points by package name, not by a relative path into src/.",
      severity: "error",
      from: { path: "^tests/" },
      to: {
        path: [ENTRY_POINTS, SANDCASTLE_ENTRY_POINTS, KILN_ENTRY_POINT],
        dependencyTypesNot: ["aliased-tsconfig-paths"],
      },
    },
    {
      name: "kiln-engine-adapter-only",
      comment:
        "Only the Kiln adapters import the local execution engine. Feature code uses the adapters.",
      severity: "error",
      from: {
        path: "^src/",
        pathNot: ["^src/kiln/engine/", "^src/kiln/adapters/"],
      },
      to: { path: "^src/kiln/engine/" },
    },
    {
      name: "src-not-from-tests",
      comment: "Shipped code never imports from tests/.",
      severity: "error",
      from: { path: "^src/" },
      to: { path: "^tests/" },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    exclude: { path: "^(node_modules|dist)/" },
    // tests/tsconfig.json maps the package name to the src entry files, as
    // vitest.config.ts does at run time.
    // Absolute: TypeScript resolves `extends` wrongly from a relative name.
    tsConfig: {
      fileName: fileURLToPath(new URL("tests/tsconfig.json", import.meta.url)),
    },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "require", "node", "default", "types"],
      extensions: [".ts", ".js", ".mjs", ".json"],
    },
  },
};

export default config;
