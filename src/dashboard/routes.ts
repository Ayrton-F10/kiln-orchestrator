/* oxlint-disable eslint/complexity, eslint/max-lines-per-function */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join, resolve, sep } from "node:path";
import { Effect, Layer, Ref } from "effect";
import { FileSystem } from "@effect/platform";
import { NodeFileSystem } from "@effect/platform-node";
import { SilentDisplay } from "../Display.js";
import type { DisplayEntry } from "../DisplayService.js";
import { listAgents } from "../InitService.js";
import { orchestratePrompt } from "../OrchestrateService.js";
import type { OrchestrateFlags } from "../orchestrate/index.js";
import type { JjError } from "../JjWorkspaceManager.js";
import { createDashboardJj } from "./jj.js";
import { createRegistry } from "./registry.js";
import type { DashboardJj } from "./jj.js";
import type { DashboardRegistry } from "./registry.js";

interface RouteContext {
  readonly request: IncomingMessage;
  readonly response: ServerResponse;
  readonly workspaces: Map<string, import("../dashboard/server.js").DashboardWorkspace>;
  readonly defaultCwd: string;
  readonly dashboard: import("../dashboard/types.js").SandcastleDashboard;
  readonly runFork: (effect: Effect.Effect<void>) => void;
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
  const builtFromSource = join(directory, "..", "..", "dist", "dashboard", "ui");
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

let orchestrationRunning = false;

const readBody = (request: IncomingMessage): Effect.Effect<string, Error> =>
  Effect.async<string, Error>((resume) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => resume(Effect.succeed(Buffer.concat(chunks).toString("utf8"))));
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
      const body = yield* readBody(request).pipe(Effect.orElseSucceed(() => ""));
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
      const isDir = yield* fs.exists(cwd).pipe(Effect.orElseSucceed(() => false));
      if (!isDir) {
        json(response, 400, { error: "Directory does not exist" });
        return;
      }
      // Create a minimal workspace entry. Full jj validation happens lazily.
      const label = cwd.split("/").filter(Boolean).pop() ?? cwd;
      const registry = createRegistry(cwd);
      workspaces.set(cwd, {
        cwd,
        label,
        registry,
        vcs: "git" as const,
        jj: createDashboardJj(registry, undefined, "git"),
        trackRun: async (opts, lbl) => {
          throw new Error("trackRun not wired for dynamically added workspace");
        },
      });
      json(response, 201, { cwd, label });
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
      const stdout = execFileSync("zenity", ["--file-selection", "--directory", "--title=Select a workspace folder"], { encoding: "utf8" });
      const path = stdout.trim();
      json(response, 200, { path: path === "" ? null : path });
    }).pipe(
      Effect.catchAll(() => Effect.sync(() => {
        json(response, 200, { path: null });
      })),
    );
  }
  if (request.method === "GET" && url.pathname === "/api/agents") {
    return Effect.sync(() => {
      json(response, 200, listAgents().map((agent) => ({
        name: agent.name,
        defaultModel: agent.defaultModel,
      })));
    });
  }
  if (request.method === "GET" && url.pathname === "/api/config") {
    return Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const configPath = join(registry.cwd, ".sandcastle", "config.json");
      const exists = yield* fs.exists(configPath).pipe(Effect.orElseSucceed(() => false));
      if (!exists) {
        json(response, 200, {});
        return;
      }
      const text = yield* fs.readFileString(configPath).pipe(Effect.orElseSucceed(() => "{}"));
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
      if (orchestrationRunning) {
        json(response, 409, { error: "An orchestration is already running" });
        return;
      }
      const body = yield* readBody(request).pipe(Effect.orElseSucceed(() => ""));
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
      const flags: OrchestrateFlags = {
        ...(parsed.agents !== undefined ? { agents: parsed.agents } : {}),
        ...(parsed.agent !== undefined ? { agent: parsed.agent } : {}),
        ...(parsed.model !== undefined ? { model: parsed.model } : {}),
        ...(parsed.sandbox !== undefined ? { sandbox: parsed.sandbox } : {}),
        ...(parsed.vcs !== undefined ? { vcs: parsed.vcs } : {}),
        ...(parsed.maxIterations !== undefined ? { maxIterations: parsed.maxIterations } : {}),
      };
      const prompt = parsed.prompt;
      const cwd = parsed.cwd ?? registry.cwd;
      // Ensure the workspace exists
      if (!workspaces.has(cwd)) {
        const registry = createRegistry(cwd);
        workspaces.set(cwd, {
          cwd,
          label: cwd.split("/").filter(Boolean).pop() ?? cwd,
          registry,
          vcs: "git" as const,
          jj: createDashboardJj(registry, undefined, "git"),
          trackRun: async () => { throw new Error("not implemented"); },
        });
      }
      orchestrationRunning = true;
      json(response, 202, { ok: true });

      const displayRefPromise = Effect.runPromise(Ref.make<readonly DisplayEntry[]>([]));
      displayRefPromise.then((displayRef) => {
        context.runFork(
          orchestratePrompt({ cwd, prompt, flags, name: parsed.name, dashboard: context.dashboard }).pipe(
            Effect.provide(Layer.merge(SilentDisplay.layer(displayRef), NodeFileSystem.layer)),
            Effect.catchAll((error) =>
              Effect.sync(() => {
                console.error("Orchestration failed:", error);
              }),
            ),
            Effect.ensuring(Effect.sync(() => {
              orchestrationRunning = false;
            })),
          ),
        );
      }).catch((error) => {
        console.error("Failed to create display ref:", error);
        orchestrationRunning = false;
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
