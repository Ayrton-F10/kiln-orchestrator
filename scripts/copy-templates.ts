/**
 * Copy the template scaffolds and built-in orchestrate prompts from `src` to
 * `dist` after the build, replacing any existing copy.
 *
 * Uses Node.js fs APIs rather than `rm -rf` / `cp -r` so the build works
 * on Windows hosts (PowerShell has no `rm -rf`/`cp -r`) as well as on
 * macOS/Linux.
 */
import { cpSync, rmSync } from "node:fs";
import { join } from "node:path";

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

copyDir("templates", "Templates");
copyDir("orchestrate/prompts", "Orchestrate prompts");
