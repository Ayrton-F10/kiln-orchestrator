/* oxlint-disable eslint/complexity, eslint/max-lines-per-function, import/max-dependencies */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, dirname, join, resolve, sep } from "node:path";
import { Effect, Layer, Ref } from "effect";
import { FileSystem } from "@effect/platform";
import { NodeFileSystem } from "@effect/platform-node";
import { SilentDisplay } from "../Display.js";
import type { DisplayEntry } from "../DisplayService.js";
import {
  getAgent,
  getSandboxProvider,
  initializeWorkspace,
  listAgents,
} from "../InitService.js";
import type { InitializeWorkspaceOptions } from "../InitService.js";
import { orchestratePrompt } from "../OrchestrateService.js";
import type { OrchestrateFlags } from "../orchestrate/index.js";
import { prAgentDoctor } from "../orchestrate/pr-agent.js";
import { JjError } from "../JjWorkspaceManager.js";
import { createDashboardJj } from "./jj.js";
import { createRegistry } from "./registry.js";
import type { DashboardJj } from "./jj.js";
import type { DashboardRegistry } from "./registry.js";

interface RouteContext {
  readonly request: IncomingMessage;
  readonly response: ServerResponse;
  readonly workspaces: Map<
    string,
    import("../dashboard/server.js").DashboardWorkspace
  >;
  readonly defaultCwd: string;
  readonly dashboard: import("../dashboard/types.js").SandcastleDashboard;
  readonly runFork: (effect: Effect.Effect<void>) => void;
  readonly ensureWorkspace: (
    cwd: string,
  ) => Promise<import("../dashboard/server.js").DashboardWorkspace>;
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

/** Workspaces with a launch in flight; keyed by cwd so one repo does not block another. */
const orchestrationRunning = new Set<string>();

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

/** Register a failed planner run when an orchestration dies before it can track
 *  its own phases, so the dashboard shows the failure instead of staying silent. */
const recordLaunchFailure = (
  dashboard: import("../dashboard/types.js").SandcastleDashboard,
  orchestrationId: string,
  orchestrationName: string,
  error: unknown,
): void => {
  const runId = `${orchestrationId}:planner`;
  const message = error instanceof Error ? error.message : String(error);
  try {
    dashboard.createLoggingBridge(runId, "planner", {
      orchestrationId,
      orchestrationName,
      phase: "planner",
    });
    const entry = dashboard.runs.get(runId);
    if (entry === undefined) {
      return;
    }
    entry.status = "failed";
    entry.error = message;
    entry.finishedAt = new Date();
    dashboard.publish({
      type: "run_failed",
      runId,
      error: message,
      timestamp: entry.finishedAt,
    });
  } catch {
    // Best-effort: the console log still carries the failure.
  }
};

/** Preflight results are expensive; refresh at most once a minute. */
const REVIEW_AGENT_CACHE_MS = 60_000;
type ReviewAgentStatus = Awaited<ReturnType<typeof prAgentDoctor>>;

let reviewAgentCache:
  | {
      readonly at: number;
      readonly cwd: string;
      readonly result: ReviewAgentStatus;
    }
  | undefined;

const getReviewAgentStatus = (cwd?: string): Promise<ReviewAgentStatus> => {
  const key = cwd ?? process.cwd();
  if (
    reviewAgentCache !== undefined &&
    reviewAgentCache.cwd === key &&
    Date.now() - reviewAgentCache.at < REVIEW_AGENT_CACHE_MS
  ) {
    return Promise.resolve(reviewAgentCache.result);
  }
  return prAgentDoctor({ cwd: key }).then((result) => {
    reviewAgentCache = { at: Date.now(), cwd: key, result };
    return result;
  });
};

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
): import("../dashboard/server.js").DashboardWorkspace | undefined => {
  const target = cwd ?? context.defaultCwd;
  return context.workspaces.get(target);
};

const serveEvents = (
  request: IncomingMessage,
  response: ServerResponse,
  registry: DashboardRegistry,
): void => {
  response.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache",
    connection: "keep-alive",
  });
  response.write(": connected\n\n");
  registry.clients.add(response);
  request.on("close", () => {
    registry.clients.delete(response);
  });
};

