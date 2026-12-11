import { copyFile, mkdtemp, rm, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import pkg from "../package.json" with { type: "json" };
import {
  CollectorFailureError,
  CollectorFailuresError,
  NODE_RANGE,
  collectSources,
  formatCollectorFailure,
  reportCollectorFailure,
} from "./lint-ratchet-failure.ts";
import { run } from "./lint-ratchet-sources.ts";

const details = {
  bin: "/repo/node_modules/.bin/depcruise",
  args: ["src", "tests", "--output-type", "json"],
  stderr:
    "Your node version (25.1.0) is not supported. It runs on these node versions: ^22||^24||>=26",
  node: "25.1.0",
};

/** dependency-cruiser's name, with the extension Windows needs to execute it. */
const depcruiseName =
  process.platform === "win32" ? "depcruise.exe" : "depcruise";

/** Narrow an unknown rejection to the collector failure it must be. */
const asCollectorFailure = (value: unknown): CollectorFailureError => {
  if (!(value instanceof CollectorFailureError)) {
    throw new TypeError("expected a CollectorFailureError");
  }
  return value;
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

  it("reports a real command's unsupported-Node failure instead of a pass", async () => {
    const stderr =
      "Your node version (25.1.0) is not supported. It runs on these node versions: ^22||^24||>=26";
    const script = `process.stderr.write(${JSON.stringify(stderr)}); process.exit(2);`;
    // dependency-cruiser's diagnosis is keyed on the binary's name, so run the
    // real Node binary (process.execPath) through an executable named
    // "depcruise". The failure still goes through the real command runner.
    const directory = await mkdtemp(path.join(os.tmpdir(), "depcruise-"));
    const bin = path.join(directory, depcruiseName);
    try {
      try {
        await symlink(process.execPath, bin);
      } catch {
        // Windows may need a privilege to create a symlink.
        await copyFile(process.execPath, bin);
      }
      const caught = await run(bin, ["-e", script]).then(
        () => undefined,
        (error: unknown) => error,
      );
      expect(caught).toBeInstanceOf(CollectorFailureError);
      const failure = asCollectorFailure(caught);
      const message = formatCollectorFailure(failure);

      expect(message).toContain(
        `The collector command failed: ${bin} -e ${script}`,
      );
      expect(message).toContain(stderr);
      expect(message).toContain(
        `The ratchet ran on Node ${process.versions.node}.`,
      );
      expect(message).toContain(
        "dependency-cruiser does not run on odd or non-LTS Node releases such as 25.",
      );
      expect(message).toContain("Use Node 22 or 24 LTS, or 26+.");
      // The rendered range is package.json#engines.node, so neither drifts.
      expect(NODE_RANGE).toBe(pkg.engines.node);
      expect(message).toContain(
        `package.json engines.node is "${pkg.engines.node}"`,
      );

      expect(message).not.toContain("0 violations");
      expect(message).not.toContain("none new");

      const write = vi
        .spyOn(process.stderr, "write")
        .mockReturnValue(true);
      try {
        expect(reportCollectorFailure(failure)).toBe(true);
        const output = write.mock.calls
          .map(([chunk]) => String(chunk))
          .join("");
        expect(output).toContain(stderr);
        expect(output).not.toContain("0 violations");
        expect(output).not.toContain("none new");
      } finally {
        write.mockRestore();
      }

      // A failed collector must stay a failure, never an empty violation set.
      await expect(
        collectSources("test ratchet", [
          async () => {
            throw failure;
          },
        ]),
      ).rejects.toBeInstanceOf(CollectorFailuresError);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
