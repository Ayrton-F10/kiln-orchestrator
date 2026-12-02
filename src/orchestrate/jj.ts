import { Effect } from "effect";
import { jjCommandRunnerService } from "../JjWorkspaceManager.js";
import {
  assertCleanWorkingTree,
  isKilnOutputPath,
  OrchestrateError,
} from "./config.js";

const runJj = (cwd: string, args: readonly string[]) =>
  jjCommandRunnerService()
    .run(args, cwd)
    .pipe(
      Effect.mapError(
        (error) => new OrchestrateError({ message: error.message }),
      ),
      Effect.map((output) => output.trim()),
    );

export const readJjRevision = (cwd: string, revision = "@") =>
  runJj(cwd, ["log", "--no-graph", "-r", revision, "-T", "commit_id"]);

const changesBetween = (cwd: string, from: string, to: string) =>
  runJj(cwd, ["diff", "--name-only", "--from", from, "--to", to]).pipe(
    Effect.map((output) =>
      output
        .split("\n")
        .filter((path) => path !== "" && !isKilnOutputPath(path))
        .join("\n"),
    ),
  );

/** Apply the reviewed tree directly when it was built on the current tree. */
export const integrateReviewedJjTask = (options: {
  readonly cwd: string;
  readonly revision: string;
  readonly bookmark?: string;
}) =>
  Effect.gen(function* () {
    const { cwd, revision, bookmark } = options;
    yield* assertCleanWorkingTree(cwd, "jj");
    const existing =
      bookmark === undefined
        ? ""
        : yield* readJjRevision(cwd, `bookmarks("${bookmark}")`);
    if (existing !== "" && existing !== revision) {
      return yield* new OrchestrateError({
        message: `Bookmark ${bookmark} already points to another revision.`,
      });
    }
    // A previous attempt may already have applied the reviewed tree.
    if ((yield* changesBetween(cwd, revision, "@")) !== "") {
      if ((yield* changesBetween(cwd, `${revision}-`, "@")) !== "") {
        return false;
      }
      yield* runJj(cwd, ["new", revision]);
    }
    if ((yield* changesBetween(cwd, revision, "@")) !== "") {
      return yield* new OrchestrateError({
        message:
          "The integrated Jujutsu tree differs from the reviewed change.",
      });
    }
    if (bookmark !== undefined && existing === "") {
      yield* runJj(cwd, [
        "bookmark",
        "create",
        "--revision",
        revision,
        "--",
        bookmark,
      ]);
    }
    return true;
  });
