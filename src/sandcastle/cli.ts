import { Command } from "@effect/cli";
import { Effect } from "effect";
import { Display } from "../Display.js";
import { VERSION } from "../version.js";
import { initCommand } from "./cliInit.js";
import { dockerCommand, podmanCommand } from "./cliImages.js";

const rootCommand = Command.make("sandcastle", {}, () =>
  Effect.gen(function* () {
    const d = yield* Display;
    yield* d.status(`Sandcastle v${VERSION}`, "info");
    yield* d.status("Use --help to see available commands.", "info");
  }),
);

export const sandcastleCli = Command.run(
  rootCommand.pipe(
    Command.withSubcommands([initCommand, dockerCommand, podmanCommand]),
  ),
  { name: "sandcastle", version: VERSION },
);
