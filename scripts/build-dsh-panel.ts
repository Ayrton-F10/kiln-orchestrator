import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

/** Narrow a parsed JSON value to an object. */
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/** Read a JSON object, rejecting anything that is not one. */
const readJson = async (url: URL): Promise<Record<string, unknown>> => {
  const value: unknown = JSON.parse(await readFile(url, "utf8"));
  if (!isRecord(value)) {
    throw new TypeError(`${url.pathname} is not a JSON object.`);
  }
  return value;
};

/** Read the one string field the build needs. */
const stringField = (value: Record<string, unknown>, key: string): string => {
  const field = value[key];
  if (typeof field !== "string") {
    throw new TypeError(`Missing string field "${key}".`);
  }
  return field;
};

const root = new URL("../", import.meta.url);
const source = new URL("packages/kiln-dsh-panel/", root);
const target = new URL("dist/dsh-panel/", root);
const manifest = await readJson(new URL("package.json", source));
const version = stringField(
  await readJson(new URL("package.json", root)),
  "version",
);
const styles = await readFile(
  new URL("src/dashboard/ui/src/dsh/panel.css", root),
  "utf8",
);

await mkdir(target, { recursive: true });
await Promise.all([
  copyFile(new URL("index.js", source), new URL("index.js", target)),
  writeFile(
    new URL("package.json", target),
    `${JSON.stringify({ ...manifest, version }, null, 2)}\n`,
  ),
  build({
    absWorkingDir: fileURLToPath(root),
    entryPoints: ["src/dashboard/ui/src/dsh/client.tsx"],
    outfile: "dist/dsh-panel/client.js",
    bundle: true,
    platform: "browser",
    format: "cjs",
    jsx: "automatic",
    target: "es2022",
    external: [
      "react",
      "react/jsx-runtime",
      "@deepseek-ai/dsh-client-ui-primitives",
    ],
    banner: {
      js: `window.__ModuleLoader__.load({id: ${JSON.stringify(stringField(manifest, "name"))}, factory: (require) => { const module = {exports: {}};`,
    },
    footer: {
      js: `return module.exports; }, meta: () => ({stylesheets: {"src/client/panel.css": {text: () => ${JSON.stringify(styles)}}}}) });`,
    },
  }),
]);
