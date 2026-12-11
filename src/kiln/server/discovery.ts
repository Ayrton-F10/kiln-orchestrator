/**
 * Server discovery: the file that tells Kiln clients where the local server is
 * and how to authenticate to it.
 *
 * The entry lives at `$XDG_CONFIG_HOME/kiln/server.json`, falling back to
 * `~/.config/kiln/server.json`, and holds `{url, pid, token, generation,
 * startedAt, version}`. It is written atomically — a temp file is renamed into
 * place — so a reader never sees a half-written entry.
 *
 * A client reads the entry and health-checks the advertised server against
 * `GET <url>/api/health`, comparing the reported pid with the one in the file.
 * A live server is reused; a stale, unreachable or pid-mismatched entry is
 * reported as stale so the caller can start a fresh server and replace it. The
 * token is the credential clients present on the server's ingest endpoints.
 */

import { FetchHttpClient, FileSystem, HttpClient } from "@effect/platform";
import { NodeFileSystem } from "@effect/platform-node";
import { Effect, Layer, ManagedRuntime, Option, Schema } from "effect";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { env } from "node:process";
import { ServerDiscoveryError } from "./errors.js";

/** A discovered Kiln server: where it is, and the credentials to reach it. */
export interface ServerEntry {
  /** Base URL clients use to reach the server, e.g. `http://127.0.0.1:3417`. */
  readonly url: string;
  /** Process id of the server, checked against the health probe. */
  readonly pid: number;
  /** Bearer token clients present on the ingest endpoints. */
  readonly token: string;
  /** Monotonic counter, bumped on every server start. */
  readonly generation: number;
  /** ISO timestamp of the server start. */
  readonly startedAt: string;
  /** Server version string. */
  readonly version: string;
}

const entrySchema = Schema.Struct({
  url: Schema.String,
  pid: Schema.Number,
  token: Schema.String,
  generation: Schema.Number,
  startedAt: Schema.String,
  version: Schema.String,
});

const decodeEntry = Schema.decodeUnknown(Schema.parseJson(entrySchema));
const encodeEntry = Schema.encodeUnknown(
  Schema.parseJson(entrySchema, { space: 2 }),
);

/** The identity a live server reports from `GET <url>/api/health`. */
export interface ServerHealth {
  /** The pid the server process reports. */
  readonly pid: number;
  /** Workspace root the server owns, when it reports one. */
  readonly workspace?: string;
}

/**
 * A health probe. Production uses {@link probeServerHealth}; tests inject a
 * fake so discovery is exercised without a live server. It resolves to the
 * server's health, or `undefined` when the server is unreachable.
 */
export type HealthProbe = (url: string) => Promise<ServerHealth | undefined>;

/** What a read of the discovery file found. */
export type ServerDiscovery =
  | { readonly status: "none" }
  | { readonly status: "stale" }
  | { readonly status: "live"; readonly server: ServerEntry };

const healthSchema = Schema.Struct({
  pid: Schema.Number,
  workspace: Schema.optional(Schema.String),
});
const decodeHealth = Schema.decodeUnknown(healthSchema);

const NONE: ServerDiscovery = { status: "none" };
const STALE: ServerDiscovery = { status: "stale" };

/** The discovery file's path, honouring `XDG_CONFIG_HOME`. */
export const serverDiscoveryPath = (): string => {
  const configured = env["XDG_CONFIG_HOME"];
  const home =
    configured === undefined || configured === ""
      ? join(homedir(), ".config")
      : configured;
  return join(home, "kiln", "server.json");
};

const describe = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

const ioError = (
  action: string,
  path: string,
  cause: unknown,
): ServerDiscoveryError =>
  new ServerDiscoveryError({
    message: `Could not ${action} the server discovery file at ${path}: ${describe(cause)}`,
  });

const entryError = (action: string, cause: unknown): ServerDiscoveryError =>
  new ServerDiscoveryError({
    message: `Could not ${action} the server discovery entry: ${describe(cause)}`,
  });

let temporaryCounter = 0;

const temporaryPath = (path: string): string => {
  temporaryCounter += 1;
  return `${path}.${String(process.pid)}.${String(temporaryCounter)}.tmp`;
};

const runtime = ManagedRuntime.make(
  Layer.merge(NodeFileSystem.layer, FetchHttpClient.layer),
);

type EffectHealthProbe = (
  url: string,
) => Effect.Effect<ServerHealth | undefined, never, HttpClient.HttpClient>;

