/* oxlint-disable eslint/complexity, eslint/max-lines-per-function, import/max-dependencies */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, dirname, join, resolve, sep } from "node:path";
import { Effect } from "effect";
import { z } from "zod";
import { FileSystem } from "@effect/platform";
import { NodeFileSystem } from "@effect/platform-node";
import {
  getAgent,
  getSandboxProvider,
  initializeWorkspace,
  listAgents,
} from "../InitService.js";
import type { InitializeWorkspaceOptions } from "../InitService.js";
import {
  directTaskSchema,
  encodeDirectTask,
} from "../orchestrate/scheduler.js";
import type { OrchestrateFlags } from "../orchestrate/index.js";
import { JjError } from "../JjWorkspaceManager.js";
import { createDashboardJj } from "./jj.js";
import { parseProjectCode } from "./display-ids.js";
import type { DashboardJj } from "./jj.js";
import type { DashboardRegistry } from "./registry.js";
import { checkReviewEngine, getReviewAgentStatus } from "./orchestration.js";
import type { DashboardOrchestration } from "./orchestration.js";
import type { DashboardState, DashboardWorkspace } from "./state.js";
import { readRunDiff } from "./run-diff-store.js";

interface RouteContext {
  readonly request: IncomingMessage;
  readonly response: ServerResponse;
  readonly state: DashboardState;
  readonly orchestration: DashboardOrchestration;
}

const json = (
  response: ServerResponse,
  status: number,
  data: unknown,
): void => {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(JSON.stringify(data));
};

/**
 * Directory holding the built UI. In the published package `import.meta.dirname`
 * is `dist`, so it is `<dist>/dashboard/ui`. When running from source via tsx it
 * is `<repo>/src/dashboard`, so resolve the built UI at `<repo>/dist/dashboard/ui`
 * before falling back to the Vite source (which cannot be served without a build).
 */
const uiDirectory = (): string => {
  const directory = import.meta.dirname;
  const built = join(directory, "dashboard", "ui");
  if (existsSync(join(built, "index.html"))) return built;
  const builtFromSource = join(
    directory,
    "..",
    "..",
    "dist",
    "dashboard",
    "ui",
  );
  if (existsSync(join(builtFromSource, "index.html"))) return builtFromSource;
  return join(directory, "ui");
};

const readUi = (): Effect.Effect<string> =>
  Effect.tryPromise(() =>
    readFile(join(uiDirectory(), "index.html"), "utf8"),
  ).pipe(Effect.orDie);

const CONTENT_TYPES: Record<string, string> = {
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".svg": "image/svg+xml",
  ".map": "application/json; charset=utf-8",
};

/** Serve the hashed assets emitted by Vite from the UI directory. */
const serveAsset = (url: URL, response: ServerResponse): Effect.Effect<void> =>
  Effect.gen(function* () {
    const base = uiDirectory();
    const relative = decodeURIComponent(url.pathname).slice(1);
    const file = resolve(base, relative);
    if (!file.startsWith(`${base}${sep}`)) {
      json(response, 403, { error: "Forbidden" });
      return;
    }
    const contents = yield* Effect.tryPromise(() => readFile(file)).pipe(
      Effect.orElseSucceed(() => undefined),
    );
    if (contents === undefined) {
      json(response, 404, { error: "Not found" });
      return;
    }
    response.writeHead(200, {
      "content-type":
        CONTENT_TYPES[extname(file)] ?? "application/octet-stream",
      "cache-control": "public, max-age=31536000, immutable",
    });
    response.end(contents);
  });

/**
 * The dashboard's implicit `kiln init`: a workspace that has no
 * `.sandcastle/config.json` gets one before it is opened or orchestrated.
 */
