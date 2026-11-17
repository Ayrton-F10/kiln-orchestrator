/* oxlint-disable eslint/complexity, eslint/max-lines-per-function */
import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { Effect } from "effect";
import type { JjError } from "../JjWorkspaceManager.js";
import type { DashboardJj } from "./jj.js";
import type { DashboardRegistry } from "./registry.js";

interface RouteContext {
  readonly request: IncomingMessage;
  readonly response: ServerResponse;
  readonly registry: DashboardRegistry;
  readonly jj: DashboardJj;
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

const readUi = (): Effect.Effect<string> => {
  const directory = import.meta.dirname;
  return Effect.tryPromise(() =>
    readFile(join(directory, "dashboard", "ui", "index.html"), "utf8"),
  ).pipe(
    Effect.orElse(() =>
      Effect.tryPromise(() =>
        readFile(join(directory, "ui", "index.html"), "utf8"),
      ),
    ),
    Effect.orDie,
  );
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
    const { response, registry, jj } = context;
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
  const { request, response, registry } = context;
  const url = new URL(request.url ?? "/", "http://localhost");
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
    Effect.catchAllCause((cause) =>
      Effect.sync(() => {
        json(context.response, 500, { error: String(cause) });
      }),
    ),
  );
