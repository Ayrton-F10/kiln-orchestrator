import { access } from "node:fs/promises";
import path from "node:path";
import { typeAssertionCount } from "./lint-ratchet-test-casts.ts";

export const existingFiles = async (
  root: string,
  candidates: readonly string[],
): Promise<string[]> => {
  const existing = await Promise.all(
    candidates.map(async (file) => {
      try {
        await access(path.join(root, file));
        return file;
      } catch (error) {
        if (
          error instanceof Error &&
          "code" in error &&
          error.code === "ENOENT"
        ) {
          return undefined;
        }
        throw error;
      }
    }),
  );
  return existing.filter((file): file is string => file !== undefined);
};

const E2E_DIR_FILE = /^tests\/.*\.[cm]?ts$/u;

export const testTypeAssertionViolations = async (params: {
  readonly files: readonly string[];
  readonly read: (file: string) => Promise<string>;
}): Promise<{ file: string; rule: string }[]> => {
  const perFile = await Promise.all(
    params.files
      .filter((file) => E2E_DIR_FILE.test(file))
      .map(async (file) => {
        const source = await params.read(file);
        return Array.from({ length: typeAssertionCount(source, file) }, () => ({
          file,
          rule: "ratchet/test-type-assertion",
        }));
      }),
  );
  return perFile.flat();
};
