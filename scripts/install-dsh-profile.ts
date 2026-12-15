import { readFileSync, statSync } from "node:fs";
import { isSeq, parseDocument, stringify } from "yaml";
import { errorCode, isRecord } from "./install-dsh-support.js";

export const pluginName = "@f10-io/kiln-orchestrator/dsh-dashboard";
export const pluginId = "kiln-dashboard";
export const panelName = "@f10-io/kiln-dsh-panel";

/** Package names from the combined Sandcastle distribution. */
const legacyNames: readonly [string, string][] = [
  ["@ai-hero/sandcastle/dsh-dashboard", pluginName],
  ["@f10-io/kiln/dsh-dashboard", pluginName],
  ["@ai-hero/kiln-dsh-panel", panelName],
];
const pluginRows = [
  { id: pluginId, name: pluginName, config: { port: 4747 } },
  { id: "kiln-panel", name: panelName },
];

/** The patch rows a parsed document already holds. */
const patchRows = (value: unknown): readonly unknown[] => {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((patch) => {
    if (!isRecord(patch) || !Array.isArray(patch.insert)) {
      return [];
    }
    const inserted: unknown[] = patch.insert;
    return inserted;
  });
};

const rowField = (row: unknown, field: "id" | "name"): string | undefined => {
  if (!isRecord(row)) {
    return undefined;
  }
  const value = row[field];
  return typeof value === "string" ? value : undefined;
};

/** The plugin rows the profile is still missing. */
const missingPlugins = (rows: readonly unknown[]) =>
  pluginRows.filter((plugin) => {
    const installed = rows.filter(
      (row) => rowField(row, "name") === plugin.name,
    );
    const conflicting = rows.some(
      (row) =>
        rowField(row, "id") === plugin.id &&
        rowField(row, "name") !== plugin.name,
    );
    if (installed.length > 1 || conflicting) {
      throw new Error(
        `The dsh profile has conflicting rows for ${plugin.name}.`,
      );
    }
    return installed.length === 0;
  });

/** Append rows to a block-style list, keeping its indentation. */
const insertBlock = (
  text: string,
  range: readonly [number, number, number] | null | undefined,
  entry: unknown,
): string => {
  if (range === undefined || range === null) {
    throw new Error("The dsh profile patch has no source range.");
  }
  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  const [start, , end] = range;
  const indent = start - (text.lastIndexOf("\n", start - 1) + 1);
  const row = stringify([entry])
    .trimEnd()
    .split("\n")
    .map((line) => " ".repeat(indent) + line)
    .join(newline);
  const prefix = text.slice(0, end);
  return `${prefix}${prefix.endsWith("\n") ? "" : newline}${row}${newline}${text.slice(end)}`;
};

export const profilePatch = (text: string): string => {
  const migrated = legacyNames.reduce(
    (current, [from, to]) => current.replaceAll(from, to),
    text,
  );
  const document = parseDocument(migrated, {
    // Cordis uses !!js for unevaluated expressions. Keep those tagged scalars.
    customTags: [
      { tag: "tag:yaml.org,2002:js", resolve: (value: string) => value },
    ],
  });
  const [error] = [...document.errors, ...document.warnings];
  if (error !== undefined) {
    throw error;
  }
  if (document.contents === null) {
    return stringify([{ insert: pluginRows }]);
  }
  if (!isSeq(document.contents)) {
    throw new TypeError("The dsh profile patch must be a YAML list.");
  }
  const missing = missingPlugins(patchRows(document.toJS()));
  if (missing.length === 0) {
    return migrated;
  }
  const { contents } = document;
  if (contents.flow !== true) {
    return insertBlock(migrated, contents.range, { insert: missing });
  }
  document.add({ insert: missing });
  if (contents.items.length === 1) {
    contents.flow = false;
  }
  return document.toString();
};

export const readProfile = (path: string): { text: string; mode: number } => {
  try {
    const { mode } = statSync(path);
    return {
      text: readFileSync(path, "utf8"),
      // The permission bits are the low nine bits of the mode.
      mode: mode % 0o1000,
    };
  } catch (error) {
    if (errorCode(error) !== "ENOENT") {
      throw error;
    }
    return { text: "", mode: 0o644 };
  }
};
