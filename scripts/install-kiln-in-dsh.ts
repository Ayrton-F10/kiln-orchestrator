#!/usr/bin/env -S npx tsx
import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { packArchives } from "./install-dsh-packages.js";
import type { InstallSource } from "./install-dsh-packages.js";
import { profilePatch, readProfile } from "./install-dsh-profile.js";
import {
  atomicWrite,
  configuredPath,
  errorCode,
  isRecord,
  run,
} from "./install-dsh-support.js";

const kilnDir = fileURLToPath(new URL("../", import.meta.url));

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
  readonly source: InstallSource;
}

/** The package names the combined Sandcastle distribution used. */
const legacyPackages = ["@ai-hero/sandcastle", "@ai-hero/kiln-dsh-panel"];

/** The dependencies the dsh Web profile declares. */
const profileDependencies = (dshHome: string): readonly string[] => {
  const path = join(dshHome, "profiles", "web", "package.json");
  if (!existsSync(path)) {
    return [];
  }
  const value: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!isRecord(value)) {
    return [];
  }
  const { dependencies } = value;
  return isRecord(dependencies) ? Object.keys(dependencies) : [];
};

interface RemoveLegacyOptions {
  readonly cli: string;
  readonly dshDir: string;
  readonly dshHome: string;
  readonly env: NodeJS.ProcessEnv;
}

const removeLegacyPackages = ({
  cli,
  dshDir,
  dshHome,
  env,
}: RemoveLegacyOptions): void => {
  const installed = profileDependencies(dshHome);
  const legacy = legacyPackages.filter((name) => installed.includes(name));
  if (legacy.length === 0) {
    return;
  }
  run({
    command: process.execPath,
    args: [cli, "plugin", "--profile", "web", "remove", ...legacy],
    cwd: dshDir,
    env,
  });
};

const installArchives = ({
  cli,
  dshDir,
  patch,
  dshHome,
  env,
  source,
}: InstallOptions): void => {
  const packDir = mkdtempSync(join(tmpdir(), "kiln-dsh-"));
  try {
    const cache = join(dshHome, "cache", "kiln");
    mkdirSync(cache, { recursive: true });
    const { kiln, panel } = packArchives({
      source,
      checkout: kilnDir,
      packDir,
      cache,
      env,
    });
    run({
      command: process.execPath,
      args: [cli, "plugin", "--profile", "web", "add", kiln, panel],
      cwd: dshDir,
      env,
    });
    removeLegacyPackages({ cli, dshDir, dshHome, env });
    const { text, mode } = readProfile(patch);
    const updated = profilePatch(text);
    if (updated !== text) {
      atomicWrite(patch, updated, mode);
    }
  } finally {
    rmSync(packDir, { force: true, recursive: true });
  }
};

const install = (dshDir: string, source: InstallSource): void => {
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
  if (source.kind === "checkout") {
    run({ command: "npm", args: ["run", "build"], cwd: kilnDir, env });
  }
  installArchives({ cli, dshDir, patch, dshHome, env, source });
  const origin = source.kind === "checkout" ? "this checkout" : source.spec;
  console.log(`Kiln from ${origin} is installed in the dsh Web profile.`);
  console.log(`Profile home: ${dshHome}`);
  console.log(`Set KILN_DSH_TOKEN_FILE to ${token} in both launch terminals.`);
};

const usage = (): void => {
  console.log(
    [
      "Usage:",
      "  npx tsx scripts/install-kiln-in-dsh.ts <dsh-checkout> --package <spec>",
      "  npx tsx scripts/install-kiln-in-dsh.ts <dsh-checkout> --checkout",
      "",
      "  --package @f10-io/kiln-orchestrator@<version>  Install a fixed published release.",
      "  --checkout                     Build and install the local checkout.",
    ].join("\n"),
  );
};

const [dshCheckout, ...rest] = process.argv.slice(2);
const helpOnly = dshCheckout === "--help" || dshCheckout === "-h";
const [mode, value] = rest;
let source: InstallSource | undefined;
if (rest.length === 1 && mode === "--checkout") {
  source = { kind: "checkout" };
} else if (
  rest.length === 2 &&
  mode === "--package" &&
  value !== undefined &&
  value !== ""
) {
  source = { kind: "package", spec: value };
} else if (rest.length === 1 && mode?.startsWith("--package=") === true) {
  const spec = mode.slice("--package=".length);
  if (spec !== "") {
    source = { kind: "package", spec };
  }
}
if (
  dshCheckout === undefined ||
  dshCheckout === "" ||
  helpOnly ||
  source === undefined
) {
  usage();
  process.exitCode = helpOnly ? 0 : 2;
} else {
  try {
    install(resolve(dshCheckout), source);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Kiln installation failed: ${message}`);
    process.exitCode = 1;
  }
}