const serveState = (
  response: ServerResponse,
  registry: DashboardRegistry,
): Effect.Effect<void> =>
  Effect.sync(() => {
    json(response, 200, {
      cwd: registry.cwd,
      runs: [...registry.runs.values()].map(
        ({ abortController: _abort, ...entry }) => entry,
      ),
      plans: [...registry.plans.values()],
      graph: registry.graph,
      history: registry.history.slice(-200),
    });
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
    const { response, workspaces, defaultCwd } = context;
    const wsCwd = url.searchParams.get("cwd") ?? defaultCwd;
    const workspace = workspaces.get(wsCwd) ?? workspaces.get(defaultCwd)!;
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

const abortRun = (
  url: URL,
  response: ServerResponse,
  registry: DashboardRegistry,
): void => {
  const entry = registry.runs.get(url.pathname.split("/").at(3) ?? "");
  if (entry === undefined) {
    json(response, 404, { error: "Run not found" });
    return;
  }
  entry.abortController.abort(new Error("Aborted from dashboard"));
  json(response, 200, { ok: true });
};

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
  const { request, response, workspaces, defaultCwd } = context;
  const url = new URL(request.url ?? "/", "http://localhost");
  const workspaceCwd = url.searchParams.get("cwd") ?? defaultCwd;
  const workspace = workspaces.get(workspaceCwd) ?? workspaces.get(defaultCwd)!;
  const registry = workspace.registry;
  const jj = workspace.jj;
  if (request.method === "GET" && url.pathname === "/api/workspaces") {
    return Effect.sync(() => {
      const list = [...workspaces.entries()].map(([cwd, ws]) => ({
        cwd,
        label: ws.label,
      }));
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
      if (workspaces.has(cwd)) {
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
        context.ensureWorkspace(cwd),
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
      workspaces.set(cwd, workspace);
      json(response, 201, { cwd: workspace.cwd, label: workspace.label });
    }).pipe(Effect.provide(NodeFileSystem.layer));
  }
  if (request.method === "DELETE" && url.pathname === "/api/workspaces") {
    return Effect.sync(() => {
      const cwd = url.searchParams.get("cwd");
      if (cwd === null || cwd === defaultCwd) {
        json(response, 400, { error: "Cannot remove default workspace" });
        return;
      }
      const ws = workspaces.get(cwd);
      if (ws === undefined) {
        json(response, 404, { error: "Workspace not found" });
        return;
      }
      ws.registry.flush();
      workspaces.delete(cwd);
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
    return Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const configPath = join(registry.cwd, ".sandcastle", "config.json");
      const exists = yield* fs
        .exists(configPath)
        .pipe(Effect.orElseSucceed(() => false));
      if (!exists) {
        json(response, 200, {});
        return;
      }
      const text = yield* fs
        .readFileString(configPath)
        .pipe(Effect.orElseSucceed(() => "{}"));
      let parsed: unknown = {};
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = {};
      }
      json(response, 200, parsed);
    }).pipe(Effect.provide(NodeFileSystem.layer));
  }
  if (request.method === "POST" && url.pathname === "/api/orchestrate") {
    return Effect.gen(function* () {
      const body = yield* readBody(request).pipe(
        Effect.orElseSucceed(() => ""),
      );
      let parsed: {
        name?: string;
        prompt?: string;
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
      if (typeof parsed.prompt !== "string" || parsed.prompt.trim() === "") {
        json(response, 400, { error: "prompt is required" });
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
      const prompt = parsed.prompt;
      const cwd = parsed.cwd ?? registry.cwd;
      if (orchestrationRunning.has(cwd)) {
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
      if (!workspaces.has(cwd)) {
        const workspace = yield* Effect.tryPromise(() =>
          context.ensureWorkspace(cwd),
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
        workspaces.set(cwd, workspace);
      }
      const workspace = workspaces.get(cwd)!;
      // Route the new orchestration's runs to the workspace the user selected,
      // not the dashboard's default workspace.
      const launchDashboard = {
        ...context.dashboard,
        runs: workspace.registry.runs,
        plans: workspace.registry.plans,
        createLoggingBridge: workspace.registry.createLoggingBridge,
        createStandaloneBridge: workspace.registry.createStandaloneBridge,
        declarePlan: workspace.registry.declarePlan,
        blockTask: workspace.registry.blockTask,
        publish: workspace.registry.publish,
      };

      // Preflight the review engine so a missing PR-Agent fails fast with a
      // clear install hint instead of dying at the first review phase.
      if ((parsed.reviewAgent ?? "pr-agent") === "pr-agent") {
        const status = yield* Effect.promise(() => getReviewAgentStatus(cwd));
        if (!status.available) {
          json(response, 400, {
            error: "PR-Agent is not available",
            install: "uv tool install --python 3.13 pr-agent",
            detail: status.output,
          });
          return;
        }
      }

      orchestrationRunning.add(cwd);
      const orchestrationId = crypto.randomUUID();
      json(response, 202, { ok: true });

      const displayRefPromise = Effect.runPromise(
        Ref.make<readonly DisplayEntry[]>([]),
      );
      displayRefPromise
        .then((displayRef) => {
          context.runFork(
            orchestratePrompt({
              cwd,
              prompt,
              flags,
              name: parsed.name,
              dashboard: launchDashboard,
              orchestrationId,
            }).pipe(
              Effect.provide(
                Layer.merge(
                  SilentDisplay.layer(displayRef),
                  NodeFileSystem.layer,
                ),
              ),
              Effect.catchAll((error) =>
                Effect.sync(() => {
                  console.error("Orchestration failed:", error);
                  recordLaunchFailure(
                    launchDashboard,
                    orchestrationId,
                    parsed.name?.trim() || "orchestration",
                    error,
                  );
                }),
              ),
              Effect.ensuring(
                Effect.sync(() => {
                  orchestrationRunning.delete(cwd);
                }),
              ),
            ),
          );
        })
        .catch((error) => {
          console.error("Failed to create display ref:", error);
          orchestrationRunning.delete(cwd);
          recordLaunchFailure(
            launchDashboard,
            orchestrationId,
            parsed.name?.trim() || "orchestration",
            error,
          );
        });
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
      serveEvents(request, response, registry);
    });
  }
  if (request.method === "GET" && url.pathname === "/api/state") {
    return serveState(response, registry);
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
    /^\/api\/runs\/[^/]+\/abort$/u.test(url.pathname)
  ) {
    return Effect.sync(() => {
      abortRun(url, response, registry);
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
