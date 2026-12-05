/**
 * `tsx scripts/supervise.ts` — supervise one failed run, offline.
 *
 * The orchestration runs the same core automatically while the task's sandbox
 * is open. This CLI is for a case that outlived the run: a wedged process, a
 * cleared dashboard, or a case worth re-reading. It reads the persisted state
 * and talks to the model on the host, in an empty directory.
 */

import { resolve } from "node:path";
import { NodeFileSystem, NodeRuntime } from "@effect/platform-node";
import { Effect } from "effect";
import { SupervisionError } from "../src/kiln/supervision/errors.js";
import type { SupervisorModel } from "../src/kiln/supervision/model.js";
import {
  preparePrompt,
  superviseFailure,
} from "../src/kiln/supervision/supervise.js";
import type {
  SupervisionInput,
  SupervisionOutcome,
} from "../src/kiln/supervision/types.js";
import {
  cannedModel,
  hostModel,
  resolveSupervisorModel,
} from "./supervise/hostModel.js";
import {
  latestFailedSubject,
  loadState,
  subjectForRun,
  toSupervisionInput,
} from "./supervise/input.js";

interface Args {
  root: string;
  runId: string | undefined;
  latestFailed: boolean;
  modelSpec: string | undefined;
  verdictFile: string | undefined;
  promptOnly: boolean;
  json: boolean;
  help: boolean;
}

const HELP = `Usage: tsx scripts/supervise.ts (--run <id> | --latest-failed) [options]

Reads the failed deliverable's task, state and log, asks a higher-order model
what happened, and writes a case under .sandcastle/incidents/.

Options:
  --root <dir>        Repository root (default: the current directory)
  --run <id>          Supervise this dashboard run
  --latest-failed     Supervise the newest deliverable that did not complete
  --model <id>        Model, optionally provider/model#variant
  --verdict <file>    Use a canned verdict instead of calling the model
  --prompt            Print the evidence prompt and exit; no model call
  --json              Print the whole result as JSON
  -h, --help          Show this help`;

const takeValue = (
  argv: readonly string[],
  index: number,
  flag: string,
): string => {
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("--")) {
    throw new Error(`${flag} needs a value.`);
  }
  return value;
};

const defaults = (): Args => ({
  root: process.cwd(),
  runId: undefined,
  latestFailed: false,
  modelSpec: undefined,
  verdictFile: undefined,
  promptOnly: false,
  json: false,
  help: false,
});

const VALUE_FLAGS = new Set(["--root", "--run", "--model", "--verdict"]);

const applyValue = (parsed: Args, flag: string, value: string): void => {
  switch (flag) {
    case "--root": {
      parsed.root = resolve(value);
      break;
    }
    case "--run": {
      parsed.runId = value;
      break;
    }
    case "--model": {
      parsed.modelSpec = value;
      break;
    }
    case "--verdict": {
      parsed.verdictFile = value;
      break;
    }
    default: {
      break;
    }
  }
};

const applyBoolean = (parsed: Args, flag: string): void => {
  switch (flag) {
    case "--latest-failed": {
      parsed.latestFailed = true;
      break;
    }
    case "--prompt": {
      parsed.promptOnly = true;
      break;
    }
    case "--json": {
      parsed.json = true;
      break;
    }
    case "-h":
    case "--help": {
      parsed.help = true;
      break;
    }
    default: {
      throw new Error(`Unknown option "${flag}".`);
    }
  }
};

const parseArgs = (argv: readonly string[]): Args => {
  const parsed = defaults();
  let index = 0;
  while (index < argv.length) {
    const flag = argv[index] ?? "";
    if (VALUE_FLAGS.has(flag)) {
      applyValue(parsed, flag, takeValue(argv, index, flag));
      index += 2;
      continue;
    }
    applyBoolean(parsed, flag);
    index += 1;
  }
  return parsed;
};

const fail = (message: string): SupervisionError =>
  new SupervisionError({ message });

const messageOf = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

const indent = (text: string, prefix = "  "): string =>
  text
    .split("\n")
    .map((line) => `${prefix}${line}`)
    .join("\n");

const printCase = (
  outcome: SupervisionOutcome,
  model: SupervisorModel,
): void => {
  const { verdict } = outcome;
  process.stdout.write(
    `\n● Case ${outcome.fingerprint} — ${verdict.class} · ${verdict.confidence} confidence\n\n`,
  );
  process.stdout.write(`${indent(verdict.diagnosis)}\n\n`);
  if (verdict.evidence.length > 0) {
    process.stdout.write("  Evidence\n");
    for (const line of verdict.evidence) {
      process.stdout.write(`    - ${line}\n`);
    }
    process.stdout.write("\n");
  }
  process.stdout.write(`  Recommend  ${verdict.recommendation}\n`);
  process.stdout.write(
    `  Model      ${model.model}${model.variant === undefined ? "" : `#${model.variant}`}\n`,
  );
  process.stdout.write(`  Case       ${outcome.incidentPath}\n`);
  if (outcome.resumePath !== undefined) {
    process.stdout.write(`  Resume     ${outcome.resumePath}\n`);
  }
  process.stdout.write("\n");
};

const setup = (
  args: Args,
): Effect.Effect<
  {
    readonly input: SupervisionInput;
    readonly model: SupervisorModel;
  },
  SupervisionError
> =>
  Effect.gen(function* () {
    const state = yield* Effect.tryPromise({
      try: async () => loadState(args.root),
      catch: (cause) => fail(messageOf(cause)),
    });
    const subject =
      args.runId === undefined
        ? latestFailedSubject(state)
        : subjectForRun(state, args.runId);
    if (subject === undefined) {
      return yield* Effect.fail(
        fail(`No failed deliverable in ${args.root}. Pass --run <runId>.`),
      );
    }
    const model = yield* Effect.try({
      try: () => resolveSupervisorModel(args.modelSpec),
      catch: (cause) => fail(messageOf(cause)),
    });
    const runModel =
      args.verdictFile === undefined
        ? hostModel(model)
        : cannedModel(args.verdictFile);
    return {
      model,
      input: toSupervisionInput({
        root: args.root,
        state,
        subject,
        now: new Date(),
        runModel,
      }),
    };
  });

const program = Effect.gen(function* () {
  const args = yield* Effect.try({
    try: () => parseArgs(process.argv.slice(2)),
    catch: (cause) => fail(messageOf(cause)),
  });
  if (args.help) {
    yield* Effect.sync(() => {
      process.stdout.write(`${HELP}\n`);
    });
    return;
  }
  const { input, model } = yield* setup(args);
  if (args.promptOnly) {
    const prepared = yield* preparePrompt(input);
    yield* Effect.sync(() => {
      process.stdout.write(`${prepared.prompt}\n`);
    });
    return;
  }
  const outcome = yield* superviseFailure(input);
  yield* Effect.sync(() => {
    if (args.json) {
      process.stdout.write(
        `${JSON.stringify({ ...outcome, model }, null, 2)}\n`,
      );
    } else {
      printCase(outcome, model);
    }
  });
}).pipe(
  Effect.provide(NodeFileSystem.layer),
  Effect.catchAll((error) =>
    Effect.sync(() => {
      process.stderr.write(`supervise: ${error.message}\n`);
      process.exitCode = 1;
    }),
  ),
);

NodeRuntime.runMain(program);
