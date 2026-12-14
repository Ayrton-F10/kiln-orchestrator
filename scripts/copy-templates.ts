/**
 * Copy the template scaffolds and built-in orchestrate prompts from `src` to
 * `dist` after the build, replacing any existing copy. The Sandcastle package
 * gets its own copy of the templates so its init command can scaffold them.
 *
 * Uses Node.js fs APIs rather than `rm -rf` / `cp -r` so the build works
 * on Windows hosts (PowerShell has no `rm -rf`/`cp -r`) as well as on
 * macOS/Linux.
 */
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";

const here = import.meta.dirname;

/** Replace one generated directory with its source counterpart. */
const copyDir = (
  relativePath: string,
  label: string,
  outDir: string = join(here, "..", "dist"),
): void => {
  const src = join(here, "..", "src", relativePath);
  const dest = join(outDir, relativePath);

  rmSync(dest, { recursive: true, force: true });
  cpSync(src, dest, { recursive: true });

  console.log(`✓ ${label} copied to ${outDir}/${relativePath}`);
};

const sandcastleDist = join(here, "..", "packages", "sandcastle", "dist");

copyDir("templates", "Templates");
copyDir("orchestrate/prompts", "Orchestrate prompts");
if (existsSync(sandcastleDist)) {
  mkdirSync(dirname(join(sandcastleDist, "templates")), { recursive: true });
  copyDir("templates", "Templates", sandcastleDist);
}
