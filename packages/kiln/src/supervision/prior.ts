/**
 * Prior cases, read from the local incident cache.
 *
 * The cache is the supervisor's memory: a fingerprint it recognises is a
 * failure it does not have to investigate from scratch. The files are written
 * by {@link writeIncident} and are safe to delete at any time.
 */

import { FileSystem } from "@effect/platform";
import { Effect, Option } from "effect";
import type { PriorIncident } from "./types.js";

const MAX_PRIOR_INCIDENTS = 5;

const firstLine = (text: string | undefined): string | undefined => {
  const line = text?.split("\n").find((part) => part.trim() !== "");
  return line?.trim();
};

const parse = (name: string, text: string): PriorIncident => ({
  fingerprint: name.replace(/\.md$/u, ""),
  title: /^# (?<title>.+)$/mu.exec(text)?.groups?.["title"] ?? name,
  class: /^- class: (?<class>.+)$/mu.exec(text)?.groups?.["class"],
  occurrences: /^- occurrences: (?<count>\d+)$/mu.exec(text)?.groups?.[
    "count"
  ],
  resolution: firstLine(
    /^## Resolution\n+(?<body>[\s\S]*?)(?=\n## |$)/mu.exec(text)?.groups?.[
      "body"
    ],
  ),
});

/** Read up to five prior cases, newest files first when the OS orders them. */
export const readPriorIncidents = (
  root: string,
): Effect.Effect<readonly PriorIncident[], never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const entries = yield* fs
      .readDirectory(`${root}/.sandcastle/incidents`)
      .pipe(Effect.option);
    const names = Option.getOrUndefined(entries);
    if (names === undefined) {
      return [];
    }
    const loaded = yield* Effect.forEach(
      names
        .filter((name) => name.endsWith(".md"))
        .slice(0, MAX_PRIOR_INCIDENTS),
      (name) =>
        fs
          .readFileString(`${root}/.sandcastle/incidents/${name}`)
          .pipe(
            Effect.option,
            Effect.map((text) => {
              const value = Option.getOrUndefined(text);
              return value === undefined ? undefined : parse(name, value);
            }),
          ),
      { concurrency: "unbounded" },
    );
    return loaded.filter(
      (incident): incident is PriorIncident => incident !== undefined,
    );
  }).pipe(Effect.orElseSucceed(() => []));
