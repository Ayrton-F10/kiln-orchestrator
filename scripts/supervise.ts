/**
 * `tsx src/kiln/supervision/cli.ts` — supervise one failed run.
 *
 * A thin shell over {@link supervise}: parse the few flags, print the case,
 * and set an exit code. The interesting logic lives in the modules beside it,
 * so the orchestration can call the same path in-process later.
 */

import { resolve } from "node:path";
import { defaultSupervisorModel, parseModel } from "./supervise/model.js";
import { collectEvidence, supervise } from "./supervise/supervise.js";

interface Args {
  root: string;
  runId: string | undefined;
  latestFailed: boolean;
  modelSpec: string | undefined;
  verdictFile: string | undefined;
  write: boolean;
  promptOnly: boolean;
  json: boolean;
  includePrompt: boolean;
  help: boolean;
}

const HELP = `Usage: tsx src/kiln/supervision/cli.ts (--run <id> | --latest-failed) [options]

Reads the failed deliverable's task, state and log, asks a higher-order model
what happened, and writes a case under .sandcastle/incidents/.

Options:
  --root <dir>        Repository root (default: the current directory)
  --run <id>          Supervise this dashboard run
  --latest-failed     Supervise the newest deliverable that did not complete
  --model <id>        Model, optionally provider/model#variant
                      (default: $KILN_SUPERVISOR_MODEL)
  --verdict <file>    Use a canned verdict instead of calling the model
  --prompt            Print the evidence prompt and exit; no model call
  --no-write          Do not write the incident
  --include-prompt    Include the prompt in the JSON output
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
  write: true,
  promptOnly: false,
  json: false,
  includePrompt: false,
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
    case "--no-write": {
      parsed.write = false;
      break;
    }
    case "--prompt": {
      parsed.promptOnly = true;
      break;
    }
    case "--include-prompt": {
      parsed.includePrompt = true;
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

const indent = (text: string, prefix = "  "): string =>
  text
    .split("\n")
    .map((line) => `${prefix}${line}`)
    .join("\n");

const printCase = (result: Awaited<ReturnType<typeof supervise>>): void => {
  const { verdict } = result;
  process.stdout.write(
    `\n● Case ${result.fingerprint} — ${verdict.class} · ${verdict.confidence} confidence\n\n`,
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
    `  Model      ${result.model.model}${result.model.variant === undefined ? "" : `#${result.model.variant}`}\n`,
  );
  if (result.incidentPath !== undefined) {
    process.stdout.write(`  Case       ${result.incidentPath}\n`);
  }
  if (result.resumePath !== undefined) {
    process.stdout.write(`  Resume     ${result.resumePath}\n`);
  }
  if (result.incidentPath === undefined) {
    process.stdout.write("  (--no-write: no case written)\n");
  }
  process.stdout.write("\n");
};

const main = async (): Promise<number> => {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(`${HELP}\n`);
    return 0;
  }
  const selection = {
    root: args.root,
    ...(args.runId === undefined ? {} : { runId: args.runId }),
    ...(args.latestFailed ? { latestFailed: true } : {}),
  };
  if (args.promptOnly) {
    const { prompt } = await collectEvidence(selection);
    process.stdout.write(`${prompt}\n`);
    return 0;
  }
  const model =
    args.modelSpec === undefined
      ? defaultSupervisorModel()
      : parseModel(args.modelSpec);
  const result = await supervise({
    ...selection,
    model,
    ...(args.verdictFile === undefined
      ? {}
      : { verdictFile: args.verdictFile }),
    write: args.write,
    includePrompt: args.includePrompt,
  });
  if (args.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    printCase(result);
  }
  return 0;
};

try {
  process.exitCode = await main();
} catch (error: unknown) {
  process.stderr.write(
    `supervise: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
}
