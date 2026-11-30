import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { CapturedRunDiff, RunDiffMetadata } from "../runDiff.js";

const metadataSchema = z.object({
  status: z.enum(["ready", "empty", "too-large"]),
  version: z.uuid(),
});

export const readDiffMetadata = (value: unknown): RunDiffMetadata | undefined =>
  metadataSchema.safeParse(value).data;

const directory = (cwd: string): string =>
  join(cwd, ".sandcastle", "dashboard-diffs");
const patchPath = (cwd: string, version: string): string =>
  join(directory(cwd), `${version}.patch`);

export const storeRunDiff = async (
  cwd: string,
  diff: CapturedRunDiff,
): Promise<RunDiffMetadata> => {
  const version = randomUUID();
  if (diff.status === "ready") {
    const file = patchPath(cwd, version);
    const temporary = `${file}.tmp`;
    await mkdir(directory(cwd), { recursive: true, mode: 0o700 });
    await writeFile(join(directory(cwd), ".gitignore"), "*\n", {
      flag: "wx",
    }).catch((error: unknown) => {
      if (
        !(error instanceof Error && "code" in error && error.code === "EEXIST")
      ) {
        throw error;
      }
    });
    try {
      await writeFile(temporary, diff.patch, { mode: 0o600 });
      await rename(temporary, file);
    } finally {
      await rm(temporary, { force: true }).catch(() => undefined);
    }
  }
  return { status: diff.status, version };
};

export const readRunDiff = async (cwd: string, metadata: RunDiffMetadata) => {
  if (metadata.status !== "ready") {
    return metadata;
  }
  const patch = await readFile(patchPath(cwd, metadata.version), "utf8");
  return { ...metadata, patch };
};

export const removeRunDiff = async (
  cwd: string,
  metadata: RunDiffMetadata | undefined,
): Promise<void> => {
  if (metadata?.status === "ready") {
    await rm(patchPath(cwd, metadata.version), { force: true }).catch(
      () => undefined,
    );
  }
};