const ensureInitialized = (
  cwd: string,
  options: InitializeWorkspaceOptions = {},
): Effect.Effect<void, JjError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const initialized = yield* fs
      .exists(join(cwd, ".sandcastle", "config.json"))
      .pipe(Effect.orElseSucceed(() => false));
    if (initialized) {
      return;
    }
    yield* initializeWorkspace(cwd, options).pipe(
      Effect.mapError(
        (error) =>
          new JjError({
            message: `Could not initialize ${cwd}: ${error.message}`,
            args: [],
          }),
      ),
    );
  });

const readBody = (request: IncomingMessage): Effect.Effect<string, Error> =>
  Effect.async<string, Error>((resume) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () =>
      resume(Effect.succeed(Buffer.concat(chunks).toString("utf8"))),
    );
    request.on("error", (error) => resume(Effect.fail(error)));
  });

const resolveWorkspace = (
  context: RouteContext,
  cwd?: string,
): DashboardWorkspace | undefined => {
  return context.state.getWorkspace(cwd);
};

const serveEvents = (response: ServerResponse): void => {
  response.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache",
    connection: "keep-alive",
  });
  response.write(": connected\n\n");
};

const orchestrationHistoryEdit = z.discriminatedUnion("action", [
  z.object({ action: z.literal("add-tag"), tag: z.string().trim().min(1) }),
  z.object({ action: z.literal("remove-tag"), tag: z.string().trim().min(1) }),
  z.object({ action: z.literal("set-archived"), archived: z.boolean() }),
]);

const editOrchestrationHistory = (
  request: IncomingMessage,
  response: ServerResponse,
  state: DashboardState,
  workspace: DashboardWorkspace,
  encodedId: string,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const body = yield* readBody(request).pipe(Effect.orElseSucceed(() => ""));
    const parsed = yield* Effect.try(() => ({
      id: decodeURIComponent(encodedId),
      edit: orchestrationHistoryEdit.safeParse(JSON.parse(body)),
    })).pipe(Effect.orElseSucceed(() => undefined));
    if (parsed === undefined || !parsed.edit.success) {
      json(response, 400, { error: "Invalid tag or archive update" });
      return;
    }
    const { id } = parsed;
    const edit = parsed.edit.data;
    const result = state.editHistory(workspace, parsed.id, parsed.edit.data);
    json(response, result.status, result.body);
  });

const resolveDiffRev = (
  url: URL,
  entry: ReturnType<DashboardRegistry["runs"]["get"]>,
): string | null | undefined =>
  url.pathname.startsWith("/api/runs/")
    ? (entry?.latestChanges.at(-1)?.commitId ??
      (entry?.workspaceName === undefined ? "@" : `${entry.workspaceName}@`))
    : url.searchParams.get("rev");

const serveDiff = (
  context: RouteContext,
  url: URL,
): Effect.Effect<void, JjError> =>
  Effect.gen(function* () {
    const { response, state } = context;
    const wsCwd = url.searchParams.get("cwd") ?? state.defaultWorkspace.cwd;
    if (
      url.searchParams.get("scope") === "run" &&
      url.pathname.startsWith("/api/runs/")
    ) {
      const runId = yield* Effect.try(() =>
        decodeURIComponent(url.pathname.split("/")[3] ?? ""),
      ).pipe(Effect.orElseSucceed(() => undefined));
      const entry =
        runId === undefined
          ? undefined
          : state.getWorkspace(wsCwd)?.registry.runs.get(runId);
      if (entry === undefined) {
        json(response, 404, { error: "Run not found" });
        return;
      }
      const metadata = entry.recordedDiff;
      const diff =
        metadata === undefined
          ? undefined
          : yield* Effect.tryPromise(() => readRunDiff(wsCwd, metadata)).pipe(
              Effect.orElseSucceed(() => undefined),
            );
      json(response, 200, diff ?? { status: "unavailable" });
      return;
    }
    const workspace = state.getWorkspace(wsCwd) ?? state.defaultWorkspace;
    const registry = workspace.registry;
    const jj = workspace.jj;
    const isRun = url.pathname.startsWith("/api/runs/");
    const entry = registry.runs.get(url.pathname.split("/").at(3) ?? "");
    if (isRun && entry === undefined) {
      json(response, 404, { error: "Run not found" });
      return;
    }
    if (isRun && entry?.latestChanges.at(-1)?.empty === true) {
      response.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
      response.end("");
      return;
    }
    const rev = resolveDiffRev(url, entry);
    if (
      rev === null ||
      rev === undefined ||
      rev.length === 0 ||
      rev.length > 200
    ) {
      json(response, 400, { error: "Invalid revision" });
      return;
    }
    const diff = yield* jj.diff(rev);
    response.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
    response.end(diff);
  });

