/**
 * Writing the case and the resume instructions.
 *
 * The case is a file because that is the unit of accountability: it survives
 * the run, can be read without the dashboard, and is cheap to attach to an
 * issue. Re-running the same fingerprint bumps its occurrence count instead of
 * opening a duplicate.
 */

import { FileSystem } from "@effect/platform";
import { Effect, Option } from "effect";
import { join } from "node:path";
import { SupervisionError } from "./errors.js";
import { renderBody, renderHeader, renderResume } from "./incident.js";
import type { Evidence } from "./types.js";
import type { SupervisionVerdict } from "./verdict.js";

const failures = (action: string, path: string) => (cause: unknown) =>
  new SupervisionError({
    message: `${action} ${path}: ${cause instanceof Error ? cause.message : String(cause)}`,
  });

const occurrencesOf = (text: string): number => {
  const value = /^- occurrences: (?<count>\d+)$/mu.exec(text)?.groups?.[
    "count"
  ];
  return value === undefined ? 0 : Number(value);
};

const firstSeen = (text: string, now: Date): string =>
  /^- first seen: (?<seen>.+)$/mu.exec(text)?.groups?.["seen"] ??
  now.toISOString();

/** Write the case, bumping its occurrence count when it already exists. */
export const writeIncident = (params: {
  readonly root: string;
  readonly evidence: Evidence;
  readonly verdict: SupervisionVerdict;
  readonly fingerprint: string;
  readonly now: Date;
}): Effect.Effect<
  { readonly path: string; readonly occurrences: number },
  SupervisionError,
  FileSystem.FileSystem
> =>
  Effect.gen(function* () {
    const { root, evidence, verdict, fingerprint, now } = params;
    const fs = yield* FileSystem.FileSystem;
    const dir = join(root, ".sandcastle", "incidents");
    const path = join(dir, `${fingerprint}.md`);
    yield* fs
      .makeDirectory(dir, { recursive: true })
      .pipe(Effect.mapError(failures("Could not create", dir)));
    const previous = Option.getOrUndefined(
      yield* fs.readFileString(path).pipe(Effect.option),
    );
    const occurrences =
      previous === undefined ? 1 : occurrencesOf(previous) + 1;
    const seenAt =
      previous === undefined ? now.toISOString() : firstSeen(previous, now);
    const occurrence =
      previous === undefined
        ? ""
        : `\n\n## Occurrence ${now.toISOString()}\n\n- run: ${evidence.run.id}\n- phase: ${evidence.run.phase ?? "?"}\n- diagnosis: ${verdict.diagnosis.split("\n")[0] ?? ""}\n`;
    const text = `${renderHeader({
      evidence,
      verdict,
      fingerprint,
      occurrences,
      seenAt,
    })}\n\n${renderBody({ evidence, verdict })}${occurrence}`;
    yield* fs
      .writeFileString(path, text)
      .pipe(Effect.mapError(failures("Could not write", path)));
    return { path, occurrences };
  });

/** Write the instructions the next worker would receive, if there are any. */
export const writeResume = (params: {
  readonly root: string;
  readonly fingerprint: string;
  readonly verdict: SupervisionVerdict;
}): Effect.Effect<
  string | undefined,
  SupervisionError,
  FileSystem.FileSystem
> => {
  const { root, fingerprint, verdict } = params;
  if (verdict.resumeInstructions === undefined) {
    return Effect.sync(() => undefined);
  }
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dir = join(root, ".sandcastle", "incidents");
    const path = join(dir, `${fingerprint}-resume.md`);
    yield* fs
      .makeDirectory(dir, { recursive: true })
      .pipe(Effect.mapError(failures("Could not create", dir)));
    yield* fs
      .writeFileString(path, renderResume(verdict))
      .pipe(Effect.mapError(failures("Could not write", path)));
    return path;
  });
};
