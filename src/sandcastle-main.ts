#!/usr/bin/env node
import { NodeContext, NodeRuntime } from "@effect/platform-node";
import { FetchHttpClient } from "@effect/platform";
import { Effect, Layer } from "effect";
import { ClackDisplay } from "./Display.js";
import { withFriendlyErrors } from "./ErrorHandler.js";
import { setupTerminalCleanup } from "./terminalCleanup.js";
import { sandcastleCli } from "./sandcastle/cli.js";

setupTerminalCleanup();

const mainLayer = Layer.mergeAll(
  NodeContext.layer,
  FetchHttpClient.layer,
  ClackDisplay.layer,
);

NodeRuntime.runMain(
  sandcastleCli(process.argv).pipe(
    withFriendlyErrors,
    Effect.provide(mainLayer),
  ),
);
