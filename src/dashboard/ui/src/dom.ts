/** Narrow an unknown value to a record, the base of every payload guard. */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/** A query that must resolve to an element of `kind`: throws otherwise. */
export const mustQuery = <T extends Element>(
  root: ParentNode,
  selector: string,
  kind: abstract new () => T,
): T => {
  const found = root.querySelector(selector);
  if (!(found instanceof kind)) {
    throw new TypeError(`Missing element: ${selector}`);
  }
  return found;
};

/** A custom event's detail when it passes the guard, otherwise `undefined`. */
export const customEventDetail = <T>(
  event: Event,
  isDetail: (value: unknown) => value is T,
): T | undefined => {
  if (!(event instanceof CustomEvent)) {
    return undefined;
  }
  const detail: unknown = event.detail;
  return isDetail(detail) ? detail : undefined;
};

/** A string field that may be absent. */
export const isOptionalString = (value: unknown): value is string | undefined =>
  value === undefined || typeof value === "string";

/** A string property on a record, checked without an assertion. */
export const stringField = (
  value: Record<string, unknown>,
  key: string,
): string | undefined => {
  const field = value[key];
  return typeof field === "string" ? field : undefined;
};

/** Parse a JSON body only when it passes the guard. */
export const readJson = async <T>(
  response: Response,
  isPayload: (value: unknown) => value is T,
): Promise<T> => {
  const payload: unknown = await response.json();
  if (!isPayload(payload)) {
    throw new Error("The dashboard sent an unexpected response.");
  }
  return payload;
};
