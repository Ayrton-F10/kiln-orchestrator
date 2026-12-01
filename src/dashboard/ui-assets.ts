import { FileSystem } from "@effect/platform";
import { Effect } from "effect";
import type { ServerResponse } from "node:http";
import { extname, join, resolve, sep } from "node:path";
import { json } from "./http.js";

const CONTENT_TYPES: Record<string, string> = {
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".svg": "image/svg+xml",
  ".map": "application/json; charset=utf-8",
};

const hasIndex = (
  fs: FileSystem.FileSystem,
  directory: string,
): Effect.Effect<boolean> =>
  fs
    .exists(join(directory, "index.html"))
    .pipe(Effect.orElseSucceed(() => false));

/**
 * Directory holding the built UI. In the published package `import.meta.dirname`
 * is `dist`, so it is `<dist>/dashboard/ui`. When running from source via tsx it
 * is `<repo>/src/dashboard`, so resolve the built UI at `<repo>/dist/dashboard/ui`
 * before falling back to the Vite source (which cannot be served without a build).
 */
export const uiDirectory = (): Effect.Effect<
  string,
  never,
  FileSystem.FileSystem
> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = import.meta.dirname;
    const built = join(directory, "dashboard", "ui");
    if (yield* hasIndex(fs, built)) {
      return built;
    }
    const builtFromSource = join(
      directory,
      "..",
      "..",
      "dist",
      "dashboard",
      "ui",
    );
    if (yield* hasIndex(fs, builtFromSource)) {
      return builtFromSource;
    }
    return join(directory, "ui");
  });

export const readUi = (): Effect.Effect<string, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* uiDirectory();
    return yield* fs.readFileString(join(directory, "index.html"));
  }).pipe(Effect.orDie);

/** Serve the hashed assets emitted by Vite from the UI directory. */
export const serveAsset = (
  url: URL,
  response: ServerResponse,
): Effect.Effect<void, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const base = yield* uiDirectory();
    const relative = decodeURIComponent(url.pathname).slice(1);
    const file = resolve(base, relative);
    if (!file.startsWith(`${base}${sep}`)) {
      json(response, 403, { error: "Forbidden" });
      return;
    }
    const contents = yield* fs
      .readFile(file)
      .pipe(Effect.orElseSucceed(() => undefined));
    if (contents === undefined) {
      json(response, 404, { error: "Not found" });
      return;
    }
    response.writeHead(200, {
      "content-type":
        CONTENT_TYPES[extname(file)] ?? "application/octet-stream",
      "cache-control": "public, max-age=31536000, immutable",
    });
    response.end(contents);
  });
