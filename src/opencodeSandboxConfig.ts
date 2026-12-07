/**
 * The opencode provider configuration a sandbox needs.
 *
 * A sandbox gets a private home (ADR 0024), so an agent inside it starts with
 * none of the host's configuration. OpenCode resolves a `provider/model` id
 * against the providers in its config file, so a model the host reaches
 * through a configured provider — a gateway, a local vLLM — is missing inside
 * the sandbox, and the agent fails with `provider.no-route` before it writes a
 * line.
 *
 * This module copies the host's provider definitions into the sandbox's
 * opencode config dir, with one rule: a credential on disk never travels. A
 * provider's key stays an environment reference and the sandbox's own
 * environment supplies the value, so only the keys declared in
 * `.sandcastle/.env` reach the sandbox. A literal key in the host's config is
 * dropped rather than copied.
 *
 * Only the provider definitions travel. The rest of the host's opencode
 * configuration — its agents, its MCP servers, its instructions — stays on the
 * host.
 */

import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join, posix } from "node:path";
import { Config, Effect, Option, Schema } from "effect";
import { shellEscape } from "./AgentProvider.js";
import type { CopyError, ExecError } from "./errors.js";

/** The config file opencode reads its providers from. */
const OPENCODE_CONFIG_FILE = "opencode.json";

/** The home a sandbox reports when its handle doesn't. */
const DEFAULT_SANDBOX_HOME = "/home/agent";

/** The sandbox operations the copy needs. */
export interface ConfigurableSandbox {
  /** Run a command in the sandbox. */
  readonly exec: (
    command: string,
  ) => Effect.Effect<{ readonly stdout: string }, ExecError>;
  /** Copy a host file to a path in the sandbox. */
  readonly copyIn: (
    hostPath: string,
    sandboxPath: string,
  ) => Effect.Effect<void, CopyError>;
}

/**
 * The home directory commands in a sandbox see as `HOME`.
 *
 * A probe that fails and a probe that prints nothing both leave the home
 * unknown: an unset `HOME` makes `echo $HOME` succeed with an empty line, and
 * treating that as a home would put the config in the sandbox's working
 * directory instead of its home.
 */
const sandboxHomeOf = (
  sandbox: ConfigurableSandbox,
  handle: { readonly sandboxHomedir?: string } | undefined,
): Effect.Effect<string> => {
  const reported = handle?.sandboxHomedir ?? "";
  return reported === ""
    ? sandbox.exec("echo $HOME").pipe(
        Effect.map((result) => {
          const probed = result.stdout.trim();
          return probed === "" ? DEFAULT_SANDBOX_HOME : probed;
        }),
        Effect.orElseSucceed(() => DEFAULT_SANDBOX_HOME),
      )
    : Effect.succeed(reported);
};

/** The host's opencode config file. */
export const hostOpencodeConfigPath = (
  home: string = homedir(),
): Effect.Effect<string> =>
  Config.string("XDG_CONFIG_HOME").pipe(
    Config.withDefault(join(home, ".config")),
    Effect.orElseSucceed(() => join(home, ".config")),
    Effect.map((configHome) =>
      join(configHome, "opencode", OPENCODE_CONFIG_FILE),
    ),
  );

/**
 * A provider's key, when it is an environment reference. A literal key is a
 * credential on disk and never travels.
 */
const isEnvReference = (value: unknown): value is string =>
  typeof value === "string" && /^\{env:[A-Za-z_][A-Za-z0-9_]*\}$/u.test(value);

/** True for a plain object: the shape a provider definition takes. */
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A provider definition, with a literal key dropped. */
const sanitizedProvider = (
  definition: unknown,
): Record<string, unknown> | undefined => {
  if (!isRecord(definition)) {
    return undefined;
  }
  const { options, ...rest } = definition;
  if (!isRecord(options)) {
    return { ...rest };
  }
  const safeOptions: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(options)) {
    if (key === "apiKey" && !isEnvReference(value)) {
      continue;
    }
    safeOptions[key] = value;
  }
  return { ...rest, options: safeOptions };
};

/** The provider definitions the host's opencode config declares. */
const providersSchema = Schema.Record({
  key: Schema.String,
  value: Schema.Unknown,
});

const configSchema = Schema.parseJson(
  Schema.Struct({ provider: Schema.optional(providersSchema) }),
);

/** The shape the sandbox's copy of the config takes, as JSON text. */
const carriedConfigSchema = Schema.parseJson(
  Schema.Struct({ provider: providersSchema }),
);

/**
 * The providers a sandbox may use, or undefined when the host configures
 * none. A provider's models and base URL travel; a literal key does not.
 */
export const readOpencodeProviders = (
  options: { readonly hostConfigPath?: string } = {},
): Effect.Effect<Record<string, unknown> | undefined> =>
  Effect.gen(function* () {
    const fromEnv = yield* hostOpencodeConfigPath();
    const path = options.hostConfigPath ?? fromEnv;
    const text = yield* Effect.promise(() =>
      readFile(path, "utf8").catch(() => undefined),
    );
    if (text === undefined) {
      return undefined;
    }
    const config = Schema.decodeUnknownOption(configSchema)(text);
    if (Option.isNone(config)) {
      return undefined;
    }
    const providers = config.value.provider;
    if (providers === undefined) {
      return undefined;
    }
    const carried: Record<string, unknown> = {};
    for (const [name, definition] of Object.entries(providers)) {
      const provider = sanitizedProvider(definition);
      if (provider !== undefined) {
        carried[name] = provider;
      }
    }
    return Object.keys(carried).length === 0 ? undefined : carried;
  });

/**
 * Write the host's provider definitions into the sandbox's opencode config
 * dir, so an agent inside the sandbox can reach the models the host reaches.
 *
 * The definitions are written to a host temp file first and copied in, so the
 * sandbox never receives a shell-quoted blob of JSON.
 */
export const carryOpencodeProviderConfig = (params: {
  readonly sandbox: ConfigurableSandbox;
  readonly handle: { readonly sandboxHomedir?: string } | undefined;
  /** The host config file to read. Defaults to the host's. */
  readonly hostConfigPath?: string;
}): Effect.Effect<void, ExecError | CopyError> =>
  Effect.gen(function* () {
    const providers = yield* readOpencodeProviders(
      params.hostConfigPath === undefined
        ? {}
        : { hostConfigPath: params.hostConfigPath },
    );
    if (providers === undefined) {
      return;
    }
    const sandboxHome = yield* sandboxHomeOf(params.sandbox, params.handle);
    const configDir = posix.join(sandboxHome, ".config", "opencode");
    const destination = posix.join(configDir, OPENCODE_CONFIG_FILE);
    const content = yield* Schema.encode(carriedConfigSchema)({
      provider: providers,
    }).pipe(Effect.orElseSucceed(() => undefined));
    if (content === undefined) {
      return;
    }
    const directory = yield* Effect.promise(() =>
      mkdtemp(join(tmpdir(), "sandcastle-opencode-config-")),
    );
    const source = join(directory, OPENCODE_CONFIG_FILE);
    try {
      yield* Effect.promise(() => writeFile(source, content, "utf8"));
      yield* params.sandbox.exec(`mkdir -p ${shellEscape(configDir)}`);
      yield* params.sandbox.copyIn(source, destination);
    } finally {
      yield* Effect.promise(() =>
        rm(directory, { recursive: true, force: true }),
      );
    }
  });
