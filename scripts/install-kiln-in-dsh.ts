#!/usr/bin/env -S npx tsx
import { createHash, randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { profilePatch, readProfile } from "./install-dsh-profile.js";
import {
  atomicWrite,
  configuredPath,
  errorCode,
  run,
} from "./install-dsh-support.js";

const kilnDir = fileURLToPath(new URL("../", import.meta.url));

interface PackOptions {
  readonly cwd: string;
  readonly packDir: string;
  readonly cache: string;
  readonly env: NodeJS.ProcessEnv;
}

const pack = ({ cwd, packDir, cache, env }: PackOptions): string => {
  mkdirSync(packDir);
  run({
    command: "npm",
    args: [
      "pack",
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

const prepareToken = (path: string): void => {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  try {
    writeFileSync(path, `${randomBytes(32).toString("hex")}\n`, {
      flag: "wx",
      mode: 0o600,
    });
  } catch (error) {
    if (errorCode(error) !== "EEXIST") {
      throw error;
    }
  }
  if (!/^[A-Za-z0-9_-]{32,}$/u.test(readFileSync(path, "utf8").trim())) {
    throw new Error(
      `Invalid token in ${path}. Set KILN_DSH_TOKEN_FILE to a valid token file or a new path.`,
    );
  }
};

const installPaths = (): { dshHome: string; token: string; patch: string } => {
  const dshHome = configuredPath(process.env.DSH_HOME, join(homedir(), ".dsh"));
  const token = configuredPath(
    process.env.KILN_DSH_TOKEN_FILE,
    join(homedir(), ".config", "kiln", "dsh-token"),
  );
  return {
    dshHome,
    token,
    patch: join(dshHome, "profiles", "web", "cordis.patch.yml"),
  };
};

const installEnvironment = (dshHome: string): NodeJS.ProcessEnv => ({
  ...process.env,
  DSH_HOME: dshHome,
  PATH: [dirname(process.execPath), process.env.PATH ?? ""]
    .filter((part) => part !== "")
    .join(delimiter),
});

interface InstallOptions {
  readonly cli: string;
  readonly dshDir: string;
  readonly patch: string;
  readonly dshHome: string;
  readonly env: NodeJS.ProcessEnv;
}

const installArchives = ({
  cli,
  dshDir,
  patch,
  dshHome,
  env,
}: InstallOptions): void => {
  const packDir = mkdtempSync(join(tmpdir(), "kiln-dsh-"));
  try {
    const cache = join(dshHome, "cache", "kiln");
    mkdirSync(cache, { recursive: true });
    const kiln = pack({
      cwd: kilnDir,
      packDir: join(packDir, "kiln"),
      cache,
      env,
    });
    const panel = pack({
      cwd: join(kilnDir, "dist", "dsh-panel"),
      packDir: join(packDir, "panel"),
      cache,
      env,
    });
    run({
      command: process.execPath,
      args: [cli, "plugin", "--profile", "web", "add", kiln, panel],
      cwd: dshDir,
      env,
    });
    const { text, mode } = readProfile(patch);
    const updated = profilePatch(text);
    if (updated !== text) {
      atomicWrite(patch, updated, mode);
    }
  } finally {
    rmSync(packDir, { force: true, recursive: true });
  }
};

const install = (dshDir: string): void => {
  const cli = join(dshDir, "apps", "cli", "lib", "bin.js");
  if (!existsSync(cli)) {
    throw new Error(
      `Built dsh launcher missing at ${cli}. Build DeepSeek Harness first.`,
    );
  }
  const { dshHome, token, patch } = installPaths();
  const env = installEnvironment(dshHome);
  run({
    command: process.execPath,
    args: [cli, "--version"],
    cwd: dshDir,
    env,
  });
  profilePatch(readProfile(patch).text);
  prepareToken(token);
  run({ command: "npm", args: ["run", "build"], cwd: kilnDir, env });
  installArchives({ cli, dshDir, patch, dshHome, env });
  console.log(`Kiln is installed in the dsh Web profile at ${dshHome}.`);
  console.log(`Set KILN_DSH_TOKEN_FILE to ${token} in both launch terminals.`);
};

const [dshCheckout, ...extraArgs] = process.argv.slice(2);
const helpOnly = dshCheckout === "--help" && extraArgs.length === 0;
if (
  dshCheckout === undefined ||
  dshCheckout === "" ||
  extraArgs.length > 0 ||
  dshCheckout === "--help"
) {
  console.log(
    "Usage: npx tsx scripts/install-kiln-in-dsh.ts /path/to/deepseek-harness",
  );
  process.exitCode = helpOnly ? 0 : 2;
} else {
  try {
    install(resolve(dshCheckout));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Kiln installation failed: ${message}`);
    process.exitCode = 1;
  }
}
