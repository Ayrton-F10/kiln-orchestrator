import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { atomicWrite, run } from "./install-dsh-support.js";

export type InstallSource =
  | { readonly kind: "checkout" }
  | { readonly kind: "package"; readonly spec: string };

interface PackOptions {
  readonly cwd: string;
  readonly packDir: string;
  readonly cache: string;
  readonly env: NodeJS.ProcessEnv;
  /** A package specifier such as `@f10-io/kiln-orchestrator@0.16.0`. Defaults to `cwd`. */
  readonly spec?: string;
}

const pack = ({ cwd, packDir, cache, env, spec }: PackOptions): string => {
  mkdirSync(packDir);
  run({
    command: "npm",
    args: [
      "pack",
      ...(spec === undefined ? [] : [spec]),
      "--ignore-scripts",
      "--silent",
      "--pack-destination",
      packDir,
    ],
    cwd,
    env,
    output: "ignore",
  });
  const [filename, ...remaining] = readdirSync(packDir).filter((file) =>
    file.endsWith(".tgz"),
  );
  if (filename === undefined || remaining.length > 0) {
    throw new Error("npm pack did not produce exactly one Kiln archive.");
  }
  const archive = readFileSync(join(packDir, filename));
  const digest = createHash("sha256").update(archive).digest("hex");
  // Pin by content so a local rebuild can replace an archive of the same version.
  const tarball = join(cache, `${digest}.tgz`);
  atomicWrite(tarball, archive, 0o644);
  return tarball;
};

interface PackArchivesOptions {
  readonly source: InstallSource;
  readonly checkout: string;
  readonly packDir: string;
  readonly cache: string;
  readonly env: NodeJS.ProcessEnv;
}

/** Pack the CLI and its dsh panel from a release or from a checkout. */
export const packArchives = ({
  source,
  checkout,
  packDir,
  cache,
  env,
}: PackArchivesOptions): { readonly kiln: string; readonly panel: string } => {
  const panel = (cwd: string): string =>
    pack({ cwd, packDir: join(packDir, "panel"), cache, env });
  if (source.kind === "checkout") {
    return {
      kiln: pack({ cwd: checkout, packDir: join(packDir, "kiln"), cache, env }),
      panel: panel(join(checkout, "dist", "dsh-panel")),
    };
  }
  const kiln = pack({
    cwd: checkout,
    packDir: join(packDir, "kiln"),
    cache,
    env,
    spec: source.spec,
  });
  const extracted = join(packDir, "package");
  mkdirSync(extracted);
  run({
    command: "tar",
    args: ["-xzf", kiln, "-C", extracted],
    cwd: packDir,
    env,
    output: "ignore",
  });
  const panelSource = join(extracted, "package", "dist", "dsh-panel");
  if (!existsSync(join(panelSource, "package.json"))) {
    throw new Error(`${source.spec} has no dist/dsh-panel.`);
  }
  return { kiln, panel: panel(panelSource) };
};
