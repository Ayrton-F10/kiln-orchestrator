/**
 * The `pr-agent doctor` preflight.
 *
 * The preflight is a host-level check with a promise API, so it is the one
 * place that runs its Effect. It never touches a repository config: the
 * doctor runs from a neutral directory.
 */

import { tmpdir } from "node:os";
import { DateTime, Effect, Layer, ManagedRuntime } from "effect";
import { describeError } from "./config.js";
import {
  prAgentBinary,
  prAgentEnv,
  resolvePrAgentEnv,
} from "./pr-agent-env.js";
import { runProcess } from "./pr-agent-process.js";
import { reviewCheckFailure } from "./review-check.js";

/** Result of the cached `pr-agent doctor` preflight. */
export interface PrAgentDoctorResult {
  readonly available: boolean;
  readonly bin: string;
  readonly output: string;
  readonly checkedAt: string;
}

/**
 * `prAgentDoctor` is a promise entry point, so it owns the runtime that runs
 * its Effect. No services are needed: the environment is read as plain values.
 */
const doctorRuntime = ManagedRuntime.make(Layer.empty);

const runDoctor = (
  bin: string,
  cwd: string,
  env: NodeJS.ProcessEnv,
): Effect.Effect<string | undefined> =>
  runProcess({ bin, args: ["doctor"], cwd, env }).pipe(
    Effect.match({
      onFailure: (error) => describeError(error),
      onSuccess: () => undefined,
    }),
  );

const doctorResult = (params: {
  readonly bin: string;
  readonly failure: string | undefined;
  readonly checkedAt: string;
}): PrAgentDoctorResult =>
  params.failure === undefined
    ? {
        available: true,
        bin: params.bin,
        output: "PR-Agent model check passed.",
        checkedAt: params.checkedAt,
      }
    : {
        available: false,
        bin: params.bin,
        output: reviewCheckFailure(params.failure),
        checkedAt: params.checkedAt,
      };

const doctorEffect = (options: {
  readonly cwd?: string;
  readonly bin?: string;
}): Effect.Effect<PrAgentDoctorResult> =>
  Effect.gen(function* () {
    const bin = options.bin ?? prAgentBinary();
    const envRoot = options.cwd ?? process.cwd();
    // Resolve env from the workspace (then the host), but run `pr-agent` from a
    // neutral directory so no repository `.pr_agent.toml` is ever loaded.
    const resolved = yield* Effect.promise(() => resolvePrAgentEnv(envRoot));
    const failure = yield* runDoctor(bin, tmpdir(), prAgentEnv(resolved));
    const checkedAt = DateTime.formatIso(yield* DateTime.now);
    return doctorResult({ bin, failure, checkedAt });
  });

/** Run `pr-agent doctor` outside the repository so no repo config is read. */
export const prAgentDoctor = (
  options: { readonly cwd?: string; readonly bin?: string } = {},
): Promise<PrAgentDoctorResult> =>
  doctorRuntime.runPromise(doctorEffect(options));
