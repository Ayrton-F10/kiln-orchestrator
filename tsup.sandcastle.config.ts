import { join } from "node:path";
import { defineConfig } from "tsup";
import pkg from "./packages/sandcastle/package.json" with { type: "json" };

const root = import.meta.dirname;

const source = (...parts: string[]): string => join(root, "src", ...parts);

export default defineConfig({
  entry: {
    index: source("sandcastle.ts"),
    main: source("sandcastle-main.ts"),
    "sandboxes/docker": source("sandboxes", "docker.ts"),
    "sandboxes/podman": source("sandboxes", "podman.ts"),
    "sandboxes/vercel": source("sandboxes", "vercel.ts"),
    "sandboxes/daytona": source("sandboxes", "daytona.ts"),
    "sandboxes/e2b": source("sandboxes", "e2b.ts"),
    "sandboxes/modal": source("sandboxes", "modal.ts"),
    "sandboxes/no-sandbox": source("sandboxes", "no-sandbox.ts"),
    "sandboxes/bwrap": source("sandboxes", "bwrap.ts"),
    "sandboxes/seatbelt": source("sandboxes", "seatbelt.ts"),
    "sandboxes/sprites": source("sandboxes", "sprites.ts"),
  },
  outDir: join(root, "packages", "sandcastle", "dist"),
  tsconfig: join(root, "tsconfig.json"),
  format: ["esm"],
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
    "@clack/prompts",
    "@standard-schema/spec",
  ],
  define: {
    __SANDCASTLE_VERSION__: JSON.stringify(pkg.version),
  },
  banner: {
    js: [
      "import { createRequire as __sandcastleCreateRequire } from 'node:module';",
      "const require = __sandcastleCreateRequire(import.meta.url);",
    ].join("\n"),
  },
});
