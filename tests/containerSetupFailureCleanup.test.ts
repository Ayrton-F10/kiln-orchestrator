import { ChildProcess, execFile, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { MountConfig, SandboxProvider } from "@kiln/engine";
import { docker } from "@kiln/engine/sandboxes/docker";
import { podman } from "@kiln/engine/sandboxes/podman";

vi.mock(import("node:child_process"), async (importOriginal) => {
  const actual = await importOriginal();
  const execFileMock = Object.assign(
    vi.fn<(file: string, ...args: unknown[]) => ChildProcess>(),
    { __promisify__: actual.execFile.__promisify__ },
  );
  return {
    ...actual,
    execFile: execFileMock,
    execFileSync: vi.fn<(...args: unknown[]) => never>(),
  };
});

// docker() and podman() register container cleanup as soon as the container
// starts. A failed start must not register cleanup. A failed post-start setup
// (creating a file mount's parent directory) must unregister cleanup and
// remove the running container before create() rejects.

const mockExecFile = vi.mocked(execFile);
const mockExecFileSync = vi.mocked(execFileSync);

interface ProviderUnderTest {
  readonly name: "docker" | "podman";
  readonly make: (options: {
    readonly mounts: readonly MountConfig[];
  }) => SandboxProvider;
}

const providers: readonly ProviderUnderTest[] = [
  { name: "docker", make: docker },
  { name: "podman", make: podman },
];

const argumentList = (args: unknown): readonly string[] => {
  if (!Array.isArray(args)) {
    return [];
  }
  const values: string[] = [];
  for (const value of args) {
    if (typeof value !== "string") {
      return [];
    }
    values.push(value);
  }
  return values;
};

/** Routes each mocked execFile call from its engine subcommand. */
interface EngineCall {
  readonly subcommand: string;
  readonly listeners: number;
}

const mockEngine = (options: {
  readonly failStart: boolean;
  readonly failSetup: boolean;
  readonly observe?: (call: EngineCall) => void;
}): void => {
  mockExecFile.mockImplementation((...args) => {
    const argv = argumentList(args[1]);
    const subcommand = argv[0] ?? "";
    const done = args[3] ?? args[2];
    if (typeof done !== "function") {
      throw new TypeError("expected an execFile callback");
    }
    options.observe?.({
      subcommand,
      listeners: process.listenerCount("exit"),
    });
    if (subcommand === "machine") {
      done(null, JSON.stringify([{ Running: true }]), "");
      return new ChildProcess();
    }
    const error =
      (subcommand === "run" && options.failStart) ||
      (subcommand === "exec" && options.failSetup)
        ? new Error(subcommand === "run" ? "start failed" : "setup failed")
        : null;
    done(error, "", "");
    return new ChildProcess();
  });
};

const listenerCounts = () => ({
  exit: process.listenerCount("exit"),
  sigint: process.listenerCount("SIGINT"),
  sigterm: process.listenerCount("SIGTERM"),
});

const listenersAt = (
  calls: readonly EngineCall[],
  subcommand: string,
): number => {
  const call = calls.find((entry) => entry.subcommand === subcommand);
  if (call === undefined) {
    throw new Error(`expected an engine ${subcommand} call`);
  }
  return call.listeners;
};

const firstSyncCall = () => {
  const [call] = mockExecFileSync.mock.calls;
  if (call === undefined) {
    throw new Error("expected an execFileSync call");
  }
  return call;
};

describe.each(providers)("$name() container cleanup", (provider) => {
  let dir = "";
  let file = "";

  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), "container-cleanup-"));
    file = path.join(dir, "config.json");
    writeFileSync(file, "{}");
  });

  beforeEach(() => {
    mockExecFile.mockReset();
    mockExecFileSync.mockReset();
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const createWithFileMount = async (): Promise<unknown> => {
    const sandbox = provider.make({
      mounts: [
        { hostPath: file, sandboxPath: "/home/agent/config/config.json" },
      ],
    });
    return sandbox.create({
      worktreePath: dir,
      hostRepoPath: dir,
      mounts: [
        { hostPath: dir, sandboxPath: "/home/agent/workspace" },
        { hostPath: file, sandboxPath: "/home/agent/config/config.json" },
      ],
      env: {},
    });
  };

  it("removes the container and unregisters cleanup when post-start setup fails", async () => {
    const calls: EngineCall[] = [];
    const before = listenerCounts();
    mockEngine({
      failStart: false,
      failSetup: true,
      observe: (call) => {
        calls.push(call);
      },
    });

    await expect(createWithFileMount()).rejects.toThrow(
      "Failed to create parent directory '/home/agent/config' in container: setup failed",
    );

    expect(listenersAt(calls, "exec")).toBe(before.exit + 1);
    expect(listenerCounts()).toStrictEqual(before);
    expect(mockExecFileSync).toHaveBeenCalledTimes(1);
    const [command, args] = firstSyncCall();
    expect(command).toBe(provider.name);
    expect(args).toContain("rm");
    expect(args).toContain("-f");
  });

  it("does not register cleanup when the container start fails", async () => {
    const calls: EngineCall[] = [];
    const before = listenerCounts();
    mockEngine({
      failStart: true,
      failSetup: false,
      observe: (call) => {
        calls.push(call);
      },
    });

    await expect(createWithFileMount()).rejects.toThrow("start failed");

    expect(listenersAt(calls, "run")).toBe(before.exit);
    expect(listenerCounts()).toStrictEqual(before);
    expect(mockExecFileSync).not.toHaveBeenCalled();
  });
});
