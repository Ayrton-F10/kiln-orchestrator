/**
 * The credentials a project declares. A key reaches a sandbox only when the
 * project declares its variable in `.sandcastle/.env`, and a declaration
 * with an empty value takes its value from the host environment.
 */

import { env } from "node:process";

import type { DoctorCheck, RequiredCredential } from "./doctorReport.js";

/** Whether the host environment has a non-empty value for a var. */
const isSetInHostEnv = (name: string): boolean => {
  const value = env[name];
  return value !== undefined && value !== "";
};

/**
 * The env vars the project declares, and how many of them carry a value.
 */
export const declaredEnvCheck = (params: {
  readonly declared: Record<string, string>;
  readonly gatewayEnabled?: boolean;
}): DoctorCheck => {
  const names = Object.keys(params.declared);
  if (names.length === 0) {
    if (params.gatewayEnabled === true) {
      return {
        title: "declared env vars",
        status: "skip",
        detail:
          "Cascade gateway mode supplies run keys. No direct provider credential is declared.",
      };
    }
    return {
      title: "declared env vars",
      status: "fail",
      detail: "`.sandcastle/.env` declares nothing.",
      hint: "Declare the credentials your agent needs in `.sandcastle/.env` — a key only reaches a sandbox when the project declares it.",
    };
  }
  const unset = names.filter(
    (name) => params.declared[name] === "" && !isSetInHostEnv(name),
  );
  if (unset.length === 0) {
    return {
      title: "declared env vars",
      status: "ok",
      detail: `${names.length} declared in \`.sandcastle/.env\`, all set: ${names.join(", ")}`,
    };
  }
  return {
    title: "declared env vars",
    status: "warn",
    detail: `${names.length} declared in \`.sandcastle/.env\`, but ${unset.length} carry no value: ${unset.join(", ")}`,
    hint: "A declared var with no value reaches no sandbox. Set it in your environment, or give it a value in `.sandcastle/.env`.",
  };
};

/**
 * The credential the agent needs, declared and set. An undeclared one is a
 * failure even when the host environment has it: a key only reaches a
 * sandbox when the project declares the variable.
 */
export const credentialCheck = (params: {
  readonly required: RequiredCredential;
  readonly declared: Record<string, string>;
}): DoctorCheck => {
  const { required, declared } = params;
  if (required.vars.length === 0) {
    return {
      title: "agent credential",
      status: "skip",
      detail: "This agent's provider needs no credential env var.",
    };
  }
  const undeclared = required.vars.filter((name) => !(name in declared));
  if (undeclared.length === required.vars.length) {
    return {
      title: "agent credential",
      status: "fail",
      detail: `Not declared in \`.sandcastle/.env\`: ${required.vars.join(", ")}`,
      hint: `Declare one of ${required.vars
        .map((name) => `\`${name}=\``)
        .join(
          ", ",
        )} in \`.sandcastle/.env\` — a key only reaches a sandbox when the project declares it.`,
    };
  }
  const set = required.vars.filter(
    (name) => declared[name] !== "" || isSetInHostEnv(name),
  );
  if (set.length === 0) {
    return {
      title: "agent credential",
      status: "fail",
      detail: `Declared but empty, and not set in your environment either: ${undeclared.join(", ")}`,
      hint: "Set the key in your environment, or give it a value in `.sandcastle/.env`.",
    };
  }
  return {
    title: "agent credential",
    status: "ok",
    detail: `${set.join(", ")} declared and set.`,
  };
};
