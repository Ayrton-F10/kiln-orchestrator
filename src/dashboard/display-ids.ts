import {
  link,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { Effect, Runtime } from "effect";
import { z } from "zod";
import { hasCode } from "./http.js";

const recordSchema = z.object({ key: z.string(), prefix: z.string() });
const configSchema = z.object({ projectCode: z.unknown() });

const runPromise = Runtime.runPromise(Runtime.defaultRuntime);

export const parseProjectCode = (value: unknown): string | undefined => {
  if (typeof value !== "string") {
    return undefined;
  }
  const prefix = value.trim().toUpperCase();
  return /^[A-Z][A-Z0-9]{0,7}$/u.test(prefix) ? prefix : undefined;
};

const parsePrefix = (text: string): string => {
  try {
    const config = configSchema.parse(JSON.parse(text));
    return parseProjectCode(config.projectCode) ?? "RUN";
  } catch {
    return "RUN";
  }
};

const readPrefix = (cwd: string): Effect.Effect<string> =>
  Effect.tryPromise(() =>
    readFile(join(cwd, ".sandcastle", "config.json"), "utf8"),
  ).pipe(
    Effect.map(parsePrefix),
    Effect.catchAll(() => Effect.succeed("RUN")),
  );

const parseRecord = (text: string): z.infer<typeof recordSchema> =>
  recordSchema.parse(JSON.parse(text));

const encodeRecord = (key: string, prefix: string): string =>
  JSON.stringify({ key, prefix });

const readRecord = (path: string) =>
  Effect.tryPromise(() => readFile(path, "utf8")).pipe(
    Effect.map(parseRecord),
    Effect.catchAll((error) =>
      hasCode(error, "ENOENT") ? Effect.void : Effect.die(error),
    ),
  );

const prepare = (directory: string) =>
  Effect.gen(function* () {
    yield* Effect.tryPromise(() => mkdir(directory, { recursive: true })).pipe(
      Effect.catchAll((error) => Effect.die(error)),
    );
    yield* Effect.tryPromise(() =>
      writeFile(join(directory, ".gitignore"), "*\n", { flag: "wx" }),
    ).pipe(
      Effect.catchAll((error) =>
        hasCode(error, "EEXIST") ? Effect.void : Effect.die(error),
      ),
    );
  });

const reserve = (directory: string, path: string, data: string) =>
  Effect.gen(function* () {
    const temporary = yield* Effect.tryPromise(() =>
      mkdtemp(join(directory, ".pending-")),
    ).pipe(Effect.catchAll((error) => Effect.die(error)));
    const source = join(temporary, "record");
    return yield* Effect.gen(function* () {
      yield* Effect.tryPromise(() => writeFile(source, data));
      // Publish a complete record and claim its number in one operation.
      yield* Effect.tryPromise(() => link(source, path));
      return true;
    }).pipe(
      Effect.catchAll((error) =>
        hasCode(error, "EEXIST") ? Effect.succeed(false) : Effect.die(error),
      ),
      Effect.ensuring(
        Effect.tryPromise(() =>
          rm(temporary, { recursive: true, force: true }),
        ).pipe(Effect.catchAll(() => Effect.void)),
      ),
    );
  });

interface ClaimState {
  sequence: number;
}

const makeClaimer = (
  directory: string,
  ids: Map<string, string>,
  state: ClaimState,
) => {
  const claim = (key: string, prefix: string): Effect.Effect<void> =>
    Effect.gen(function* () {
      if (ids.has(key)) {
        return;
      }
      const path = join(directory, String(state.sequence));
      const existing = yield* readRecord(path);
      if (existing !== undefined) {
        ids.set(existing.key, `${existing.prefix}-${String(state.sequence)}`);
        state.sequence++;
        yield* claim(key, prefix);
        return;
      }
      if (yield* reserve(directory, path, encodeRecord(key, prefix))) {
        ids.set(key, `${prefix}-${String(state.sequence)}`);
        state.sequence++;
        return;
      }
      yield* claim(key, prefix);
    });
  const assign = (key: string, prefix: string): Effect.Effect<void> =>
    Effect.gen(function* () {
      if (!ids.has(key)) {
        yield* prepare(directory);
        yield* claim(key, prefix);
      }
    });
  return { assign };
};

export const createDisplayIds = (cwd: string) => {
  const directory = join(cwd, ".sandcastle", "dashboard-ids");
  const ids = new Map<string, string>();
  const pendingKeys = new Set<string>();
  const state: ClaimState = { sequence: 1 };
  const { assign } = makeClaimer(directory, ids, state);
  let tail = Promise.resolve();
  return {
    add: (key: string): void => {
      if (ids.has(key) || pendingKeys.has(key)) {
        return;
      }
      pendingKeys.add(key);
      const prefix = readPrefix(cwd);
      tail = tail
        .then(() =>
          runPromise(
            Effect.gen(function* () {
              const resolved = yield* prefix;
              yield* assign(key, resolved);
            }),
          ),
        )
        // An unavailable workspace disk must not interrupt a run.
        .catch(() => undefined)
        .finally(() => {
          pendingKeys.delete(key);
        });
    },
    ready: (): Promise<void> => tail,
    get: (key: string): string | undefined => ids.get(key),
  };
};

export const runDisplayKey = (run: {
  runId: string;
  meta?: { orchestrationId: string };
}): string =>
  run.meta === undefined
    ? `run:${run.runId}`
    : orchestrationDisplayKey(run.meta.orchestrationId);

export const orchestrationDisplayKey = (id: string): string =>
  `orchestration:${id}`;
