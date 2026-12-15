import { execFile } from "node:child_process";
import { Context, Effect, Layer } from "effect";
import { makeJjWorkspaceManager } from "./jjWorkspaceOperations.js";
import { JjError } from "./jjWorkspaceTypes.js";
import type {
  JjCommandRunnerService,
  JjWorkspaceManagerService,
} from "./jjWorkspaceTypes.js";

export { JjError } from "./jjWorkspaceTypes.js";
export type {
  JjChangeInfo,
  JjWorkspace,
  JjCommandRunnerService,
  JjWorkspaceManagerService,
} from "./jjWorkspaceTypes.js";

/** Public, Effect-free command seam for embedding or testing jj runs. */
export interface JjCommandRunnerOption {
  /** Run a host jj command in the given working directory and return stdout. */
  readonly run: (args: readonly string[], cwd: string) => Promise<string>;
}

/** The host owns every jj operation; agents never need repository metadata. */
export class JjCommandRunner extends Context.Tag(
  "@f10-io/kiln-orchestrator/kiln/jj/JjWorkspaceManager/JjCommandRunner",
)<JjCommandRunner, JjCommandRunnerService>() {}

const nodeJjCommandRunnerService: JjCommandRunnerService = {
  run: (args, cwd) =>
    Effect.async<string, JjError>((resume) => {
      const child = execFile(
        "jj",
        [...args],
        {
          cwd,
          encoding: "utf8",
          maxBuffer: 16 * 1024 * 1024,
          env: { ...process.env, JJ_COLOR: "never", NO_COLOR: "1" },
        },
        (error, stdout, stderr) => {
          resume(
            error
              ? Effect.fail(
                  new JjError({
                    message: stderr.trim() || error.message,
                    args,
                  }),
                )
              : Effect.succeed(stdout),
          );
        },
      );
      return Effect.sync(() => child.kill());
    }),
};

export const NodeJjCommandRunner = Layer.succeed(
  JjCommandRunner,
  nodeJjCommandRunnerService,
);

export const jjCommandRunnerService = (
  runner?: JjCommandRunnerOption,
): JjCommandRunnerService =>
  runner === undefined
    ? nodeJjCommandRunnerService
    : {
        run: (args, cwd) =>
          Effect.tryPromise({
            try: () => runner.run(args, cwd),
            catch: (error) => new JjError({ message: String(error), args }),
          }),
      };

export const jjWorkspaceManagerService = (
  runner?: JjCommandRunnerOption,
): JjWorkspaceManagerService =>
  makeJjWorkspaceManager(jjCommandRunnerService(runner).run);

export const jjCommandRunnerLayer = (
  runner?: JjCommandRunnerOption,
): Layer.Layer<JjCommandRunner> =>
  Layer.succeed(JjCommandRunner, jjCommandRunnerService(runner));

export const jjWorkspaceManagerLayer = (runner?: JjCommandRunnerOption) =>
  Layer.provide(JjWorkspaceManagerLive, jjCommandRunnerLayer(runner));

export class JjWorkspaceManager extends Context.Tag(
  "@f10-io/kiln-orchestrator/kiln/jj/JjWorkspaceManager",
)<JjWorkspaceManager, JjWorkspaceManagerService>() {}

export const JjWorkspaceManagerLive = Layer.effect(
  JjWorkspaceManager,
  JjCommandRunner.pipe(Effect.map(({ run }) => makeJjWorkspaceManager(run))),
);
