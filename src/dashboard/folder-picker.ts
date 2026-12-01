import { execFile } from "node:child_process";
import type { ServerResponse } from "node:http";
import { Effect } from "effect";
import { json } from "./http.js";

const pickFolder = (): Effect.Effect<{ readonly stdout: string }, Error> =>
  Effect.async((resume) => {
    execFile(
      "zenity",
      ["--file-selection", "--directory", "--title=Select a workspace folder"],
      { encoding: "utf8" },
      (error, stdout) => {
        resume(
          error === null ? Effect.succeed({ stdout }) : Effect.fail(error),
        );
      },
    );
  });

export const servePickFolder = (
  response: ServerResponse,
): Effect.Effect<void> =>
  pickFolder().pipe(
    Effect.map(({ stdout }) => {
      const path = stdout.trim();
      json(response, 200, { path: path === "" ? null : path });
      return undefined;
    }),
    Effect.catchAll(() =>
      Effect.sync(() => {
        json(response, 200, { path: null });
      }),
    ),
  );
