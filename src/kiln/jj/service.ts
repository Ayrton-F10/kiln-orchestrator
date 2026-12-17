import { Effect } from "effect";
import { errorMessage } from "../errorMessage.js";
import { createJjWorkspaceApi } from "./api.js";
import { JjError } from "./jjWorkspaceTypes.js";
import type { JjCommandRunnerOption } from "./JjWorkspaceManager.js";

export { JjError } from "./jjWorkspaceTypes.js";
export type {
  JjChangeInfo,
  JjCommandRunnerOption,
  JjWorkspace,
} from "./JjWorkspaceManager.js";

const jjEffect = <A>(
  call: () => Promise<A>,
  args: readonly string[] = [],
): Effect.Effect<A, JjError> =>
  Effect.tryPromise({
    try: call,
    catch: (cause) => new JjError({ message: errorMessage(cause), args }),
  });

/** Effect-facing Jujutsu command runner backed by the public jj API. */
export const jjCommandRunnerService = (runner?: JjCommandRunnerOption) => {
  const api = createJjWorkspaceApi(runner);
  return {
    run: (
      args: readonly string[],
      cwd: string,
    ): Effect.Effect<string, JjError> =>
      jjEffect(() => api.run(args, cwd), args),
  };
};

/** Effect-facing Jujutsu workspace operations backed by the public API. */
export const jjWorkspaceManagerService = (runner?: JjCommandRunnerOption) => {
  const api = createJjWorkspaceApi(runner);
  return {
    validate: (cwd: string) => jjEffect(() => api.validate(cwd), ["validate"]),
    createWorkspace: (
      cwd: string,
      options?: { readonly name?: string; readonly baseRev?: string },
    ) =>
      jjEffect(() => api.createWorkspace(cwd, options), ["workspace", "add"]),
    snapshotWorkspace: (path: string) =>
      jjEffect(
        () => api.snapshotWorkspace(path),
        ["workspace", "update-stale"],
      ),
    getChanges: (
      revset: string,
      cwd: string,
      options?: {
        readonly workspaceName?: string;
        readonly includeDiffStat?: boolean;
      },
    ) => jjEffect(() => api.getChanges(revset, cwd, options), ["log"]),
    getDiff: (rev: string, cwd: string, stat?: boolean) =>
      jjEffect(() => api.getDiff(rev, cwd, stat), ["diff"]),
  };
};
