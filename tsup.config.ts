import { readFileSync } from "node:fs";
import { defineConfig } from "tsup";
import { z } from "zod";

const pkg = z
  .object({ version: z.string() })
  .parse(JSON.parse(readFileSync("./package.json", "utf8")));

export default defineConfig({
  entry: {
    index: "src/index.ts",
    main: "src/main.ts",
    "dsh-dashboard": "src/dsh-dashboard.ts",
    "kiln/server/store": "src/kiln/server/store.ts",
    "kiln/server/bootstrap": "src/kiln/server/bootstrap.ts",
    "kiln/client/dashboard": "src/kiln/client/dashboard.ts",
  },
  format: ["esm"],
  outDir: "dist",
  target: "node18",
  platform: "node",
  splitting: true,
  sourcemap: true,
  clean: true,
  dts: true,
  treeshake: true,
  external: [
    "@vercel/sandbox",
    "@daytona/sdk",
    "e2b",
    "modal",
    "@fly/sprites",
    /^@f10-io\/sandcastle(?:\/|$)/u,
  ],
  define: {
    __KILN_VERSION__: JSON.stringify(pkg.version),
    __SANDCASTLE_VERSION__: JSON.stringify(pkg.version),
  },
  // Some bundled CJS dependencies (notably `undici` via `@effect/platform-node`)
  // use `require()` of Node built-ins. ESM has no `require`, so we install one
  // via `createRequire` so the bundled CJS-shaped code keeps working.
  banner: {
    js: [
      "import { createRequire as __sandcastleCreateRequire } from 'node:module';",
      "const require = __sandcastleCreateRequire(import.meta.url);",
    ].join("\n"),
  },
});
