import { Effect } from "effect";
import { json, readBody, rejectForeignOrigin } from "./http.js";
import { prepareLaunch } from "./orchestrate-launch.js";
import {
  buildFlags,
  launchName,
  parseOrchestration,
} from "./orchestrate-request.js";
import type { ParsedOrchestration } from "./orchestrate-request.js";
import type { RouteContext } from "./route-types.js";
import { resolveWorkspace } from "./route-workspace.js";

const launchOrchestration = (input: {
  readonly context: RouteContext;
  readonly cwd: string;
  readonly parsed: ParsedOrchestration;
  readonly flags: ReturnType<typeof buildFlags>;
}) => {
  const { context, cwd, parsed, flags } = input;
  const orchestrationId = crypto.randomUUID();
  return context.orchestration.launch(cwd, {
    orchestrationId,
    prompt: parsed.prompt,
    launch: {
      taskFile: `.sandcastle/orchestrate-${orchestrationId}.${parsed.direct ? "json" : "md"}`,
      flags,
      name: launchName(parsed.parsed, parsed.title),
    },
  });
};

const requestTarget = (
  context: RouteContext,
  url: URL,
  parsed: ParsedOrchestration,
):
  | { readonly cwd: string }
  | { readonly status: number; readonly error: string }
  | undefined => {
  const workspace = resolveWorkspace(context, url);
  if (workspace === undefined) {
    return undefined;
  }
  const cwd = parsed.parsed.cwd ?? workspace.registry.cwd;
  if (!context.orchestration.isRunning(cwd)) {
    return { cwd };
  }
  return {
    status: 409,
    error: `An orchestration is already running in ${cwd}`,
  };
};

export const serveOrchestrate = (context: RouteContext, url: URL) =>
  Effect.gen(function* () {
    if (
      rejectForeignOrigin(context, "Orchestrate must come from the dashboard.")
    ) {
      return;
    }
    const body = yield* readBody(context.request).pipe(
      Effect.orElseSucceed(() => ""),
    );
    const parsed = parseOrchestration(body);
    if ("error" in parsed) {
      json(context.response, 400, { error: parsed.error });
      return;
    }
    const target = requestTarget(context, url, parsed);
    if (target === undefined) {
      return;
    }
    if ("error" in target) {
      json(context.response, target.status, { error: target.error });
      return;
    }
    const flags = buildFlags(parsed.parsed, parsed.direct);
    const rejected = yield* prepareLaunch({
      context,
      cwd: target.cwd,
      parsed,
      flags,
    });
    if (rejected !== undefined) {
      json(context.response, rejected.status, rejected.body);
      return;
    }
    const result = launchOrchestration({
      context,
      cwd: target.cwd,
      parsed,
      flags,
    });
    json(context.response, result.status, result.body);
  });
