/**
 * `kiln doctor` — why does the agent work on the host but fail in a sandbox?
 *
 * A sandbox gets a private home and only the env vars the project declares,
 * so a setup that works on the host can fail inside one: the agent's model
 * catalog never crossed the boundary, a credential was never declared, or
 * the sandbox runtime isn't there at all.
 *
 * The doctor reports both sides. The host half says what the project
 * declares; the sandbox half starts a real sandbox on the project directory
 * and runs the agent's own commands inside it, which turns "works here,
 * fails there" into a diff. The decisive check is the agent's own "can you
 * reach this model?" command, which fails for a missing catalog and for a
 * missing credential alike — so the doctor reports which of the two it was.
 *
 * The work is split by phase: `doctorHost.ts` checks the declarations,
 * `doctorSandbox.ts` checks the running sandbox, `doctorCatalog.ts` reads
 * pi's catalog and its own verdict, and `doctorReport.ts` holds the shared
 * vocabulary. This file joins them.
 */

import type { FileSystem } from "@effect/platform";
import { Effect } from "effect";

import { readDeclaredEnv } from "./kiln/adapters/hostEnvironment.js";

import { requiredCredential } from "./doctorCatalog.js";
import { hostChecks } from "./doctorHost.js";
import { sandboxChecks as doctorSandboxChecks } from "./doctorSandbox.js";
import { resolveDoctorSetup, summarizeChecks } from "./doctorReport.js";
import type {
  DoctorContext,
  DoctorOptions,
  DoctorReport,
} from "./doctorReport.js";

import { readPiCatalog } from "./kiln/provision/pi/piConfig.js";
import type { PiCatalog } from "./kiln/provision/pi/piConfig.js";
import { resolveCascadeDoctorState } from "./orchestrate/cascade/doctor.js";

export {
  doctorSeverity,
  formatDoctorCheck,
  formatDoctorSummary,
  resolveDoctorSetup,
  summarizeChecks,
} from "./doctorReport.js";
export type {
  DoctorCheck,
  DoctorContext,
  DoctorOptions,
  DoctorOverrides,
  DoctorReport,
  DoctorSetup,
  DoctorStatus,
  RequiredCredential,
} from "./doctorReport.js";
export {
  findCatalogProvider,
  parsePiAuthStatus,
  requiredCredential,
} from "./doctorCatalog.js";
export { hostChecks } from "./doctorHost.js";
export { sandboxChecks as doctorSandboxChecks } from "./doctorSandbox.js";

/** Work out what to check, before checking anything. */
export const resolveDoctorContext = (
  options: DoctorOptions,
): Effect.Effect<DoctorContext, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const setup = yield* resolveDoctorSetup({
      cwd: options.cwd,
      config: options.config,
      overrides: options.overrides,
    });
    const declared = yield* readDeclaredEnv(options.cwd);
    const catalog: PiCatalog | undefined =
      setup.agent.name === "pi"
        ? yield* Effect.promise(() => readPiCatalog())
        : undefined;
    const cascade = resolveCascadeDoctorState({
      projectConfig: options.config,
      agent: setup.agent.name,
      sandbox: setup.sandbox,
    });
    return {
      setup,
      declared,
      catalog,
      cascade,
      credential: cascade.enabled
        ? { vars: [] }
        : requiredCredential({
            agent: setup.agent,
            model: setup.model,
            catalog,
          }),
    };
  });

/** Check a project: the host first, then the sandbox. */
export const runDoctor = (
  options: DoctorOptions,
): Effect.Effect<DoctorReport, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const context = yield* resolveDoctorContext(options);
    const checks = [
      ...(yield* hostChecks(context)),
      ...(yield* doctorSandboxChecks(context)),
    ];
    return summarizeChecks(checks);
  });
