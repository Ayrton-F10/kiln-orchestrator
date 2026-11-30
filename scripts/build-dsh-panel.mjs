import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = new URL("../", import.meta.url);
const source = new URL("packages/kiln-dsh-panel/", root);
const target = new URL("dist/dsh-panel/", root);
const manifest = JSON.parse(
  await readFile(new URL("package.json", source), "utf8"),
);
const { version } = JSON.parse(
  await readFile(new URL("package.json", root), "utf8"),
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
    JSON.stringify({ ...manifest, version }, null, 2) + "\n",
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
      js: `window.__ModuleLoader__.load({id: ${JSON.stringify(manifest.name)}, factory: (require) => { const module = {exports: {}};`,
    },
    footer: {
      js: `return module.exports; }, meta: () => ({stylesheets: {"src/client/panel.css": {text: () => ${JSON.stringify(styles)}}}}) });`,
    },
  }),
]);
