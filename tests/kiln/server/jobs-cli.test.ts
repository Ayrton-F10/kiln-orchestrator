import { execFileSync, spawn } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve as resolvePath } from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { afterEach, expect, test, vi } from "vitest";
import { z } from "zod";
import { startServer } from "@f10-io/kiln-orchestrator/kiln/server/bootstrap";
import type { KilnServer } from "@f10-io/kiln-orchestrator/kiln/server/bootstrap";

// The CLI runs as a subprocess against a real local server, so it exercises
// discovery, the bearer token and the HTTP client the same way a user does.
vi.setConfig({ testTimeout: 60_000 });

const ROOT = resolvePath(import.meta.dirname, "..", "..", "..");
const MAIN = join(ROOT, "src", "main.ts");
const TSX = pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href;

const roots: string[] = [];
const servers: KilnServer[] = [];

afterEach(async () => {
  await Promise.allSettled(
    servers.splice(0).map(async (server) => server.close()),
  );
  vi.unstubAllEnvs();
  await Promise.all(
    roots
      .splice(0)
      .map(async (root) => rm(root, { recursive: true, force: true })),
  );
});

interface World {
  readonly cwd: string;
  readonly dataHome: string;
}

const makeWorld = async (): Promise<World> => {
  const root = await mkdtemp(join(tmpdir(), "kiln-jobs-cli-"));
  roots.push(root);
  vi.stubEnv("XDG_CONFIG_HOME", join(root, "config"));
  const cwd = join(root, "repo");
  await mkdir(join(cwd, ".sandcastle"), { recursive: true });
  execFileSync("git", ["init", "-b", "main"], { cwd, stdio: "ignore" });
  execFileSync("git", ["commit", "--allow-empty", "-m", "init"], {
    cwd,
    stdio: "ignore",
  });
  return { cwd, dataHome: join(root, "data") };
};

interface CliResult {
  readonly exitCode: number;
  readonly output: string;
  readonly stdout: string;
}

const kiln = async (args: readonly string[], cwd: string): Promise<CliResult> =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--import", TSX, MAIN, ...args], {
      cwd,
      env: process.env,
    });
    let output = "";
    let stdout = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      output += chunk;
      stdout += chunk;
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      output += chunk;
    });
    child.on("error", reject);
    child.on("close", (exitCode) => {
      resolve({ exitCode: exitCode ?? -1, output, stdout });
    });
  });

/** Start a server and put one finished job in its store. */
const startWithJob = async (
  world: World,
): Promise<{ readonly server: KilnServer; readonly jobId: string }> => {
  const server = await startServer({
    cwd: world.cwd,
    dataHome: world.dataHome,
    workspaceId: "ws",
    vcs: "git",
  });
  servers.push(server);
  const { store } = server;
  if (store === undefined) {
    throw new Error("the server did not own its store");
  }
  const jobId = "job-cli-1";
  store.jobs.create({
    id: jobId,
    kind: "orchestrate",
    payload: {
      cwd: world.cwd,
      taskFile: "task.md",
      flags: {},
      orchestrationId: jobId,
    },
  });
  store.jobs.setStatus(jobId, "succeeded");
  store.jobs.appendEvent({ jobId, type: "job_started", data: { attempt: 1 } });
  store.jobs.appendEvent({
    jobId,
    type: "job_succeeded",
    data: { status: "succeeded" },
  });
  return { server, jobId };
};

test("jobs list shows the jobs in the server's store", async () => {
  const world = await makeWorld();
  await startWithJob(world);

  const result = await kiln(["jobs", "list"], world.cwd);
  expect(result.exitCode).toBe(0);
  expect(result.output).toContain("job-cli-1");
  expect(result.output).toContain("succeeded");
});

test("jobs list --json prints the jobs as JSON", async () => {
  const world = await makeWorld();
  await startWithJob(world);

  const result = await kiln(["jobs", "list", "--json"], world.cwd);
  expect(result.exitCode).toBe(0);
  // The CLI restores the terminal cursor on exit, even when piped; strip that
  // control sequence before parsing the JSON. Read stdout only, so Node's
  // experimental SQLite warning on stderr cannot corrupt the JSON.
  const json = result.stdout.replaceAll("\u001B[?25h", "").trim();
  const jobs = z
    .array(z.object({ id: z.string(), status: z.string() }))
    .parse(JSON.parse(json));
  expect(jobs.map((job) => job.id)).toStrictEqual(["job-cli-1"]);
  expect(jobs[0]?.status).toBe("succeeded");
});

test("jobs watch replays a finished job and exits 0", async () => {
  const world = await makeWorld();
  await startWithJob(world);

  const result = await kiln(["jobs", "watch", "job-cli-1"], world.cwd);
  expect(result.exitCode).toBe(0);
  expect(result.output).toContain("Job started.");
  expect(result.output).toContain("Job succeeded.");
});

test("jobs watch picks the newest job when no id is given", async () => {
  const world = await makeWorld();
  await startWithJob(world);

  const result = await kiln(["jobs", "watch"], world.cwd);
  expect(result.exitCode).toBe(0);
  expect(result.output).toContain("Watching job job-cli-1");
});

test("jobs watch exits non-zero when the job does not exist", async () => {
  const world = await makeWorld();
  await startWithJob(world);

  const result = await kiln(["jobs", "watch", "missing"], world.cwd);
  expect(result.exitCode).not.toBe(0);
});

test("jobs abort exits non-zero for a finished job", async () => {
  const world = await makeWorld();
  await startWithJob(world);

  const result = await kiln(["jobs", "abort", "job-cli-1"], world.cwd);
  expect(result.exitCode).not.toBe(0);
});

test("jobs list fails clearly without a live server for another workspace", async () => {
  const world = await makeWorld();
  await startWithJob(world);
  const other = join(world.cwd, "..", "other");
  await mkdir(other, { recursive: true });

  const result = await kiln(["jobs", "list"], other);
  expect(result.exitCode).not.toBe(0);
  expect(result.output).toContain("only runs jobs in its own workspace");
});
