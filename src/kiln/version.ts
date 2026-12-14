import { createRequire } from "node:module";

declare const __KILN_VERSION__: string | undefined;

const fallbackVersion = (): string => {
  const require = createRequire(import.meta.url);
  const pkg: unknown = require("../../package.json");
  if (
    typeof pkg === "object" &&
    pkg !== null &&
    "version" in pkg &&
    typeof pkg.version === "string"
  ) {
    return pkg.version;
  }
  throw new Error("Could not read the version from package.json.");
};

/** The Kiln package version, injected at build time by tsup. */
export const VERSION: string =
  typeof __KILN_VERSION__ === "undefined"
    ? fallbackVersion()
    : __KILN_VERSION__;