/** Serve a persisted PR-Agent report: markdown by default, JSON with `?format=json`. */
const serveReport = (
  url: URL,
  response: ServerResponse,
  registry: DashboardRegistry,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const runId = decodeURIComponent(url.pathname.split("/").at(3) ?? "");
    const entry = registry.runs.get(runId);
    if (entry?.reportPath === undefined) {
      json(response, 404, { error: "Report not found" });
      return;
    }
    const wantJson = url.searchParams.get("format") === "json";
    const file = wantJson
      ? join(dirname(entry.reportPath), "review.json")
      : entry.reportPath;
    const contents = yield* Effect.tryPromise(() =>
      readFile(file, "utf8"),
    ).pipe(Effect.orElseSucceed(() => undefined));
    if (contents === undefined) {
      json(response, 404, { error: "Report not found" });
      return;
    }
    response.writeHead(200, {
      "content-type": wantJson
        ? "application/json; charset=utf-8"
        : "text/markdown; charset=utf-8",
      "cache-control": "no-store",
    });
    response.end(contents);
  });

const route = (context: RouteContext): Effect.Effect<void, JjError> => {
  const { request, response, state, orchestration } = context;
  const defaultCwd = state.defaultWorkspace.cwd;
  const url = new URL(request.url ?? "/", "http://localhost");
  const workspaceCwd = url.searchParams.get("cwd") ?? defaultCwd;
  const workspace = state.getWorkspace(workspaceCwd) ?? state.defaultWorkspace;
  const registry = workspace.registry;
  const jj = workspace.jj;
  if (request.method === "GET" && url.pathname === "/api/workspaces") {
    return Effect.sync(() => {
      const list = [...state.listWorkspaces().values()];
      json(response, 200, list);
    });
  }
  if (request.method === "POST" && url.pathname === "/api/workspaces") {
    return Effect.gen(function* () {
      const body = yield* readBody(request).pipe(
        Effect.orElseSucceed(() => ""),
      );
      let parsed: { cwd?: string } = {};
      try {
        parsed = JSON.parse(body) as { cwd?: string };
      } catch {
        json(response, 400, { error: "Invalid JSON body" });
        return;
      }
      if (typeof parsed.cwd !== "string" || parsed.cwd.trim() === "") {
        json(response, 400, { error: "cwd is required" });
        return;
      }
      const cwd = parsed.cwd.trim();
      if (state.getWorkspace(cwd) !== undefined) {
        json(response, 409, { error: "Workspace already exists" });
        return;
      }
      const fs = yield* FileSystem.FileSystem;
      const isDir = yield* fs
        .exists(cwd)
        .pipe(Effect.orElseSucceed(() => false));
      if (!isDir) {
        json(response, 400, { error: "Directory does not exist" });
        return;
      }
      // A folder the dashboard has not seen yet is initialized before it is
      // opened, so a fresh project works without a terminal detour.
      yield* ensureInitialized(cwd);
      // Create the workspace through the normal factory so VCS is detected.
      const workspace = yield* Effect.tryPromise(() =>
        state.addWorkspace(cwd),
      ).pipe(
        Effect.mapError(
          (error) =>
            new JjError({
              message: `Could not open workspace: ${
                error instanceof Error ? error.message : String(error)
              }`,
              args: [],
            }),
        ),
      );
      json(response, 201, { cwd: workspace.cwd, label: workspace.label });
    }).pipe(Effect.provide(NodeFileSystem.layer));
  }
  if (request.method === "DELETE" && url.pathname === "/api/workspaces") {
    return Effect.promise(async () => {
      const cwd = url.searchParams.get("cwd");
      if (cwd === null || cwd === defaultCwd) {
        json(response, 400, { error: "Cannot remove default workspace" });
        return;
      }
      if (!(await state.removeWorkspace(cwd))) {
        json(response, 404, { error: "Workspace not found" });
        return;
      }
      json(response, 200, { ok: true });
    });
  }
  if (request.method === "GET" && url.pathname === "/api/pick-folder") {
    return Effect.try(() => {
      const stdout = execFileSync(
        "zenity",
        [
          "--file-selection",
          "--directory",
          "--title=Select a workspace folder",
        ],
        { encoding: "utf8" },
      );
      const path = stdout.trim();
      json(response, 200, { path: path === "" ? null : path });
    }).pipe(
      Effect.catchAll(() =>
        Effect.sync(() => {
          json(response, 200, { path: null });
        }),
      ),
    );
  }
  if (request.method === "GET" && url.pathname === "/api/agents") {
    return Effect.sync(() => {
      json(
        response,
        200,
        listAgents().map((agent) => ({
          name: agent.name,
          defaultModel: agent.defaultModel,
        })),
      );
    });
  }
  if (request.method === "GET" && url.pathname === "/api/review-agent") {
    return Effect.promise(() => getReviewAgentStatus(registry.cwd)).pipe(
      Effect.map((result) => {
        json(response, 200, result);
      }),
    );
  }
  if (request.method === "GET" && url.pathname === "/api/config") {
    return Effect.promise(async () => {
      const target = state.getWorkspace(workspaceCwd);
      if (target === undefined) {
        json(response, 404, { error: "Workspace not found." });
        return;
      }
      try {
        const text = await readFile(
          join(target.cwd, ".sandcastle", "config.json"),
          "utf8",
        );
        const config = z
          .record(z.string(), z.unknown())
          .parse(JSON.parse(text));
        json(response, 200, {
          ...config,
          projectCode: parseProjectCode(config.projectCode),
        });
      } catch (error) {
        if (
          error instanceof Error &&
          "code" in error &&
          error.code === "ENOENT"
        ) {
          json(response, 200, {});
        } else {
          json(response, 500, { error: "Could not read the project config." });
        }
      }
    });
  }
  if (request.method === "POST" && url.pathname === "/api/orchestrate") {
    return Effect.gen(function* () {
      const body = yield* readBody(request).pipe(
        Effect.orElseSucceed(() => ""),
      );
      let parsed: {
        name?: string;
        prompt?: string;
        task?: unknown;
        bookmark?: string;
        issue?: string;
        cwd?: string;
        agents?: number;
        agent?: string;
        model?: string;
        sandbox?: string;
        vcs?: "git" | "jj";
        maxIterations?: number;
        reviewAgent?: "builtin" | "pr-agent";
      } = {};
      try {
        parsed = JSON.parse(body) as typeof parsed;
      } catch {
        json(response, 400, { error: "Invalid JSON body" });
        return;
      }
      const direct = parsed.task !== undefined;
      if (direct && parsed.prompt !== undefined) {
        json(response, 400, { error: "Supply either prompt or task." });
        return;
      }
      const task = direct ? directTaskSchema.safeParse(parsed.task) : undefined;
      if (task !== undefined && !task.success) {
        json(response, 400, {
          error: `Invalid direct task: ${task.error.message}`,
        });
        return;
      }
      const prompt =
        task?.success === true ? encodeDirectTask(task.data) : parsed.prompt;
      if (typeof prompt !== "string" || prompt.trim() === "") {
        json(response, 400, { error: "prompt or task is required" });
        return;
      }
      if (
        parsed.bookmark !== undefined &&
        typeof parsed.bookmark !== "string"
      ) {
        json(response, 400, { error: "bookmark must be a string" });
        return;
      }
      if (parsed.issue !== undefined && typeof parsed.issue !== "string") {
        json(response, 400, { error: "issue must be a string" });
        return;
      }
      if (
        parsed.reviewAgent !== undefined &&
        parsed.reviewAgent !== "builtin" &&
        parsed.reviewAgent !== "pr-agent"
      ) {
        json(response, 400, { error: "Invalid reviewAgent" });
        return;
      }
      const flags: OrchestrateFlags = {
        ...(direct ? { direct } : {}),
        ...(parsed.bookmark === undefined ? {} : { bookmark: parsed.bookmark }),
        ...(parsed.issue === undefined ? {} : { issue: parsed.issue }),
        ...(parsed.agents !== undefined ? { agents: parsed.agents } : {}),
        ...(parsed.agent !== undefined ? { agent: parsed.agent } : {}),
        ...(parsed.model !== undefined ? { model: parsed.model } : {}),
        ...(parsed.sandbox !== undefined ? { sandbox: parsed.sandbox } : {}),
        ...(parsed.vcs !== undefined ? { vcs: parsed.vcs } : {}),
        ...(parsed.maxIterations !== undefined
          ? { maxIterations: parsed.maxIterations }
          : {}),
        ...(parsed.reviewAgent !== undefined
          ? { reviewAgent: parsed.reviewAgent }
          : {}),
      };
      const cwd = parsed.cwd ?? registry.cwd;
      if (orchestration.isRunning(cwd)) {
        json(response, 409, {
          error: `An orchestration is already running in ${cwd}`,
        });
        return;
      }
      // The launch's own choices seed the config when this workspace has
      // never been initialized. Run this before opening the workspace so its
      // VCS is detected from the repository init just created.
      yield* ensureInitialized(cwd, {
        ...(parsed.agent === undefined
          ? {}
          : { agent: getAgent(parsed.agent) }),
        ...(parsed.model === undefined ? {} : { model: parsed.model }),
        ...(parsed.sandbox === undefined
          ? {}
          : { sandboxProvider: getSandboxProvider(parsed.sandbox) }),
        ...(parsed.vcs === undefined ? {} : { vcs: parsed.vcs }),
        ...(parsed.reviewAgent === undefined
          ? {}
          : { reviewAgent: parsed.reviewAgent }),
      });
      // Ensure the workspace exists, detecting its VCS.
      if (state.getWorkspace(cwd) === undefined) {
        yield* Effect.tryPromise(() => state.addWorkspace(cwd)).pipe(
          Effect.mapError(
            (error) =>
              new JjError({
                message: `Could not open workspace: ${
                  error instanceof Error ? error.message : String(error)
                }`,
                args: [],
              }),
          ),
        );
      }
      // Review preflight also runs when retrying a prior launch.
      const reviewStatus = yield* checkReviewEngine(cwd, flags.reviewAgent);
      if (reviewStatus !== undefined) {
        json(response, 400, reviewStatus);
        return;
      }

      const orchestrationId = crypto.randomUUID();
      const launch = {
        taskFile: `.sandcastle/orchestrate-${orchestrationId}.${direct ? "json" : "md"}`,
        flags,
        name:
          typeof parsed.name === "string" && parsed.name.trim() !== ""
            ? parsed.name
            : (task?.data.title ?? `orchestrate-${Date.now()}`),
      };
      const result = orchestration.launch(cwd, {
        orchestrationId,
        launch,
        prompt,
      });
      json(response, result.status, result.body);
    }).pipe(Effect.provide(NodeFileSystem.layer));
  }
  if (request.method === "GET" && url.pathname.startsWith("/assets/")) {
    return serveAsset(url, response);
  }
  if (request.method === "GET" && url.pathname === "/") {
    return readUi().pipe(
      Effect.tap((html) =>
        Effect.sync(() => {
          response.writeHead(200, {
            "content-type": "text/html; charset=utf-8",
          });
          response.end(html);
        }),
      ),
      Effect.asVoid,
    );
  }
  if (request.method === "GET" && url.pathname === "/api/summary") {
    const outputDir = process.env.OUTPUT_DIR ?? "/tmp";
    return Effect.tryPromise(() =>
      readFile(join(outputDir, "summary.md"), "utf8"),
    ).pipe(
      Effect.tap((text) =>
        Effect.sync(() => {
          response.writeHead(200, {
            "content-type": "text/markdown; charset=utf-8",
          });
          response.end(text);
        }),
      ),
      Effect.orElse(() =>
        Effect.sync(() => {
          response.writeHead(404, { "content-type": "text/plain" });
          response.end("No summary.md found.");
        }),
      ),
      Effect.asVoid,
    );
  }
  if (request.method === "GET" && url.pathname === "/api/events") {
    return Effect.sync(() => {
      serveEvents(response);
      state.subscribe(workspace, response);
    });
  }
  const historyPath =
    request.method === "PATCH"
      ? /^\/api\/orchestrations\/([^/]+)\/history$/u.exec(url.pathname)
      : null;
  if (historyPath !== null) {
    const target = state.getWorkspace(workspaceCwd);
    if (target !== undefined) {
      return editOrchestrationHistory(
        request,
        response,
        state,
        target,
        historyPath[1]!,
      );
    }
    return Effect.sync(() =>
      json(response, 404, { error: "Workspace not found" }),
    );
  }
  if (request.method === "GET" && url.pathname === "/api/state") {
    return Effect.promise(async () =>
      json(response, 200, await state.snapshot(workspace)),
    );
  }
  if (
    request.method === "GET" &&
    (url.pathname === "/api/jj/diff" ||
      /^\/api\/runs\/[^/]+\/diff$/u.test(url.pathname))
  ) {
    return serveDiff(context, url);
  }
  if (
    request.method === "GET" &&
    /^\/api\/runs\/[^/]+\/report$/u.test(url.pathname)
  ) {
    return serveReport(url, response, registry);
  }
  if (
    request.method === "POST" &&
    /^\/api\/runs\/[^/]+\/rerun$/u.test(url.pathname)
  ) {
    return Effect.gen(function* () {
      const { origin, host } = request.headers;
      if (origin !== undefined && origin !== `http://${host ?? ""}`) {
        json(response, 403, { error: "Rerun must come from the dashboard." });
        return;
      }
      const runId = yield* Effect.try(() =>
        decodeURIComponent(url.pathname.split("/").at(3) ?? ""),
      ).pipe(Effect.orElseSucceed(() => ""));
      const result = yield* orchestration.rerun(registry.cwd, runId);
      json(response, result.status, result.body);
    });
  }
  if (
    request.method === "POST" &&
    /^\/api\/runs\/[^/]+\/abort$/u.test(url.pathname)
  ) {
    return Effect.gen(function* () {
      const runId = yield* Effect.try(() =>
        decodeURIComponent(url.pathname.split("/").at(3) ?? ""),
      ).pipe(Effect.orElseSucceed(() => ""));
      const result = orchestration.abort(registry.cwd, runId);
      json(response, result.status, result.body);
    });
  }
  return Effect.sync(() => {
    json(response, 404, { error: "Not found" });
  });
};

export const handleRequest = (context: RouteContext): Effect.Effect<void> =>
  route(context).pipe(
    Effect.provide(NodeFileSystem.layer),
    Effect.catchAllCause((cause) =>
      Effect.sync(() => {
        json(context.response, 500, { error: String(cause) });
      }),
    ),
  );
