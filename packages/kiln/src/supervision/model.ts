/**
 * Which model answers a supervision case.
 *
 * The supervisor must be a different, stronger judgement than the worker, but
 * it must also be reachable with the credentials the run already has. So the
 * default stays on the worker's provider: on Token Harbor that is
 * `claude-haiku-5.5`, the strongest model the current pass includes. Any other
 * provider falls back to the worker's own model until a supervisor is named.
 */

import { SupervisionError } from "./errors.js";

/** The supervisor used on Token Harbor unless the caller names another. */
export const DEFAULT_SUPERVISOR_MODEL = "tokenharbor/claude-haiku-5.5";

/** A model id and its optional reasoning-effort variant. */
export interface SupervisorModel {
  readonly model: string;
  readonly variant: string | undefined;
}

/** Split `provider/model#variant` into its two parts. */
export const parseModel = (spec: string): SupervisorModel => {
  const [model, variant] = spec.split("#", 2);
  if (model === undefined || model.trim() === "") {
    throw new SupervisionError({ message: `"${spec}" is not a model id.` });
  }
  return {
    model: model.trim(),
    variant: variant === undefined || variant === "" ? undefined : variant,
  };
};

/** The supervisor to use for a run whose worker model is `workerModel`. */
export const defaultSupervisorModel = (
  workerModel: string,
): SupervisorModel => {
  const [provider] = workerModel.split("/");
  return parseModel(
    provider === "tokenharbor" ? DEFAULT_SUPERVISOR_MODEL : workerModel,
  );
};
