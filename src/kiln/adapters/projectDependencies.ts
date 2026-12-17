// Project dependencies: package managers, templates and setup warnings.

export {
  addDependencyCommand,
  beadsVersionWarning,
  detectPackageManager,
  getNextStepsLines,
  getTemplateDependencies,
  hostHasDependency,
  parseBdVersion,
} from "../engine/init.js";
export type { PackageManager } from "../engine/init.js";

/** How a project asks for its package caches. */
export type PackageCacheSetting = boolean | readonly string[];
