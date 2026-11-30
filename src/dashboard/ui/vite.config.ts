import { resolve } from "node:path";
import { defineConfig } from "vite";

const root = import.meta.dirname;

export default defineConfig({
  root,
  base: "./",
  build: {
    outDir: resolve(root, "../../../dist/dashboard/ui"),
    emptyOutDir: true,
  },
});
