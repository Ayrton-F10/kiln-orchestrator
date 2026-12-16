import { json } from "./http.js";
import type { RouteContext } from "./route-types.js";
import type { DashboardWorkspace } from "./workspace.js";

/**
 * Resolve the workspace for a route. An omitted `cwd` uses the default
 * workspace; an explicit unknown `cwd` is a 404, never a silent fallback.
 */
export const resolveWorkspace = (
  context: RouteContext,
  url: URL,
): DashboardWorkspace | undefined => {
  const cwd = url.searchParams.get("cwd");
  if (cwd === null) {
    return context.state.defaultWorkspace;
  }
  const workspace = context.state.getWorkspace(cwd);
  if (workspace === undefined) {
    json(context.response, 404, { error: "Workspace not found" });
  }
  return workspace;
};
