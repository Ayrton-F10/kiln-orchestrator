import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Effect, Runtime } from "effect";
import { z } from "zod";
import type { CapturedRunDiff } from "../extensions/RunObserver.js";
import type { RunDiffMetadata } from "../kiln/observability/runDiff.js";
import { hasCode } from "./http.js";

const metadataSchema = z.object({
  status: z.enum(["ready", "empty", "too-large"]),
  version: z.uuid(),
});

const runPromise = Runtime.runPromise(Runtime.defaultRuntime);

export const readDiffMetadata = (value: unknown): RunDiffMetadata | undefined =>
  metadataSchema.safeParse(value).data;

const directory = (cwd: string): string =>
  join(cwd, ".sandcastle", "dashboard-diffs");
const patchPath = (cwd: string, version: string): string =>
  join(directory(cwd), `${version}.patch`);

const ensureIgnored = (cwd: string) =>
  Effect.tryPromise(() =>
    writeFile(join(directory(cwd), ".gitignore"), "*\n", { flag: "wx" }),
  ).pipe(
    Effect.catchAll((error) =>
      hasCode(error, "EEXIST") ? Effect.void : Effect.fail(error),
    ),
  );

const writePatch = (cwd: string, diff: CapturedRunDiff, version: string) => {
  if (diff.status !== "ready") {
    return Effect.void;
  }
  const file = patchPath(cwd, version);
  const temporary = `${file}.tmp`;
  return Effect.gen(function* () {
    yield* Effect.tryPromise(() =>
      mkdir(directory(cwd), { recursive: true, mode: 0o700 }),
    );
    yield* ensureIgnored(cwd);
    yield* Effect.tryPromise(() =>
      writeFile(temporary, diff.patch, { mode: 0o600 }),
    );
    yield* Effect.tryPromise(() => rename(temporary, file));
  }).pipe(
    Effect.ensuring(
      Effect.tryPromise(() => rm(temporary, { force: true })).pipe(
        Effect.catchAll(() => Effect.void),
      ),
    ),
  );
};

export const storeRunDiff = (
  cwd: string,
  diff: CapturedRunDiff,
): Promise<RunDiffMetadata> =>
  runPromise(
    Effect.gen(function* () {
      const version = randomUUID();
      yield* writePatch(cwd, diff, version);
      return { status: diff.status, version };
    }),
  );

export const readRunDiff = (
  cwd: string,
  metadata: RunDiffMetadata,
): Promise<
  RunDiffMetadata | (RunDiffMetadata & { readonly patch: string })
> => {
  if (metadata.status !== "ready") {
    return Promise.resolve(metadata);
  }
  return runPromise(
    Effect.tryPromise(() =>
      readFile(patchPath(cwd, metadata.version), "utf8"),
    ).pipe(Effect.map((patch) => ({ ...metadata, patch }))),
  );
};

export const removeRunDiff = (
  cwd: string,
  metadata: RunDiffMetadata | undefined,
): Promise<void> => {
  if (metadata?.status !== "ready") {
    return Promise.resolve();
  }
  return runPromise(
    Effect.tryPromise(() =>
      rm(patchPath(cwd, metadata.version), { force: true }),
    ).pipe(Effect.catchAll(() => Effect.void)),
  );
};
