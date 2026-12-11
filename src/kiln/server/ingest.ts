/**
 * Token-authenticated ingest endpoints. A CLI that runs an orchestration in its
 * own process publishes plans, run lifecycle and agent events here; the server
 * applies them to the dashboard state it owns and broadcasts the existing SSE
 * events. The bearer token is the one the bootstrap wrote to the discovery
 * file, so only a client that read it can publish.
 */

import { timingSafeEqual } from "node:crypto";
import { DateTime, Effect, Option } from "effect";
import { applyEventToRun } from "../../dashboard/apply-event.js";
import { json, parseJson, readBody } from "../../dashboard/http.js";
import type { DashboardRegistry } from "../../dashboard/registry-types.js";
import type { Route, RouteContext } from "../../dashboard/route-types.js";
import type { DashboardEvent, DashboardRun } from "../../dashboard/types.js";
import {
  blockSchema,
  eventSchema,
  planSchema,
  runSchema,
} from "./ingest-schemas.js";
import type { RunInput } from "./ingest-schemas.js";

const BEARER = "Bearer ";

const tokenMatches = (context: RouteContext, token: string): boolean => {
  const header = context.request.headers.authorization;
  if (header === undefined || !header.startsWith(BEARER)) {
    return false;
  }
  const provided = Buffer.from(header.slice(BEARER.length));
  const expected = Buffer.from(token);
  return (
    provided.length === expected.length && timingSafeEqual(provided, expected)
  );
};

/** Write a 401 and return false when the request carries no valid token. */
const authorized = (context: RouteContext, token: string): boolean => {
  if (tokenMatches(context, token)) {
    return true;
  }
  json(context.response, 401, { error: "Unauthorized" });
  return false;
};

const workspaceFor = (context: RouteContext, url: URL) =>
  context.state.getWorkspace(
    url.searchParams.get("cwd") ?? context.state.defaultWorkspace.cwd,
  ) ?? context.state.defaultWorkspace;

const readJson = (request: RouteContext["request"]): Effect.Effect<unknown> =>
  readBody(request).pipe(
    Effect.map(parseJson),
    Effect.orElseSucceed(() => undefined),
  );

/** The current time as a `Date`, without the global `Date` constructor. */
const nowDate = (): Date => DateTime.toDate(DateTime.unsafeNow());

const makeRunEntry = (input: RunInput): DashboardRun => ({
  runId: input.runId,
  label: input.label,
  workspaceName: input.workspaceName,
  vcs: input.vcs,
  issueRef: input.issueRef,
  meta: input.meta,
  status: "running",
  iteration: 0,
  startedAt:
    input.startedAt === undefined
      ? nowDate()
      : DateTime.toDate(DateTime.unsafeMake(input.startedAt)),
  abortController: new AbortController(),
  latestChanges: [],
  events: [],
});

/** Create the run if the server has not seen it, or reopen it if it stopped. */
const registerRun = (registry: DashboardRegistry, input: RunInput): void => {
  const existing = registry.runs.get(input.runId);
  if (existing !== undefined && existing.status === "running") {
    if (input.meta !== undefined) {
      existing.meta = input.meta;
    }
    return;
  }
  // A run that already finished can start again — a rerun, or a phase shared
  // by every wave, like the merger. Reopen it rather than folding the new
  // events into a terminal record.
  const run = makeRunEntry(input);
  if (existing !== undefined) {
    run.events.push(...existing.events);
    run.checkpoint = existing.checkpoint;
  }
  registry.runs.set(run.runId, run);
  registry.publish({
    type: "run_started",
    runId: run.runId,
    timestamp: run.startedAt,
  });
};

const applyToRun = (
  registry: DashboardRegistry,
  event: DashboardEvent,
): void => {
  const run = registry.runs.get(event.runId);
  if (run !== undefined) {
    applyEventToRun(run, event);
  }
};

const ingestPlan = (context: RouteContext, url: URL, token: string) =>
  Effect.gen(function* () {
    if (!authorized(context, token)) {
      return;
    }
    const parsed = planSchema.safeParse(yield* readJson(context.request));
    if (!parsed.success) {
      json(context.response, 400, { error: "Invalid plan" });
      return;
    }
    workspaceFor(context, url).registry.declarePlan(parsed.data);
    json(context.response, 200, { ok: true });
  });

const ingestRun = (context: RouteContext, url: URL, token: string) =>
  Effect.gen(function* () {
    if (!authorized(context, token)) {
      return;
    }
    const parsed = runSchema.safeParse(yield* readJson(context.request));
    if (!parsed.success) {
      json(context.response, 400, { error: "Invalid run" });
      return;
    }
    registerRun(workspaceFor(context, url).registry, parsed.data);
    json(context.response, 200, { ok: true });
  });

const ingestEvent = (context: RouteContext, url: URL, token: string) =>
  Effect.gen(function* () {
    if (!authorized(context, token)) {
      return;
    }
    const parsed = eventSchema.safeParse(yield* readJson(context.request));
    if (!parsed.success) {
      json(context.response, 400, { error: "Invalid event" });
      return;
    }
    const timestamp = DateTime.make(parsed.data.timestamp);
    if (Option.isNone(timestamp)) {
      json(context.response, 400, { error: "Invalid event timestamp" });
      return;
    }
    const event: DashboardEvent = {
      ...parsed.data,
      timestamp: DateTime.toDate(timestamp.value),
    };
    if (event.type === "agent" && event.event === undefined) {
      json(context.response, 400, { error: "An agent event needs a payload" });
      return;
    }
    const { registry } = workspaceFor(context, url);
    applyToRun(registry, event);
    registry.publish(event);
    json(context.response, 200, { ok: true });
  });

const ingestBlock = (context: RouteContext, url: URL, token: string) =>
  Effect.gen(function* () {
    if (!authorized(context, token)) {
      return;
    }
    const parsed = blockSchema.safeParse(yield* readJson(context.request));
    if (!parsed.success) {
      json(context.response, 400, { error: "Invalid block" });
      return;
    }
    const { orchestrationId, taskKey } = parsed.data;
    workspaceFor(context, url).registry.blockTask(orchestrationId, taskKey);
    json(context.response, 200, { ok: true });
  });

/** The ingest routes, matched ahead of the dashboard's built-in table. */
export const ingestRoutes = (input: {
  readonly token: string;
}): readonly Route[] => [
  {
    method: "POST",
    matches: (url) => url.pathname === "/api/ingest/plan",
    handle: (context, url) => ingestPlan(context, url, input.token),
  },
  {
    method: "POST",
    matches: (url) => url.pathname === "/api/ingest/run",
    handle: (context, url) => ingestRun(context, url, input.token),
  },
  {
    method: "POST",
    matches: (url) => url.pathname === "/api/ingest/event",
    handle: (context, url) => ingestEvent(context, url, input.token),
  },
  {
    method: "POST",
    matches: (url) => url.pathname === "/api/ingest/block",
    handle: (context, url) => ingestBlock(context, url, input.token),
  },
];
