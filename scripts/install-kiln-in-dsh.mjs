#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isSeq, parseDocument, stringify } from "yaml";

const kilnDir = fileURLToPath(new URL("../", import.meta.url));
const pluginName = "@ai-hero/sandcastle/dsh-dashboard";
const pluginId = "kiln-dashboard";
const panelName = "@ai-hero/kiln-dsh-panel";
const pluginRows = [
  { id: pluginId, name: pluginName, config: { port: 4747 } },
  { id: "kiln-panel", name: panelName },
];

function configuredPath(value, fallback) {
  const path = value?.trim() || fallback;
  return path.startsWith("~/") ? join(homedir(), path.slice(2)) : resolve(path);
}

function run(command, args, cwd, env, output = "inherit") {
  const result = spawnSync(command, args, {
    cwd,
    env,
    stdio: ["ignore", output, "inherit"],
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `${command} ${args.join(" ")} failed (${result.signal ?? result.status})`,
    );
  }
}

function profilePatch(text) {
  const document = parseDocument(text, {
    // Cordis uses !!js for unevaluated expressions. Keep those tagged scalars.
    customTags: [{ tag: "tag:yaml.org,2002:js", resolve: (value) => value }],
  });
  const [error] = [...document.errors, ...document.warnings];
  if (error) throw error;
  if (document.contents === null) {
    document.contents = document.createNode([{ insert: pluginRows }]);
    return document.toString();
  }
  if (!isSeq(document.contents)) {
    throw new Error("The dsh profile patch must be a YAML list.");
  }
  const rows = document.toJS().flatMap((patch) => patch?.insert ?? []);
  const missing = pluginRows.filter((plugin) => {
    const installed = rows.filter((row) => row?.name === plugin.name);
    if (
      installed.length > 1 ||
      rows.some((row) => row?.id === plugin.id && row.name !== plugin.name)
    ) {
      throw new Error(
        `The dsh profile has conflicting rows for ${plugin.name}.`,
      );
    }
    return installed.length === 0;
  });
  if (missing.length === 0) return text;
  const entry = { insert: missing };
  // Keep the original formatting of a nonempty block list.
  if (!document.contents.flow) {
    const newline = text.includes("\r\n") ? "\r\n" : "\n";
    const [start, , end] = document.contents.range;
    const indent = start - (text.lastIndexOf("\n", start - 1) + 1);
    const row = stringify([entry])
      .trimEnd()
      .split("\n")
      .map((line) => " ".repeat(indent) + line)
      .join(newline);
    const prefix = text.slice(0, end);
    return `${prefix}${prefix.endsWith("\n") ? "" : newline}${row}${newline}${text.slice(end)}`;
  }
  document.add(entry);
  if (document.contents.items.length === 1) document.contents.flow = false;
  return document.toString();
}

function readProfile(path) {
  try {
    return {
      text: readFileSync(path, "utf8"),
      mode: statSync(path).mode & 0o777,
    };
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return { text: "", mode: 0o644 };
  }
}

function atomicWrite(path, contents, mode) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, contents, { flag: "wx", mode });
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}

function pack(cwd, packDir, cache, env) {
  mkdirSync(packDir);
  run(
    "npm",
    ["pack", "--ignore-scripts", "--silent", "--pack-destination", packDir],
    cwd,
    env,
    "ignore",
  );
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
}

function prepareToken(path) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  try {
    writeFileSync(path, `${randomBytes(32).toString("hex")}\n`, {
      flag: "wx",
      mode: 0o600,
    });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  if (!/^[A-Za-z0-9_-]{32,}$/u.test(readFileSync(path, "utf8").trim())) {
    throw new Error(
      `Invalid token in ${path}. Set KILN_DSH_TOKEN_FILE to a valid token file or a new path.`,
    );
  }
}

function install(dshDir) {
  const cli = join(dshDir, "apps", "cli", "lib", "bin.js");
  if (!existsSync(cli))
    throw new Error(
      `Built dsh launcher missing at ${cli}. Build DeepSeek Harness first.`,
    );
  const dshHome = configuredPath(process.env.DSH_HOME, join(homedir(), ".dsh"));
  const token = configuredPath(
    process.env.KILN_DSH_TOKEN_FILE,
    join(homedir(), ".config", "kiln", "dsh-token"),
  );
  const patch = join(dshHome, "profiles", "web", "cordis.patch.yml");
  const env = {
    ...process.env,
    DSH_HOME: dshHome,
    PATH: [dirname(process.execPath), process.env.PATH]
      .filter(Boolean)
      .join(delimiter),
  };

  run(process.execPath, [cli, "--version"], dshDir, env);
  profilePatch(readProfile(patch).text);
  prepareToken(token);
  run("npm", ["run", "build"], kilnDir, env);

  const packDir = mkdtempSync(join(tmpdir(), "kiln-dsh-"));
  try {
    const cache = join(dshHome, "cache", "kiln");
    mkdirSync(cache, { recursive: true });
    const kiln = pack(kilnDir, join(packDir, "kiln"), cache, env);
    const panel = pack(
      join(kilnDir, "dist", "dsh-panel"),
      join(packDir, "panel"),
      cache,
      env,
    );
    run(
      process.execPath,
      [cli, "plugin", "--profile", "web", "add", kiln, panel],
      dshDir,
      env,
    );

    const { text, mode } = readProfile(patch);
    const updated = profilePatch(text);
    if (updated !== text) atomicWrite(patch, updated, mode);
  } finally {
    rmSync(packDir, { force: true, recursive: true });
  }

  console.log(`Kiln is installed in the dsh Web profile at ${dshHome}.`);
  console.log(`Set KILN_DSH_TOKEN_FILE to ${token} in both launch terminals.`);
}

const [dshCheckout, ...extraArgs] = process.argv.slice(2);
if (!dshCheckout || extraArgs.length || dshCheckout === "--help") {
  console.log(
    "Usage: node scripts/install-kiln-in-dsh.mjs /path/to/deepseek-harness",
  );
  process.exitCode = dshCheckout === "--help" && extraArgs.length === 0 ? 0 : 2;
} else {
  try {
    install(resolve(dshCheckout));
  } catch (error) {
    console.error(`Kiln installation failed: ${error.message}`);
    process.exitCode = 1;
  }
}
