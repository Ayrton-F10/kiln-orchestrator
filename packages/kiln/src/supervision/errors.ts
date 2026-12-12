import { Data } from "effect";

/** A supervision step that could not complete. */
export class SupervisionError extends Data.TaggedError("SupervisionError")<{
  readonly message: string;
}> {}

/** A model reply that does not satisfy the verdict contract. */
export class SupervisionVerdictError extends Data.TaggedError(
  "SupervisionVerdictError",
)<{
  readonly message: string;
}> {}
