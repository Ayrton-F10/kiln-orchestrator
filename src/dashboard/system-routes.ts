import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Config, Effect } from "effect";
import { z } from "zod";
import { listAgents } from "../kiln/adapters/projectCatalog.js";

import { parseProjectCode } from "./display-ids.js";
import { hasCode, json, parseJson } from "./http.js";
import { getReviewAgentStatus } from "./review-agent.js";
import type { RouteContext } from "./route-types.js";

const configSchema = z.record(z.string(), z.unknown());

const readProjectConfig = (cwd: string) =>
  Effect.gen(function* () {
    const text = yield* Effect.tryPromise(() =>
      readFile(join(cwd, ".sandcastle", "config.json"), "utf8"),
    ).pipe(
      Effect.catchAll((error) =>
        hasCode(error, "ENOENT") ? Effect.void : Effect.fail(error),
      ),
    );
    if (text === undefined) {
      return undefined;
    }
    return yield* Effect.try(() => configSchema.parse(parseJson(text)));
  });

export const serveAgents = (context: RouteContext): Effect.Effect<void> =>
  Effect.sync(() => {
    json(
      context.response,
      200,
      listAgents().map((agent) => ({
        name: agent.name,
        defaultModel: agent.defaultModel,
      })),
    );
  });

export const serveReviewAgent = (
  context: RouteContext,
  cwd: string,
): Effect.Effect<void> =>
  Effect.tryPromise(() => getReviewAgentStatus(cwd)).pipe(
    Effect.map((result) => {
      json(context.response, 200, result);
      return undefined;
    }),
    Effect.catchAll(() =>
      Effect.sync(() => {
        json(context.response, 500, {
          error: "Could not read the review engine.",
        });
      }),
    ),
  );

export const serveConfig = (
  context: RouteContext,
  workspaceCwd: string,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const target = context.state.getWorkspace(workspaceCwd);
    if (target === undefined) {
      json(context.response, 404, { error: "Workspace not found." });
      return;
    }
    const config = yield* readProjectConfig(target.cwd);
    if (config === undefined) {
      json(context.response, 200, {});
      return;
    }
    json(context.response, 200, {
      ...config,
      projectCode: parseProjectCode(config.projectCode),
    });
  }).pipe(
    Effect.catchAll(() =>
      Effect.sync(() => {
        json(context.response, 500, {
          error: "Could not read the project config.",
        });
      }),
    ),
  );

export const serveSummary = (context: RouteContext): Effect.Effect<void> =>
  Effect.gen(function* () {
    const outputDir = yield* Config.string("OUTPUT_DIR").pipe(
      Config.withDefault("/tmp"),
    );
    const text = yield* Effect.tryPromise(() =>
      readFile(join(outputDir, "summary.md"), "utf8"),
    );
    context.response.writeHead(200, {
      "content-type": "text/markdown; charset=utf-8",
    });
    context.response.end(text);
  }).pipe(
    Effect.orElse(() =>
      Effect.sync(() => {
        context.response.writeHead(404, { "content-type": "text/plain" });
        context.response.end("No summary.md found.");
      }),
    ),
  );
