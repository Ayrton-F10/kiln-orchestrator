import { Effect } from "effect";
import { JjError } from "./jjWorkspaceTypes.js";
import type { JjChangeInfo, JjWorkspace } from "./jjWorkspaceTypes.js";
import { getChanges, snapshotWorkspace } from "./jjWorkspaceCore.js";
import type { RunJjCommand } from "./jjWorkspaceCore.js";

export interface IntegrationOptions {
  readonly mode?: "rebase" | "squash" | "merge";
  readonly target?: string;
}

/** A global permit covers only host integration on the shared target. */
const integrationSemaphore = Effect.unsafeMakeSemaphore(1);

const requireChange = (
  run: RunJjCommand,
  request: { rev: string; cwd: string; workspaceName: string },
): Effect.Effect<JjChangeInfo, JjError> =>
  getChanges(run, {
    revset: request.rev,
    cwd: request.cwd,
    workspaceName: request.workspaceName,
  }).pipe(
    Effect.flatMap(([change]) =>
      change === undefined
        ? Effect.fail(
            new JjError({
              message: `Change ${request.rev} was not found`,
              args: ["log", "-r", request.rev],
            }),
          )
        : Effect.succeed(change),
    ),
  );

const applyIntegration = (
  run: RunJjCommand,
  request: {
    source: string;
    target: string;
    cwd: string;
    workspaceName: string;
    description: string;
    mode: "rebase" | "squash" | "merge";
  },
): Effect.Effect<void, JjError> => {
  const { source, target, cwd, mode, description, workspaceName } = request;
  if (mode === "merge") {
    return run(["new", target, source], cwd).pipe(Effect.asVoid);
  }
  if (mode === "squash") {
    return run(
      [
        "squash",
        "--from",
        source,
        "--into",
        target,
        "-m",
        description || `Sandcastle ${workspaceName}`,
      ],
      cwd,
    ).pipe(Effect.asVoid);
  }
  return run(["rebase", "-s", source, "-d", target], cwd).pipe(Effect.asVoid);
};

const preserveConflict = (
  run: RunJjCommand,
  request: {
    cwd: string;
    workspaceName: string;
    source: string;
    resultRev: string;
    sourceChange: JjChangeInfo;
    change: JjChangeInfo;
  },
): Effect.Effect<boolean, JjError> => {
  const { cwd, workspaceName, source, resultRev, sourceChange, change } =
    request;
  const hasConflicts = change.conflict || sourceChange.conflict;
  return hasConflicts
    ? run(
        [
          "bookmark",
          "set",
          `sandcastle/conflict/${workspaceName}`,
          "-r",
          change.conflict ? resultRev : source,
        ],
        cwd,
      ).pipe(Effect.as(hasConflicts))
    : Effect.succeed(false);
};

const prepareIntegration = (
  run: RunJjCommand,
  request: {
    cwd: string;
    workspace: JjWorkspace;
    options?: IntegrationOptions;
  },
): Effect.Effect<
  {
    source: string;
    target: string;
    mode: "rebase" | "squash" | "merge";
    sourceChange: JjChangeInfo;
  },
  JjError
> =>
  Effect.gen(function* () {
    yield* snapshotWorkspace(run, request.cwd);
    yield* snapshotWorkspace(run, request.workspace.path);
    const source = `${request.workspace.name}@`;
    const target = request.options?.target ?? "@";
    const mode = request.options?.mode ?? "rebase";
    const sourceChange = yield* requireChange(run, {
      rev: "@",
      cwd: request.workspace.path,
      workspaceName: request.workspace.name,
    });
    return { source, target, mode, sourceChange };
  });

const integrateChange = (
  run: RunJjCommand,
  request: {
    cwd: string;
    workspaceName: string;
    source: string;
    target: string;
    mode: "rebase" | "squash" | "merge";
    sourceChange: JjChangeInfo;
  },
): Effect.Effect<
  { change: JjChangeInfo; sourceChange?: JjChangeInfo; hasConflicts: boolean },
  JjError
> =>
  Effect.gen(function* () {
    const { cwd, workspaceName, source, target, mode, sourceChange } = request;
    yield* applyIntegration(run, {
      source,
      target,
      cwd,
      workspaceName,
      description: sourceChange.description,
      mode,
    });
    const resultRev = mode === "rebase" ? source : "@";
    const change = yield* requireChange(run, {
      rev: resultRev,
      cwd,
      workspaceName,
    });
    const hasConflicts = yield* preserveConflict(run, {
      cwd,
      workspaceName,
      source,
      resultRev,
      sourceChange,
      change,
    });
    if (mode === "rebase" && !hasConflicts) {
      yield* run(["new", source], cwd);
    }
    return {
      change,
      sourceChange: mode === "merge" ? sourceChange : undefined,
      hasConflicts,
    };
  });

const integrateUnlocked = (
  run: RunJjCommand,
  request: {
    cwd: string;
    workspace: JjWorkspace;
    options?: IntegrationOptions;
  },
): Effect.Effect<
  { change: JjChangeInfo; sourceChange?: JjChangeInfo; hasConflicts: boolean },
  JjError
> =>
  Effect.gen(function* () {
    const { cwd, workspace, options } = request;
    const { source, target, mode, sourceChange } = yield* prepareIntegration(
      run,
      { cwd, workspace, options },
    );
    if (sourceChange.empty) {
      return { change: sourceChange, hasConflicts: false };
    }
    return yield* integrateChange(run, {
      cwd,
      workspaceName: workspace.name,
      source,
      target,
      mode,
      sourceChange,
    });
  });

export const integrate = (
  run: RunJjCommand,
  request: {
    cwd: string;
    workspace: JjWorkspace;
    options?: IntegrationOptions;
  },
): Effect.Effect<
  { change: JjChangeInfo; sourceChange?: JjChangeInfo; hasConflicts: boolean },
  JjError
> =>
  snapshotWorkspace(run, request.workspace.path).pipe(
    Effect.andThen(
      integrationSemaphore.withPermits(1)(integrateUnlocked(run, request)),
    ),
  );
