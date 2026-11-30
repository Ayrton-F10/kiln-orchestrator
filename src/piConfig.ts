/**
 * Pi's host-side model catalog.
 *
 * Pi resolves a `provider/model` id against the catalog in its config dir
 * (`$PI_CODING_AGENT_DIR`, default `~/.pi/agent`): `models.json` names the
 * custom providers and the models they serve. A sandbox gets a private home
 * (ADR 0024), so pi inside it knows none of the host's providers and reports
 * the model as missing.
 *
 * Copying the catalog into the sandbox's pi config dir gives the sandbox the
 * same provider and model ids. The credentials stay where they belong: pi
 * resolves the catalog's `$NAME` references against the sandbox's own
 * environment, so a key declared in `.sandcastle/.env` reaches it like any
 * other credential.
 */

import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, posix } from "node:path";
import { env } from "node:process";

/** Pi's catalog file, inside its config dir. */
export const PI_MODELS_FILE = "models.json";

/** The host's pi config dir: `$PI_CODING_AGENT_DIR`, else `~/.pi/agent`. */
export const piConfigDir = (): string => {
  const configured = env.PI_CODING_AGENT_DIR?.trim();
  return configured !== undefined && configured.length > 0
    ? configured
    : join(homedir(), ".pi", "agent");
};

/** Pi's config dir inside a sandbox, under the sandbox home. */
export const piSandboxConfigDir = (sandboxHome: string): string =>
  posix.join(sandboxHome, ".pi", "agent");

/**
 * The host's pi catalog: its path, when there is one pi can read. A catalog
 * pi itself cannot parse is ignored: copying it would break the sandboxed
 * run with a parse error instead of a missing model.
 */
export const readPiModelsConfig = (): Promise<
  { readonly path: string } | undefined
> => {
  const path = join(piConfigDir(), PI_MODELS_FILE);
  return readFile(path, "utf8").then(
    (text) => {
      try {
        JSON.parse(text);
      } catch {
        return undefined;
      }
      return { path };
    },
    () => undefined,
  );
};

// ---------------------------------------------------------------------------
// Reading the catalog's contents
// ---------------------------------------------------------------------------

/** One provider in pi's catalog. */
export interface PiCatalogProvider {
  readonly name: string;
  /** The model ids the provider serves. */
  readonly models: readonly string[];
  /**
   * The env var the provider's key comes from, when the catalog names one
   * (`"$NAME"` or `"${NAME}"`). The key never reaches the sandbox by itself:
   * the project has to declare the variable, or pi finds no credential there.
   */
  readonly apiKeyEnvVar: string | undefined;
}

/** The host's pi catalog, with its providers. */
export interface PiCatalog {
  readonly path: string;
  readonly providers: readonly PiCatalogProvider[];
}

/**
 * The env var a catalog `apiKey` value refers to: `$NAME` or `${NAME}`.
 * `$$` and `$!` are literal, so they name no variable.
 */
export const apiKeyEnvVar = (value: string): string | undefined =>
  /^\$(?![\d!])\{?(?<name>[A-Za-z_][A-Za-z0-9_]*)\}?$/u.exec(value.trim())
    ?.groups?.name;

/** The model ids of one catalog provider, from its `models` array. */
const providerModels = (provider: unknown): readonly string[] => {
  if (typeof provider !== "object" || provider === null) {
    return [];
  }
  const models: unknown = Reflect.get(provider, "models");
  if (!Array.isArray(models)) {
    return [];
  }
  return models.flatMap((model) => {
    if (typeof model === "string") {
      return [model];
    }
    if (typeof model === "object" && model !== null) {
      const id: unknown = Reflect.get(model, "id");
      return typeof id === "string" ? [id] : [];
    }
    return [];
  });
};

/** The providers of a parsed catalog, in the order the file lists them. */
export const parsePiCatalog = (path: string, parsed: unknown): PiCatalog => {
  const providers: unknown =
    typeof parsed === "object" && parsed !== null
      ? Reflect.get(parsed, "providers")
      : undefined;
  if (typeof providers !== "object" || providers === null) {
    return { path, providers: [] };
  }
  return {
    path,
    providers: Object.entries(providers).map(([name, provider]) => {
      const apiKey: unknown =
        typeof provider === "object" && provider !== null
          ? Reflect.get(provider, "apiKey")
          : undefined;
      return {
        name,
        models: providerModels(provider),
        apiKeyEnvVar:
          typeof apiKey === "string" ? apiKeyEnvVar(apiKey) : undefined,
      };
    }),
  };
};

/**
 * The host's pi catalog with its providers, or nothing when there is no
 * catalog pi can read.
 */
export const readPiCatalog = (): Promise<PiCatalog | undefined> =>
  readPiModelsConfig().then((models) => {
    if (models === undefined) {
      return undefined;
    }
    return readFile(models.path, "utf8").then(
      (text) => {
        try {
          return parsePiCatalog(models.path, JSON.parse(text));
        } catch {
          return undefined;
        }
      },
      () => undefined,
    );
  });

/**
 * The provider and model a `provider/model` id names. Pi accepts a
 * `:<thinking>` suffix on a model id (`tokenharbor/model:high`), which is not
 * part of the catalog's id.
 */
export const splitModelId = (
  model: string,
): {
  readonly provider: string | undefined;
  readonly model: string;
} => {
  const slash = model.indexOf("/");
  if (slash === -1) {
    return { provider: undefined, model };
  }
  const provider = model.slice(0, slash);
  const rest = model.slice(slash + 1);
  const colon = rest.indexOf(":");
  return {
    provider,
    model: colon === -1 ? rest : rest.slice(0, colon),
  };
};
