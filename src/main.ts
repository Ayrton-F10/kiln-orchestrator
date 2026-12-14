#!/usr/bin/env node
import { NodeContext, NodeRuntime } from "@effect/platform-node";
import { FetchHttpClient } from "@effect/platform";
import { Effect, Layer } from "effect";
import { cli } from "./cli.js";
import { ClackDisplay } from "./kiln/display/Display.js";
import { withFriendlyErrors } from "./kiln/errorHandler.js";
import { setupTerminalCleanup } from "./kiln/terminalCleanup.js";

// Restore terminal state on any exit.
// @clack/prompts' spinner/taskLog set stdin to raw mode and hide the cursor.
// If the process exits via a signal handler that calls process.exit() directly
// (e.g. the Ctrl-C handler in SandboxFactory), clack's own cleanup is
// bypassed, leaving the terminal broken. This exit hook fixes that.
setupTerminalCleanup();

const mainLayer = Layer.mergeAll(
  NodeContext.layer,
  FetchHttpClient.layer,
  ClackDisplay.layer,
);

NodeRuntime.runMain(
  cli(process.argv).pipe(withFriendlyErrors, Effect.provide(mainLayer)),
);