const defaultProbeEffect: EffectHealthProbe = (url) =>
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient;
    const response = yield* client
      .get(`${url.replace(/\/+$/u, "")}/api/health`)
      .pipe(Effect.orElseSucceed(() => undefined));
    if (response === undefined || response.status !== 200) {
      return undefined;
    }
    const body = yield* response.json.pipe(
      Effect.orElseSucceed(() => undefined),
    );
    const health = yield* decodeHealth(body).pipe(Effect.option);
    if (Option.isNone(health)) {
      return undefined;
    }
    return {
      pid: health.value.pid,
      ...(health.value.workspace === undefined
        ? {}
        : { workspace: health.value.workspace }),
    };
  });

/** The production health probe: `GET <url>/api/health`, reading the pid. */
export const probeServerHealth: HealthProbe = (url) =>
  runtime.runPromise(defaultProbeEffect(url));

const injectProbe =
  (probe: HealthProbe): EffectHealthProbe =>
  (url: string) =>
    Effect.tryPromise({
      try: () => probe(url),
      catch: (cause) =>
        new ServerDiscoveryError({
          message: `Health probe failed: ${describe(cause)}`,
        }),
    }).pipe(Effect.orElseSucceed(() => undefined));

const readEffect = (
  probe: EffectHealthProbe,
): Effect.Effect<
  ServerDiscovery,
  ServerDiscoveryError,
  FileSystem.FileSystem | HttpClient.HttpClient
> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = serverDiscoveryPath();
    const present = yield* fs
      .exists(path)
      .pipe(Effect.orElseSucceed(() => false));
    if (!present) {
      return NONE;
    }
    const text = yield* fs
      .readFileString(path)
      .pipe(Effect.orElseSucceed(() => undefined));
    if (text === undefined) {
      return STALE;
    }
    const decoded = yield* decodeEntry(text).pipe(Effect.option);
    if (Option.isNone(decoded)) {
      return STALE;
    }
    const server = decoded.value;
    const health = yield* probe(server.url);
    return health !== undefined && health.pid === server.pid
      ? { status: "live", server }
      : STALE;
  });

/**
 * Read the discovery file. Returns `none` when it is missing, `live` when the
 * advertised server answers the probe with its own pid, and `stale` otherwise
 * (unreachable, pid mismatch, or an unreadable entry) so the caller can
 * replace it.
 */
export const readServerDiscovery = (
  probe: HealthProbe,
): Promise<ServerDiscovery> =>
  runtime.runPromise(readEffect(injectProbe(probe)));

const readEntryEffect = (): Effect.Effect<
  ServerEntry | undefined,
  never,
  FileSystem.FileSystem
> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = serverDiscoveryPath();
    const present = yield* fs
      .exists(path)
      .pipe(Effect.orElseSucceed(() => false));
    if (!present) {
      return undefined;
    }
    const text = yield* fs
      .readFileString(path)
      .pipe(Effect.orElseSucceed(() => undefined));
    if (text === undefined) {
      return undefined;
    }
    const decoded = yield* decodeEntry(text).pipe(Effect.option);
    return Option.isNone(decoded) ? undefined : decoded.value;
  });

/**
 * Read the discovery entry as written, whether or not its advertised server is
 * still live. Callers use it to carry the generation forward when a stale entry
 * is taken over. Returns `undefined` when the file is missing or unreadable.
 */
export const readServerEntry = (): Promise<ServerEntry | undefined> =>
  runtime.runPromise(readEntryEffect());

const writeEffect = (
  entry: ServerEntry,
): Effect.Effect<void, ServerDiscoveryError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = serverDiscoveryPath();
    const temporary = temporaryPath(path);
    const text = yield* encodeEntry(entry).pipe(
      Effect.mapError((cause) => entryError("encode", cause)),
    );
    yield* Effect.gen(function* () {
      yield* fs
        .makeDirectory(dirname(path), { recursive: true, mode: 0o700 })
        .pipe(Effect.mapError((cause) => ioError("create", path, cause)));
      yield* fs
        .writeFileString(temporary, `${text}\n`, { mode: 0o600 })
        .pipe(Effect.mapError((cause) => ioError("write", path, cause)));
      yield* fs
        .rename(temporary, path)
        .pipe(Effect.mapError((cause) => ioError("replace", path, cause)));
    }).pipe(Effect.ensuring(fs.remove(temporary).pipe(Effect.ignore)));
  });

/**
 * Write the discovery entry atomically: a temp file is renamed into place, so
 * a reader never observes a partial file. A second write replaces the first.
 *
 * The entry carries the bearer `token`, so the file is created owner-only
 * (`0o600`, preserved by the rename) and the containing `kiln` directory is
 * created `0o700`, keeping the credential off a shared host.
 */
export const writeServerDiscovery = (entry: ServerEntry): Promise<void> =>
  runtime.runPromise(writeEffect(entry));

/** Remove the discovery file, so clients read no server. */
export const clearServerDiscovery = (): Promise<void> =>
  runtime.runPromise(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      yield* fs.remove(serverDiscoveryPath()).pipe(Effect.ignore);
    }),
  );
