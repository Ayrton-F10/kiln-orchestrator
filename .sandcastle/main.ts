import { run, opencode } from "@f10-io/sandcastle";
import { bwrap } from "@f10-io/sandcastle/sandboxes/bwrap";

const sandboxOptions = {
  packageCaches: true,
};

// Blank template: customize this to build your own orchestration.
// Run this with: npx tsx .sandcastle/main.ts
// Or add to package.json scripts: "sandcastle": "npx tsx .sandcastle/main.ts"

await run({
  agent: opencode("opencode/big-pickle"),
  sandbox: bwrap(sandboxOptions),
  promptFile: "./.sandcastle/prompt.md",
});
