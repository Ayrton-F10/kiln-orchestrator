import { execFileSync, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MissingVcsError,
  reportCollectorFailure,
} from "./lint-ratchet-failure.ts";
import { listFilesIn } from "./lint-ratchet-files.ts";
import { countViolations } from "./lint-ratchet-core.ts";
import {
  collectDirectives,
  collectLegacyTests,
  collectMatchObjectUndefined,
  collectRawGitSpawns,
  collectTestTypeAssertions,
} from "./lint-ratchet-sources.ts";

const hasJj = spawnSync("jj", ["--version"], { stdio: "ignore" }).status === 0;

const directive = (name: string): string => ["//", name].join(" ");
const matchObjectCall = ["toMatch", "Object"].join("");
const undefinedValue = ["undef", "ined"].join("");
const matchObjectSource = `const value = { value: 1 };\nexpect(value).${matchObjectCall}({ k: ${undefinedValue} });\n`;

const TRACKED_FILES: Readonly<Record<string, string>> = {
  ".gitignore": "ignored.ts\nignored-dir/\n",
  "src/app.ts": `${directive("eslint-disable no-console")}\nexport const a = 1;\n`,
  "src/rawGit.ts":
    'import { execFile } from "node:child_process";\nexecFile("git", ["status"]);\n',
  "src/legacy.test.ts": "export {};\n",
  "tests/match.test.ts": matchObjectSource,
  "tests/cast.test.ts": "export const cast = input as string;\n",
  "ignored.ts": `${directive("eslint-disable no-console")}\n`,
  "ignored-dir/nested.test.ts": matchObjectSource,
};

const UNTRACKED_FILES: Readonly<Record<string, string>> = {
  "untracked.ts": `${directive("oxlint-disable no-console")}\nexport const b = 2;\n`,
};

const roots: string[] = [];

const makeRoot = async (): Promise<string> => {
  const root = await mkdtemp(path.join(tmpdir(), "lint-ratchet-vcs-"));
  roots.push(root);
  return root;
};

const writeTree = async (
  root: string,
  files: Readonly<Record<string, string>>,
): Promise<void> => {
  await Promise.all(
    Object.entries(files).map(async ([file, source]) => {
      const target = path.join(root, file);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, source);
    }),
  );
};

const createGitCheckout = async (): Promise<string> => {
  const root = await makeRoot();
  execFileSync("git", ["init", "-q"], { cwd: root });
  execFileSync("git", ["config", "user.email", "test@test.com"], {
    cwd: root,
  });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: root });
  await writeTree(root, TRACKED_FILES);
  execFileSync("git", ["add", "."], { cwd: root });
  execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: root });
  await writeTree(root, UNTRACKED_FILES);
  return root;
};

const createJjWorkspace = async (): Promise<string> => {
  const root = await makeRoot();
  execFileSync("jj", ["git", "init", "--quiet", "--no-colocate"], {
    cwd: root,
  });
  await writeTree(root, TRACKED_FILES);
  execFileSync(
    "jj",
    [
      "--config",
      "user.name=Test",
      "--config",
      "user.email=test@test.com",
      "--quiet",
      "commit",
      "-m",
      "init",
    ],
    { cwd: root },
  );
  await writeTree(root, UNTRACKED_FILES);
  return root;
};

const messageOfMissingVcs = (value: unknown): string => {
  if (!(value instanceof MissingVcsError)) {
    throw new TypeError("expected a MissingVcsError");
  }
  return value.message;
};

const collectListBasedViolations = async (root: string) => ({
  directives: await collectDirectives(root),
  legacyTests: await collectLegacyTests(root),
  matchObjectUndefined: await collectMatchObjectUndefined(root),
  rawGitSpawns: await collectRawGitSpawns(root),
  testTypeAssertions: await collectTestTypeAssertions(root),
});

afterEach(async () => {
  await Promise.all(
    roots
      .splice(0)
      .map(async (root) => rm(root, { recursive: true, force: true })),
  );
});

describe.skipIf(!hasJj)("lint ratchet VCS file listing", () => {
  it("lists the same tracked, untracked and unignored files in Git and jj", async () => {
    const [gitRoot, jjRoot] = await Promise.all([
      createGitCheckout(),
      createJjWorkspace(),
    ]);

    const [gitFiles, jjFiles] = await Promise.all([
      listFilesIn(gitRoot),
      listFilesIn(jjRoot),
    ]);

    expect(jjFiles.toSorted()).toStrictEqual(gitFiles.toSorted());
    expect(gitFiles).toContain("untracked.ts");
    expect(gitFiles).not.toContain("ignored.ts");
    expect(gitFiles).not.toContain("ignored-dir/nested.test.ts");
  });

  it("collects the same violations in a jj workspace as in the Git checkout", async () => {
    const [gitRoot, jjRoot] = await Promise.all([
      createGitCheckout(),
      createJjWorkspace(),
    ]);

    const [git, jj] = await Promise.all([
      collectListBasedViolations(gitRoot),
      collectListBasedViolations(jjRoot),
    ]);

    const gitCounts = countViolations(Object.values(git).flat());
    expect(countViolations(Object.values(jj).flat())).toStrictEqual(gitCounts);
    expect(gitCounts).toStrictEqual({
      "src/app.ts": { "ratchet/disable-comment": 1 },
      "untracked.ts": { "ratchet/disable-comment": 1 },
      "src/legacy.test.ts": { "ratchet/test-outside-tests": 1 },
      "tests/match.test.ts": { "ratchet/match-object-undefined": 1 },
      "tests/cast.test.ts": { "ratchet/test-type-assertion": 1 },
      "src/rawGit.ts": { "ratchet/raw-git-spawn": 1 },
    });
  });

  it("names the missing VCS when the directory has neither Git nor Jujutsu", async () => {
    const root = await makeRoot();

    const caught = await listFilesIn(root).catch((error: unknown) => error);

    expect(caught).toBeInstanceOf(MissingVcsError);
    expect(messageOfMissingVcs(caught)).toContain("Neither Git nor Jujutsu");
    expect(messageOfMissingVcs(caught)).not.toContain(
      "fatal: not a git repository",
    );
  });

  it("reports a missing VCS as a clear error without a command diagnosis", async () => {
    const root = await makeRoot();
    const write = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    try {
      expect(reportCollectorFailure(new MissingVcsError(root))).toBe(true);
      const output = write.mock.calls.map(([chunk]) => String(chunk)).join("");
      expect(output).toContain("Neither Git nor Jujutsu");
      expect(output).not.toContain("fatal: not a git repository");
    } finally {
      write.mockRestore();
    }
  });
});
