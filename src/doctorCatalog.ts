/**
 * Pi's model catalog and its own answer to "can you reach this model?".
 *
 * Pi resolves a `provider/model` id against `models.json` in its config dir,
 * and names the credential each provider uses there. Both halves of the
 * doctor ask pi the same question: the host checks what the host's catalog
 * and credential say, and the sandbox checks what the copied catalog and
 * the declared credential say once inside a sandbox.
 */

import { execFile } from "node:child_process";
import type { ExecFileException } from "node:child_process";

import { join } from "node:path";
import { Effect } from "effect";

import type { AgentEntry } from "./kiln/adapters/projectCatalog.js";

import { piConfigDir, splitModelId } from "./kiln/provision/pi/piConfig.js";
import type {
  PiCatalog,
  PiCatalogProvider,
} from "./kiln/provision/pi/piConfig.js";

import type { DoctorCheck, RequiredCredential } from "./doctorReport.js";

/** The exit code behind an `execFile` error. */
const exitCodeOf = (error: ExecFileException | null): number => {
  if (error === null) {
    return 0;
  }
  return typeof error.code === "number" ? error.code : 1;
};

/** Run a host command; its exit code, stdout and stderr. */
export const runHostCommand = (
  command: string,
  args: readonly string[],
): Effect.Effect<{
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}> =>
  Effect.async((resume) => {
    execFile(
      command,
      [...args],
      { encoding: "utf8", timeout: 30_000 },
      (error, stdout, stderr) => {
        resume(Effect.succeed({ stdout, stderr, exitCode: exitCodeOf(error) }));
      },
    );
  });

/**
 * The catalog provider that serves a model id, and what is missing when
 * none does. Pi accepts a `:<thinking>` suffix, which is not part of the
 * catalog's id.
 */
export const findCatalogProvider = (
  catalog: PiCatalog,
  model: string,
): {
  readonly provider?: PiCatalogProvider;
  readonly missing?: "provider" | "model";
} => {
  const { provider: providerName, model: modelId } = splitModelId(model);
  if (providerName === undefined) {
    const provider = catalog.providers.find((entry) =>
      entry.models.includes(modelId),
    );
    return provider === undefined ? { missing: "provider" } : { provider };
  }
  const provider = catalog.providers.find(
    (entry) => entry.name === providerName,
  );
  if (provider === undefined) {
    return { missing: "provider" };
  }
  return provider.models.includes(modelId)
    ? { provider }
    : { provider, missing: "model" };
};

/**
 * The credential the agent needs: the env var its catalog provider names
 * (pi), or the vars its registry entry knows (every other agent).
 */
export const requiredCredential = (params: {
  readonly agent: AgentEntry;
  readonly model: string;
  readonly catalog: PiCatalog | undefined;
}): RequiredCredential => {
  if (params.agent.name === "pi") {
    const { provider } =
      params.catalog === undefined
        ? {}
        : findCatalogProvider(params.catalog, params.model);
    if (provider !== undefined) {
      // A provider with no env var (an OAuth one, say) needs no declaration.
      return {
        vars:
          provider.apiKeyEnvVar === undefined ? [] : [provider.apiKeyEnvVar],
      };
    }
    // No custom provider for this model: pi resolves it from its built-ins,
    // which read the agent's usual key. pi's own auth check has the last
    // word if that turns out not to be the case.
    return { vars: params.agent.credentialEnvVars };
  }
  return { vars: params.agent.credentialEnvVars };
};

/**
 * Pi's own model catalog on the host: the providers and models it names.
 * Pi resolves a `provider/model` id against it, so a model the catalog
 * doesn't have is missing everywhere — host and sandbox alike.
 */
