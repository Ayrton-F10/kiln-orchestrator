import { Data, Effect } from "effect";
import type { Server } from "node:http";

/** A failure while starting or stopping the dashboard HTTP server. */
export class DashboardServerError extends Data.TaggedError(
  "DashboardServerError",
)<{
  readonly message: string;
}> {}

export const asServerError = (error: unknown): DashboardServerError =>
  new DashboardServerError({
    message: error instanceof Error ? error.message : String(error),
  });

export const listen = (
  server: Server,
  port: number,
): Effect.Effect<Server, DashboardServerError> =>
  Effect.async((resume) => {
    const onError = (error: Error): void => {
      resume(Effect.fail(new DashboardServerError({ message: error.message })));
    };
    server.once("error", onError);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", onError);
      resume(Effect.succeed(server));
    });
  });

export const closeServer = (
  server: Server,
): Effect.Effect<void, DashboardServerError> =>
  Effect.async((resume) => {
    server.close((error) => {
      resume(
        error === undefined
          ? Effect.void
          : Effect.fail(new DashboardServerError({ message: error.message })),
      );
    });
    // Clients can be holding SSE streams open through dsh when Kiln stops.
    server.closeAllConnections();
  });

export const boundPort = (server: Server, fallback: number): number => {
  const address = server.address();
  return typeof address === "object" && address !== null
    ? address.port
    : fallback;
};
