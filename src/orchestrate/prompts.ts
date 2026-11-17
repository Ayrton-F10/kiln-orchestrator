import { FileSystem } from "@effect/platform";
import { Effect } from "effect";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { describeError, OrchestrateError } from "./config.js";

export type PromptName = "plan" | "implement" | "review" | "merge";

const reviewSchema = z.object({
  approved: z.boolean(),
  comments: z.string(),
});

/** The reviewer's verdict, parsed from the `<review>` tag in its output. */
export const parseReview = (
  stdout: string,
): { readonly approved: boolean; readonly comments: string } => {
  const match = /<review>([\s\S]*?)<\/review>/u.exec(stdout);
  if (match?.[1] === undefined) {
    return {
      approved: false,
      comments: "The reviewer did not emit a <review> result.",
    };
  }
  try {
    const result = reviewSchema.safeParse(JSON.parse(match[1]));
    return result.success
      ? result.data
      : {
          approved: false,
          comments: "The reviewer emitted an invalid <review> result.",
        };
  } catch {
    return {
      approved: false,
      comments: "The reviewer emitted an unreadable <review> result.",
    };
  }
};

/**
 * Built-in prompts ship as markdown beside the source and are copied next to
 * the bundled CLI, so both `tsx src/main.ts` and `dist/main.js` find them.
 */
const promptCandidates = (name: PromptName): readonly string[] => {
  const here = dirname(fileURLToPath(import.meta.url));
  return [
    join(here, "prompts", `${name}.md`),
    join(here, "orchestrate", "prompts", `${name}.md`),
    join(process.cwd(), "src", "orchestrate", "prompts", `${name}.md`),
  ];
};

export const loadPrompt = (
  name: PromptName,
): Effect.Effect<string, OrchestrateError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    for (const candidate of promptCandidates(name)) {
      const exists = yield* fs
        .exists(candidate)
        .pipe(Effect.orElseSucceed(() => false));
      if (exists) {
        return yield* fs.readFileString(candidate).pipe(
          Effect.mapError(
            (error) =>
              new OrchestrateError({
                message: `Could not read built-in prompt ${candidate}: ${describeError(error)}`,
              }),
          ),
        );
      }
    }
    return yield* new OrchestrateError({
      message: `Built-in prompt "${name}.md" was not found next to the CLI.`,
    });
  });

/** Fill a built-in prompt's `{{KEY}}` placeholders with inline values. */
export const renderPrompt = (
  template: string,
  args: Readonly<Record<string, string>>,
): string => {
  let result = template;
  for (const [key, value] of Object.entries(args)) {
    result = result.replaceAll(`{{${key}}}`, value);
  }
  return result;
};

/** Load and render a built-in prompt as an inline prompt for an agent. */
export const loadAndRenderPrompt = (
  name: PromptName,
  args: Readonly<Record<string, string>>,
): Effect.Effect<string, OrchestrateError, FileSystem.FileSystem> =>
  Effect.map(loadPrompt(name), (template) => renderPrompt(template, args));
