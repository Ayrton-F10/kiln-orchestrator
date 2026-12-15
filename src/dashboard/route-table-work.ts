import { Effect } from "effect";
import {
  editOrchestrationHistory,
  serveAbort,
  serveEvents,
  serveRerun,
  serveState,
} from "./control-routes.js";
import { serveDiff, serveReport } from "./diff-routes.js";
import { serveOrchestrate } from "./orchestrate-route.js";
import type { Route, RouteContext } from "./route-types.js";
import { resolveWorkspace } from "./route-workspace.js";
import {
  servePublishWorkGraph,
  serveReplaceWorkGraph,
  serveWorkGraph,
} from "./work-graph-routes.js";

const workspaceRegistry = (context: RouteContext, url: URL) =>
  resolveWorkspace(context, url)?.registry;

const isDiffPath = (url: URL): boolean =>
  url.pathname === "/api/jj/diff" ||
  /^\/api\/runs\/[^/]+\/diff$/u.test(url.pathname);

export const workRoutes: readonly Route[] = [
  {
    method: "POST",
    matches: (url) => url.pathname === "/api/orchestrate",
    handle: (context, url) => serveOrchestrate(context, url),
  },
  {
    method: "GET",
    matches: (url) => url.pathname === "/api/events",
    handle: (context, url) => serveEvents(context, url),
  },
  {
    method: "PATCH",
    matches: (url) =>
      /^\/api\/orchestrations\/[^/]+\/history$/u.test(url.pathname),
    handle: (context, url) => editOrchestrationHistory(context, url),
  },
  {
    method: "GET",
    matches: (url) => url.pathname === "/api/state",
    handle: (context, url) => serveState(context, url),
  },
  {
    method: "GET",
    matches: (url) => url.pathname === "/api/work-graph",
    handle: (context, url) => serveWorkGraph(context, url),
  },
  {
    method: "PUT",
    matches: (url) => url.pathname === "/api/work-graph",
    handle: (context, url) => serveReplaceWorkGraph(context, url),
  },
  {
    method: "POST",
    matches: (url) => url.pathname === "/api/work-graph/publish",
    handle: (context, url) => servePublishWorkGraph(context, url),
  },
  {
    method: "GET",
    matches: isDiffPath,
    handle: (context, url) => serveDiff(context, url),
  },
  {
    method: "GET",
    matches: (url) => /^\/api\/runs\/[^/]+\/report$/u.test(url.pathname),
    handle: (context, url) => {
      const registry = workspaceRegistry(context, url);
      return registry === undefined
        ? Effect.void
        : serveReport(context, url, registry);
    },
  },
  {
    method: "POST",
    matches: (url) => /^\/api\/runs\/[^/]+\/rerun$/u.test(url.pathname),
    handle: (context, url) => serveRerun(context, url),
  },
  {
    method: "POST",
    matches: (url) => /^\/api\/runs\/[^/]+\/abort$/u.test(url.pathname),
    handle: (context, url) => serveAbort(context, url),
  },
];
