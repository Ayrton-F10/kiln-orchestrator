// Publish `@f10-io/kiln-orchestrator` from this machine and install the exact version.
// Without flags it runs the preflight only. `npm run publish:kiln -- --publish --yes`
// runs the checks, publishes Kiln, and installs it. Kiln consumes the upstream
// `@ai-hero/sandcastle` package; this repository does not publish it.
// See docs/agents/releasing.md.

import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import {
  PACKAGE,
  UPSTREAM_PACKAGE,
  confirmPublish,
  dshCheckout,
  fail,
  kilnEngineDependency,
  pendingChangesets,
  publishedVersions,
  readPackage,
  run,
  tryCapture,
} from "./publish-kiln-support.js";
import type { PackageInfo } from "./publish-kiln-support.js";

const DEFAULT_DSH = join(homedir(), "projects", "deepseek-harness");

interface Options {
  readonly publish: boolean;
  readonly yes: boolean;
  readonly skipLocal: boolean;
  readonly install: boolean;
  readonly dsh: string | undefined;
  readonly otp: string | undefined;
  readonly tag: string;
  readonly allowPendingChangesets: boolean;
  readonly help: boolean;
}

const usage = (): void => {
  console.log(
    [
      "Usage: npm run publish:kiln -- [options]",
      "",
      "Without --publish, the script runs the preflight and stops.",
      "",
      "  --publish                    Run the checks, publish and install.",
      "  --yes                        Do not ask for confirmation.",
      "  --skip-local                 Skip npm run test:local.",
      "  --no-install                 Do not install the published version.",
      "  --dsh <path>                 DeepSeek Harness checkout for the dsh install.",
      "  --otp <code>                 npm one-time password.",
      "  --tag <tag>                  npm dist-tag. Default: latest.",
      "  --allow-pending-changesets   Publish with unreleased changesets.",
      "  --help                       Show this text.",
    ].join("\n"),
  );
};

const parseCli = (): Options => {
  const { values } = parseArgs({
    options: {
      publish: { type: "boolean", default: false },
      yes: { type: "boolean", default: false },
      "skip-local": { type: "boolean", default: false },
      "no-install": { type: "boolean", default: false },
      dsh: { type: "string" },
      otp: { type: "string" },
      tag: { type: "string", default: "latest" },
      "allow-pending-changesets": { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
    strict: true,
  });
  return {
    publish: values.publish,
    yes: values.yes,
    skipLocal: values["skip-local"],
    install: !values["no-install"],
    dsh: values.dsh,
    otp: values.otp,
    tag: values.tag,
    allowPendingChangesets: values["allow-pending-changesets"],
    help: values.help,
  };
};

const dependencyProblems = (): string[] => {
  const dependency = kilnEngineDependency();
  if (dependency === undefined || dependency === "") {
    return [`${PACKAGE} must declare a ${UPSTREAM_PACKAGE} dependency.`];
  }
  return [];
};

const packageProblems = (pkg: PackageInfo, options: Options): string[] => {
  const problems: string[] = [];
  if (pkg.name !== PACKAGE) {
    problems.push(`package.json name is ${pkg.name}, expected ${PACKAGE}.`);
  }
  if (pkg.version.includes("-") && options.tag === "latest") {
    problems.push("A prerelease version needs --tag <tag>, not latest.");
  }
  const pending = pendingChangesets();
  if (pending.length > 0 && !options.allowPendingChangesets) {
    problems.push(
      `Unreleased changesets exist: ${pending.join(", ")}. Merge the Version Packages PR first, or pass --allow-pending-changesets.`,
    );
  }
  if (publishedVersions(PACKAGE).includes(pkg.version)) {
    problems.push(`${PACKAGE}@${pkg.version} is already published.`);
  }
  problems.push(...dependencyProblems());
  return problems;
};

const environmentProblems = (): string[] => {
  const problems: string[] = [];
  if (tryCapture("npm", ["whoami"]).code !== 0) {
    problems.push("npm is not logged in. Run npm login.");
  }
  const status = tryCapture("git", ["status", "--porcelain"]);
  if (status.code !== 0) {
    problems.push(`git status failed:\n${status.stderr}`);
  } else if (status.stdout.trim() !== "") {
    problems.push(
      "The working tree is not clean. Commit or stash the changes.",
    );
  }
  return problems;
};

const checkPreflight = (pkg: PackageInfo, options: Options): void => {
  const problems = [...packageProblems(pkg, options), ...environmentProblems()];
  if (problems.length > 0) {
    fail(problems.map((problem) => `- ${problem}`).join("\n"));
  }
  console.log(`Preflight passed for ${PACKAGE}@${pkg.version}.`);
  if (options.skipLocal) {
    console.log(
      "Warning: --skip-local is set. The local Docker/Podman tests will not run.",
    );
  }
};

const runChecks = (options: Options): void => {
  run("npm", ["run", "typecheck"]);
  run("npm", ["test"]);
  if (!options.skipLocal) {
    run("npm", ["run", "test:local"]);
  }
  run("npm", ["run", "build"]);
};

const publish = (version: string, options: Options): void => {
  const args = [
    "publish",
    "--ignore-scripts",
    "--access",
    "public",
    "--tag",
    options.tag,
  ];
  if (options.otp !== undefined && options.otp !== "") {
    args.push("--otp", options.otp);
  }
  run("npm", args);
  console.log(`Published ${PACKAGE}@${version} with tag ${options.tag}.`);
};

const waitForVersion = async (
  packageName: string,
  version: string,
  attempt = 0,
): Promise<void> => {
  if (publishedVersions(packageName).includes(version)) {
    console.log(`The registry reports ${packageName}@${version}.`);
    return;
  }
  if (attempt >= 30) {
    fail(
      `The registry did not report ${packageName}@${version} within 60 seconds.`,
    );
  }
  await sleep(2000);
  await waitForVersion(packageName, version, attempt + 1);
};

const installPublished = (version: string, options: Options): void => {
  run("npm", ["install", "--global", `${PACKAGE}@${version}`]);
  const dsh = dshCheckout(options.dsh ?? DEFAULT_DSH);
  if (dsh === undefined) {
    console.log(
      "DeepSeek Harness is not built here. Skip the dsh profile install.",
    );
    return;
  }
  run("npx", [
    "tsx",
    "scripts/install-kiln-in-dsh.ts",
    dsh,
    "--package",
    `${PACKAGE}@${version}`,
  ]);
};

const printInstall = (version: string, published: boolean): void => {
  console.log("");
  console.log(
    published
      ? "The fixed version is published."
      : "After you publish, install the exact version:",
  );
  console.log(`CLI: npm install --global ${PACKAGE}@${version}`);
  console.log(`Project: npm install --save-dev ${PACKAGE}@${version}`);
  console.log(
    `dsh: npx tsx scripts/install-kiln-in-dsh.ts <dsh-checkout> --package ${PACKAGE}@${version}`,
  );
};

const main = async (): Promise<void> => {
  const options = parseCli();
  if (options.help) {
    usage();
    return;
  }
  const pkg = readPackage();
  checkPreflight(pkg, options);
  if (!options.publish) {
    console.log("No publish. Run with --publish --yes to publish.");
    printInstall(pkg.version, false);
    return;
  }
  if (!options.yes) {
    await confirmPublish(pkg.version);
  }
  runChecks(options);
  publish(pkg.version, options);
  await waitForVersion(PACKAGE, pkg.version);
  if (options.install) {
    installPublished(pkg.version, options);
  }
  printInstall(pkg.version, true);
};

try {
  await main();
} catch (error) {
  console.error(
    `Publish failed: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
}