export const piCatalogCheck = (params: {
  readonly agent: AgentEntry;
  readonly model: string;
  readonly catalog: PiCatalog | undefined;
}): DoctorCheck => {
  const { agent, model, catalog } = params;
  if (agent.name !== "pi") {
    return {
      title: "model catalog",
      status: "skip",
      detail: `Only pi has a model catalog; ${agent.label} resolves its models itself.`,
    };
  }
  if (catalog === undefined) {
    return {
      title: "model catalog",
      status: "skip",
      detail: `No custom pi catalog at ${join(piConfigDir(), "models.json")}; pi uses its built-in providers.`,
    };
  }
  const { missing } = findCatalogProvider(catalog, model);
  if (missing !== undefined) {
    // Pi also ships providers of its own, so a model absent from the custom
    // catalog isn't necessarily missing. Pi's own auth check has the last word.
    return {
      title: "model catalog",
      status: "warn",
      detail: `\`${model}\` isn't in ${catalog.path}; pi may resolve it from its built-in providers.`,
    };
  }
  return {
    title: "model catalog",
    status: "ok",
    detail: `\`${model}\` is in ${catalog.path} (${catalog.providers.length} provider${catalog.providers.length === 1 ? "" : "s"}).`,
  };
};

/** Pi's answer to "can you reach this model?". */
export interface PiAuthStatus {
  readonly status: string;
  readonly provider: string;
  readonly reason?: string;
  readonly authType?: string;
}

/** Parse pi's `auth check --json` output. */
export const parsePiAuthStatus = (output: string): PiAuthStatus | undefined => {
  const line = output
    .split("\n")
    .map((entry) => entry.trim())
    .find((entry) => entry.startsWith("{"));
  if (line === undefined) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(line);
    if (typeof parsed !== "object" || parsed === null) {
      return undefined;
    }
    const status: unknown = Reflect.get(parsed, "status");
    const provider: unknown = Reflect.get(parsed, "provider");
    if (typeof status !== "string" || typeof provider !== "string") {
      return undefined;
    }
    const reason: unknown = Reflect.get(parsed, "reason");
    const authType: unknown = Reflect.get(parsed, "authType");
    return {
      status,
      provider,
      ...(typeof reason === "string" ? { reason } : {}),
      ...(typeof authType === "string" ? { authType } : {}),
    };
  } catch {
    return undefined;
  }
};

/** A host command's output. */
export interface CommandResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

/** How a doctor check runs a command: on the host, or inside a sandbox. */
export type CommandRunner = (
  command: string,
  args: readonly string[],
) => Effect.Effect<CommandResult>;

/**
 * What pi's own credential check says. `ready` means pi can reach the model
 * with the credentials it can see; `not_ready` means it has no credential;
 * `invalid` means pi doesn't know the model at all.
 */
export const piAuthCheck = (params: {
  readonly model: string;
  readonly inSandbox: boolean;
  readonly run: CommandRunner;
}): Effect.Effect<DoctorCheck> =>
  Effect.gen(function* () {
    const result: CommandResult = yield* params.run("pi", [
      "auth",
      "check",
      "--model",
      params.model,
      "--json",
      "--no-refresh",
    ]);
    return piAuthVerdict(params, result);
  });

/** Turn pi's answer into a finding. */
const piAuthVerdict = (
  params: { readonly model: string; readonly inSandbox: boolean },
  result: CommandResult,
): DoctorCheck => {
  const where = params.inSandbox ? "in the sandbox" : "on the host";
  const title = `pi credential ${where}`;
  const parsed = parsePiAuthStatus(result.stdout);
  if (parsed === undefined) {
    return {
      title,
      status: "skip",
      detail:
        result.exitCode === 0
          ? "pi's credential check said nothing it could parse."
          : `pi's credential check failed: ${result.stderr.trim() || `exit code ${result.exitCode}`}`,
    };
  }
  if (parsed.status === "ready") {
    return {
      title,
      status: "ok",
      detail: `pi can reach \`${params.model}\` ${where} (${parsed.authType ?? "credential"}).`,
    };
  }
  if (parsed.status === "not_ready") {
    return {
      title,
      status: "fail",
      detail: `pi has no credential for \`${params.model}\` ${where}.`,
      hint:
        parsed.reason === "credentials_not_configured"
          ? "Declare the key in `.sandcastle/.env` and set it in your environment — a key only reaches a sandbox when the project declares it."
          : undefined,
    };
  }
  return {
    title,
    status: "fail",
    detail: `pi doesn't know the model \`${params.model}\` ${where}.`,
    hint: params.inSandbox
      ? "Pi resolves models from its catalog, which a sandbox gets a copy of. Check that the host's catalog was copied in."
      : undefined,
  };
};
