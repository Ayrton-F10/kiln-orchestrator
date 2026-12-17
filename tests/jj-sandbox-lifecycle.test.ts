import { existsSync, promises as fsPromises } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { createBindMountSandboxProvider, createSandbox } from "@kiln/engine";

interface JjCommandRunnerOption {
  readonly run: (args: readonly string[], cwd: string) => Promise<string>;
}

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    dirs.splice(0).map(async (path) => {
      await fsPromises.rm(path, { recursive: true, force: true });
    }),
  );
});

const mockJjRunner = (calls: string[][]): JjCommandRunnerOption => ({
  run: async (args) => {
    calls.push([...args]);
    if (args[0] === "workspace" && args[1] === "add") {
      const workspacePath = args.at(2) ?? "";
      await fsPromises.mkdir(workspacePath, { recursive: true });
      return "";
    }
    if (args[0] === "log") {
      return "0123456789";
    }
    return "";
  },
});

const workspaceAddCall = (calls: readonly string[][]) =>
  calls.find((args) => args[0] === "workspace" && args[1] === "add");

const argAt = (args: readonly string[] | undefined, index: number): string =>
  args?.[index] ?? "";

const nameValue = (args: readonly string[] | undefined): string => {
  const index = args?.indexOf("--name") ?? -1;
  return argAt(args, index + 1);
};

const forgotWorkspace = (calls: readonly string[][]): boolean =>
  calls.some((args) => args[0] === "workspace" && args[1] === "forget");

test('createSandbox({ vcs: "jj" }) forgets the workspace when start fails', async () => {
  const cwd = await fsPromises.mkdtemp(join(tmpdir(), "jj-start-failure-"));
  dirs.push(cwd);
  const calls: string[][] = [];
  const failingProvider = createBindMountSandboxProvider({
    name: "failing-jj-bind",
    create: async () => {
      throw new Error("jj sandbox start failed");
    },
  });

  await expect(
    createSandbox({
      branch: "test",
      sandbox: failingProvider,
      cwd,
      vcs: "jj",
      jjCommandRunner: mockJjRunner(calls),
    }),
  ).rejects.toThrow("jj sandbox start failed");

  const addCall = workspaceAddCall(calls);
  expect(addCall).toBeDefined();
  const workspacePath = argAt(addCall, 2);
  const workspaceName = nameValue(addCall);
  expect(workspaceName).not.toBe("");
  expect(calls).toContainEqual(["workspace", "forget", workspaceName]);
  expect(existsSync(workspacePath)).toBe(false);
});

test('createSandbox({ vcs: "jj" }) close preserves the workspace', async () => {
  const cwd = await fsPromises.mkdtemp(join(tmpdir(), "jj-close-"));
  dirs.push(cwd);
  const calls: string[][] = [];
  let providerClosed = false;
  const sandbox = await createSandbox({
    branch: "test",
    sandbox: createBindMountSandboxProvider({
      name: "test-jj-bind",
      create: async ({ worktreePath }) => ({
        worktreePath,
        exec: async () => ({ stdout: "", stderr: "", exitCode: 0 }),
        copyFileIn: async () => {},
        copyFileOut: async () => {},
        close: async () => {
          providerClosed = true;
        },
      }),
    }),
    cwd,
    vcs: "jj",
    jjCommandRunner: mockJjRunner(calls),
  });

  try {
    const { workspacePath } = sandbox;
    expect(workspacePath).toBeDefined();
    expect(existsSync(String(workspacePath))).toBe(true);

    const result = await sandbox.close();

    expect(result.preservedWorktreePath).toBe(workspacePath);
    expect(existsSync(String(workspacePath))).toBe(true);
    expect(providerClosed).toBe(true);
    expect(forgotWorkspace(calls)).toBe(false);
  } finally {
    await sandbox.close();
  }
});

test('createSandbox({ vcs: "jj" }) does not forget a supplied workspace when start fails', async () => {
  const cwd = await fsPromises.mkdtemp(join(tmpdir(), "jj-retained-"));
  dirs.push(cwd);
  const calls: string[][] = [];
  const workspaceName = `run-${"a".repeat(12)}`;
  const workspacePath = join(cwd, ".sandcastle", "workspaces", workspaceName);
  await fsPromises.mkdir(workspacePath, { recursive: true });
  const failingProvider = createBindMountSandboxProvider({
    name: "failing-jj-bind",
    create: async () => {
      throw new Error("jj sandbox start failed");
    },
  });

  await expect(
    createSandbox({
      branch: "test",
      sandbox: failingProvider,
      cwd,
      vcs: "jj",
      jjCommandRunner: mockJjRunner(calls),
      _orchestrationWorkspace: {
        name: workspaceName,
        path: workspacePath,
        baseRev: "0123456789",
      },
    }),
  ).rejects.toThrow("jj sandbox start failed");

  expect(forgotWorkspace(calls)).toBe(false);
  expect(existsSync(workspacePath)).toBe(true);
});
