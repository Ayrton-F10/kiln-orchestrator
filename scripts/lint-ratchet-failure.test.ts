import { describe, expect, it } from "vitest";
import {
  CollectorFailureError,
  CollectorFailuresError,
  NODE_RANGE,
  collectSources,
  formatCollectorFailure,
} from "./lint-ratchet-failure.ts";
import { run } from "./lint-ratchet-sources.ts";

const details = {
  bin: "/repo/node_modules/.bin/depcruise",
  args: ["src", "tests", "--output-type", "json"],
  stderr:
    "Your node version (25.1.0) is not supported. It runs on these node versions: ^22||^24||>=26",
  node: "25.1.0",
};

describe("collector failure", () => {
  it("names the command, quotes stderr, and explains the cause and fix", () => {
    const message = formatCollectorFailure(details);
    expect(message).toContain(
      `The collector command failed: ${details.bin} src tests --output-type json`,
    );
    expect(message).toContain(details.stderr);
    expect(message).toContain("The ratchet ran on Node 25.1.0.");
    expect(message).toContain(
      "dependency-cruiser does not run on odd or non-LTS Node releases such as 25.",
    );
    expect(message).toContain("Use Node 22 or 24 LTS, or 26+.");
    expect(message).toContain(`"${NODE_RANGE}"`);
  });

  it("does not blame Node for another collector's failure", () => {
    const message = formatCollectorFailure({
      ...details,
      bin: "/repo/node_modules/.bin/oxlint",
      args: ["--format", "json"],
      stderr: "",
    });
    expect(message).toContain("oxlint --format json");
    expect(message).toContain("(nothing)");
    expect(message).not.toContain("dependency-cruiser");
    expect(message).not.toContain("Use Node");
    expect(message).not.toContain(NODE_RANGE);
  });

  it("does not blame Node for a depcruise failure with other stderr", () => {
    const message = formatCollectorFailure({
      ...details,
      stderr: "Cannot find config .dependency-cruiser.mjs",
    });
    expect(message).toContain("Cannot find config .dependency-cruiser.mjs");
    expect(message).not.toContain("does not run on odd or non-LTS");
    expect(message).not.toContain(NODE_RANGE);
  });

  it("keeps the command and Node version on the error", () => {
    const failure = new CollectorFailureError(details);
    expect(failure).toMatchObject(details);
    expect(failure.message).toBe(formatCollectorFailure(details));
  });

  it("reports every failed source under the ratchet's name", async () => {
    const first = new CollectorFailureError(details);
    const second = new CollectorFailureError({
      ...details,
      bin: "/repo/node_modules/.bin/oxlint",
      args: ["--format", "json"],
    });
    const sources = [
      async () => {
        throw first;
      },
      async () => [],
      async () => {
        throw second;
      },
    ];
    const collection = collectSources("test ratchet", sources);
    await expect(collection).rejects.toBeInstanceOf(CollectorFailuresError);
    await expect(collection).rejects.toMatchObject({
      failures: [first, second],
    });
    await expect(collection).rejects.toThrow("test ratchet failed:");
    await expect(collection).rejects.toThrow(details.stderr);
    await expect(collection).rejects.toThrow("oxlint --format json");
  });

  it("rejects a command that exits non-zero with empty stdout", async () => {
    const stderr = "the collector exploded";
    const result = run(process.execPath, [
      "-e",
      `process.stderr.write(${JSON.stringify(stderr)}); process.exit(2);`,
    ]);
    await expect(result).rejects.toBeInstanceOf(CollectorFailureError);
    await expect(result).rejects.toMatchObject({
      stderr,
      node: process.versions.node,
    });
    await expect(result).rejects.toThrow(stderr);
  });
});
