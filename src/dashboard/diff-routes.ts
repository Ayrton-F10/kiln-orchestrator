import { Effect } from "effect";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { json } from "./http.js";
import type { DashboardRegistry } from "./registry-types.js";
import type { RouteContext } from "./route-types.js";
import { resolveWorkspace } from "./route-workspace.js";
import { readRunDiff } from "./run-diff-store.js";
import type { DashboardWorkspace } from "./workspace.js";
import type { JjError } from "../kiln/jj/service.js";

const resolveDiffRev = (
  url: URL,
  entry: ReturnType<DashboardRegistry["runs"]["get"]>,
): string | null | undefined =>
  url.pathname.startsWith("/api/runs/")
    ? (entry?.latestChanges.at(-1)?.commitId ??
      (entry?.workspaceName === undefined ? "@" : `${entry.workspaceName}@`))
    : url.searchParams.get("rev");

const serveRecordedDiff = (
  context: RouteContext,
  url: URL,
  workspace: DashboardWorkspace,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const runId = yield* Effect.try(() =>
      decodeURIComponent(url.pathname.split("/")[3] ?? ""),
    ).pipe(Effect.orElseSucceed(() => undefined));
    const entry =
      runId === undefined ? undefined : workspace.registry.runs.get(runId);
    if (entry === undefined) {
      json(context.response, 404, { error: "Run not found" });
      return;
    }
    const metadata = entry.recordedDiff;
    const diff =
      metadata === undefined
        ? undefined
        : yield* Effect.tryPromise(() =>
            readRunDiff(workspace.registry.cwd, metadata),
          ).pipe(Effect.orElseSucceed(() => undefined));
    json(context.response, 200, diff ?? { status: "unavailable" });
  });

const serveChangesDiff = (
  context: RouteContext,
  url: URL,
  workspace: DashboardWorkspace,
): Effect.Effect<void, JjError> =>
  Effect.gen(function* () {
    const { registry } = workspace;
    const isRun = url.pathname.startsWith("/api/runs/");
    const entry = registry.runs.get(url.pathname.split("/").at(3) ?? "");
    if (isRun && entry === undefined) {
      json(context.response, 404, { error: "Run not found" });
      return;
    }
    if (isRun && entry?.latestChanges.at(-1)?.empty === true) {
      context.response.writeHead(200, {
        "content-type": "text/plain; charset=utf-8",
      });
      context.response.end("");
      return;
    }
    const rev = resolveDiffRev(url, entry);
    if (
      rev === null ||
      rev === undefined ||
      rev.length === 0 ||
      rev.length > 200
    ) {
      json(context.response, 400, { error: "Invalid revision" });
      return;
    }
    const diff = yield* workspace.jj.diff(rev);
    context.response.writeHead(200, {
      "content-type": "text/plain; charset=utf-8",
    });
    context.response.end(diff);
  });

export const serveDiff = (
  context: RouteContext,
  url: URL,
): Effect.Effect<void, JjError> => {
  const workspace = resolveWorkspace(context, url);
  if (workspace === undefined) {
    return Effect.void;
  }
  if (
    url.searchParams.get("scope") === "run" &&
    url.pathname.startsWith("/api/runs/")
  ) {
    return serveRecordedDiff(context, url, workspace);
  }
  return serveChangesDiff(context, url, workspace);
};

/** Serve a persisted PR-Agent report: markdown by default, JSON with `?format=json`. */
export const serveReport = (
  context: RouteContext,
  url: URL,
  registry: DashboardRegistry,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const runId = decodeURIComponent(url.pathname.split("/").at(3) ?? "");
    const entry = registry.runs.get(runId);
    if (entry?.reportPath === undefined) {
      json(context.response, 404, { error: "Report not found" });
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
      json(context.response, 404, { error: "Report not found" });
      return;
    }
    context.response.writeHead(200, {
      "content-type": wantJson
        ? "application/json; charset=utf-8"
        : "text/markdown; charset=utf-8",
      "cache-control": "no-store",
    });
    context.response.end(contents);
  });
