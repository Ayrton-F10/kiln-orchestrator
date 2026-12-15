import { Effect } from "effect";
import { servePickFolder } from "./folder-picker.js";
import { serveIssues } from "./issue-routes.js";
import type { Route, RouteContext, RouteEffect } from "./route-types.js";
import { resolveWorkspace } from "./route-workspace.js";
import {
  serveAgents,
  serveConfig,
  serveReviewAgent,
  serveSummary,
} from "./system-routes.js";
import { readUi, serveAsset } from "./ui-assets.js";
import { serveWorkspaces } from "./workspace-routes.js";

const registryCwd = (context: RouteContext, url: URL): string | undefined =>
  resolveWorkspace(context, url)?.registry.cwd;

const serveRoot = (context: RouteContext): RouteEffect =>
  readUi().pipe(
    Effect.tap((html) =>
      Effect.sync(() => {
        context.response.writeHead(200, {
          "content-type": "text/html; charset=utf-8",
        });
        context.response.end(html);
      }),
    ),
    Effect.asVoid,
  );

const path = (url: URL): string => url.pathname;

const workspaces: Route = {
  method: "GET",
  matches: (url) => path(url) === "/api/workspaces",
  handle: (context, url) => serveWorkspaces(context, url),
};

const addWorkspace: Route = {
  method: "POST",
  matches: (url) => path(url) === "/api/workspaces",
  handle: (context, url) => serveWorkspaces(context, url),
};

const removeWorkspace: Route = {
  method: "DELETE",
  matches: (url) => path(url) === "/api/workspaces",
  handle: (context, url) => serveWorkspaces(context, url),
};

export const systemRoutes: readonly Route[] = [
  workspaces,
  addWorkspace,
  removeWorkspace,
  {
    method: "GET",
    matches: (url) => path(url) === "/api/pick-folder",
    handle: (context) => servePickFolder(context.response),
  },
  {
    method: "GET",
    matches: (url) => path(url) === "/api/agents",
    handle: (context) => serveAgents(context),
  },
  {
    method: "GET",
    matches: (url) => path(url) === "/api/review-agent",
    handle: (context, url) => {
      const cwd = registryCwd(context, url);
      return cwd === undefined ? Effect.void : serveReviewAgent(context, cwd);
    },
  },
  {
    method: "GET",
    matches: (url) => path(url) === "/api/config",
    handle: (context, url) => {
      const cwd = registryCwd(context, url);
      return cwd === undefined ? Effect.void : serveConfig(context, cwd);
    },
  },
  {
    method: "GET",
    matches: (url) => path(url) === "/api/issues",
    handle: (context, url) => {
      const cwd = registryCwd(context, url);
      return cwd === undefined ? Effect.void : serveIssues(context, cwd);
    },
  },
  {
    method: "GET",
    matches: (url) => path(url).startsWith("/assets/"),
    handle: (context, url) => serveAsset(url, context.response),
  },
  {
    method: "GET",
    matches: (url) => path(url) === "/",
    handle: (context) => serveRoot(context),
  },
  {
    method: "GET",
    matches: (url) => path(url) === "/api/summary",
    handle: (context) => serveSummary(context),
  },
];
