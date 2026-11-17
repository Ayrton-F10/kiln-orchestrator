import { randomBytes } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { Effect, Schema } from "effect";
import { JjError } from "./jjWorkspaceTypes.js";
import type {
  JjChangeInfo,
  JjCommandRunnerService,
  JjWorkspace,
} from "./jjWorkspaceTypes.js";

export type RunJjCommand = JjCommandRunnerService["run"];
const workspaceCreationSemaphore = Effect.unsafeMakeSemaphore(1);
const CHANGE_TEMPLATE = String.raw`json(change_id) ++ "\t" ++ json(commit_id) ++ "\t" ++ json(description.first_line()) ++ "\t" ++ json(empty) ++ "\t" ++ json(conflict) ++ "\t" ++ json(bookmarks) ++ "\t" ++ json(working_copies) ++ "\n"`;
const RowSchema = Schema.parseJson(
  Schema.Tuple(
    Schema.String,
    Schema.String,
    Schema.String,
    Schema.Boolean,
    Schema.Boolean,
    Schema.Array(Schema.Struct({ name: Schema.String })),
    Schema.Array(Schema.Struct({ name: Schema.String })),
  ),
);

const decodeRow = (
  row: string,
  workspaceName?: string,
): Effect.Effect<JjChangeInfo, JjError> =>
  Schema.decodeUnknown(RowSchema)(`[${row.replaceAll("\t", ",")}]`).pipe(
    Effect.map(
      ([
        changeId,
        commitId,
        description,
        empty,
        conflict,
        bookmarks,
        workspaces,
      ]) => ({
        changeId,
        commitId,
        description,
        empty,
        conflict,
        diffStat: "",
        workspaceName:
          workspaceName ??
          (workspaces.map((item) => item.name).join(", ") || undefined),
        bookmark:
          bookmarks
            .map((item) => item.name)
            .filter((name) => name.length > 0)
            .join(", ") || undefined,
      }),
    ),
    Effect.mapError(
      (error) =>
        new JjError({
          message: `Invalid jj log row: ${String(error)}`,
          args: ["log"],
        }),
    ),
  );

export const snapshotWorkspace = (
  run: RunJjCommand,
  path: string,
): Effect.Effect<void, JjError> =>
  run(["-R", path, "status"], path).pipe(
    Effect.catchAll((error) =>
      /stale.*working copy|working copy.*stale/u.test(
        error.message.toLowerCase(),
      )
        ? run(["-R", path, "workspace", "update-stale"], path).pipe(
            Effect.andThen(run(["-R", path, "status"], path)),
          )
        : Effect.fail(error),
    ),
    Effect.asVoid,
  );

export const getChanges = (
  run: RunJjCommand,
  query: {
    revset: string;
    cwd: string;
    workspaceName?: string;
    includeDiffStat?: boolean;
  },
): Effect.Effect<JjChangeInfo[], JjError> =>
  Effect.gen(function* () {
    const output = yield* run(
      ["log", "-r", query.revset, "--no-graph", "-T", CHANGE_TEMPLATE],
      query.cwd,
    );
    const rows = output.trimEnd().split("\n").filter(Boolean);
    return yield* Effect.all(
      rows.map((row) =>
        Effect.gen(function* () {
          const change = yield* decodeRow(row, query.workspaceName);
          const diffStat =
            query.includeDiffStat === false
              ? ""
              : yield* run(
                  ["diff", "-r", change.commitId, "--stat"],
                  query.cwd,
                );
          return { ...change, diffStat };
        }),
      ),
    );
  });

export const validateRepo = (
  run: RunJjCommand,
  cwd: string,
): Effect.Effect<
  { root: string; changeId: string; commitId: string },
  JjError
> =>
  Effect.gen(function* () {
    const root = (yield* run(["root"], cwd)).trim();
    const [changeId = "", commitId = ""] = (yield* run(
      [
        "log",
        "-r",
        "@",
        "--no-graph",
        "-T",
        String.raw`change_id ++ "\n" ++ commit_id`,
      ],
      cwd,
    ))
      .trim()
      .split("\n");
    return { root, changeId, commitId };
  });

const freezeCurrentRevision = (
  run: RunJjCommand,
  cwd: string,
): Effect.Effect<string, JjError> =>
  Effect.gen(function* () {
    yield* run(["status"], cwd);
    yield* run(["new", "@"], cwd);
    return (yield* run(
      ["log", "-r", "@-", "--no-graph", "-T", "commit_id"],
      cwd,
    )).trim();
  });

const createWorkspaceUnlocked = (
  run: RunJjCommand,
  cwd: string,
  options?: { name?: string; baseRev?: string },
): Effect.Effect<JjWorkspace, JjError> =>
  Effect.gen(function* () {
    const name = `${options?.name?.toLowerCase().replaceAll(/[^a-z0-9-]/gu, "-") ?? "run"}-${randomBytes(6).toString("hex")}`;
    const directory = join(cwd, ".sandcastle", "workspaces");
    const path = join(directory, name);
    const baseRev =
      options?.baseRev ?? (yield* freezeCurrentRevision(run, cwd));
    yield* Effect.tryPromise({
      try: () => mkdir(directory, { recursive: true }),
      catch: (error) =>
        new JjError({ message: String(error), args: ["workspace", "add"] }),
    });
    yield* run(
      [
        "workspace",
        "add",
        path,
        "--no-colocate",
        "--name",
        name,
        "-r",
        baseRev,
      ],
      cwd,
    );
    return { path, name, baseRev };
  });

export const createWorkspace = (
  run: RunJjCommand,
  cwd: string,
  options?: { name?: string; baseRev?: string },
): Effect.Effect<JjWorkspace, JjError> =>
  workspaceCreationSemaphore.withPermits(1)(
    createWorkspaceUnlocked(run, cwd, options),
  );

export const forgetWorkspace = (
  run: RunJjCommand,
  cwd: string,
  workspace: JjWorkspace,
): Effect.Effect<void, JjError> =>
  run(["workspace", "forget", workspace.name], cwd).pipe(
    Effect.andThen(
      Effect.tryPromise({
        try: () => rm(workspace.path, { recursive: true, force: true }),
        catch: (error) =>
          new JjError({
            message: String(error),
            args: ["workspace", "forget", workspace.name],
          }),
      }),
    ),
    Effect.asVoid,
  );
