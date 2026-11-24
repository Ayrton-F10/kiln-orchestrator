import {
  link,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

const recordSchema = z.object({ key: z.string(), prefix: z.string() });
const configSchema = z.object({ projectCode: z.unknown() });

export const parseProjectCode = (value: unknown): string | undefined => {
  if (typeof value !== "string") {
    return undefined;
  }
  const prefix = value.trim().toUpperCase();
  return /^[A-Z][A-Z0-9]{0,7}$/u.test(prefix) ? prefix : undefined;
};

const hasCode = (error: unknown, code: string): boolean =>
  error instanceof Error && "code" in error && error.code === code;

const readPrefix = async (cwd: string): Promise<string> => {
  try {
    const text = await readFile(
      join(cwd, ".sandcastle", "config.json"),
      "utf8",
    );
    const config = configSchema.parse(JSON.parse(text));
    return parseProjectCode(config.projectCode) ?? "RUN";
  } catch {
    // The project code is optional.
  }
  return "RUN";
};

const readRecord = async (
  path: string,
): Promise<z.infer<typeof recordSchema> | undefined> => {
  try {
    const text = await readFile(path, "utf8");
    return recordSchema.parse(JSON.parse(text));
  } catch (error) {
    if (hasCode(error, "ENOENT")) {
      return undefined;
    }
    throw error;
  }
};

const prepare = async (directory: string): Promise<void> => {
  await mkdir(directory, { recursive: true });
  try {
    await writeFile(join(directory, ".gitignore"), "*\n", { flag: "wx" });
  } catch (error) {
    if (!hasCode(error, "EEXIST")) {
      throw error;
    }
  }
};

const reserve = async (
  directory: string,
  path: string,
  data: string,
): Promise<boolean> => {
  const temporary = await mkdtemp(join(directory, ".pending-"));
  try {
    const source = join(temporary, "record");
    await writeFile(source, data);
    // Publish a complete record and claim its number in one operation.
    await link(source, path);
    return true;
  } catch (error) {
    if (hasCode(error, "EEXIST")) {
      return false;
    }
    throw error;
  } finally {
    await rm(temporary, { recursive: true, force: true }).catch(
      () => undefined,
    );
  }
};

export const createDisplayIds = (cwd: string) => {
  const directory = join(cwd, ".sandcastle", "dashboard-ids");
  const ids = new Map<string, string>();
  const pendingKeys = new Set<string>();
  let sequence = 1;
  let tail = Promise.resolve();
  const claim = async (key: string, prefix: string): Promise<void> => {
    if (ids.has(key)) {
      return;
    }
    const path = join(directory, String(sequence));
    const existing = await readRecord(path);
    if (existing !== undefined) {
      ids.set(existing.key, `${existing.prefix}-${sequence}`);
      sequence++;
      return claim(key, prefix);
    }
    if (await reserve(directory, path, JSON.stringify({ key, prefix }))) {
      ids.set(key, `${prefix}-${sequence}`);
      sequence++;
      return;
    }
    return claim(key, prefix);
  };
  const assign = async (key: string, prefix: string): Promise<void> => {
    if (!ids.has(key)) {
      await prepare(directory);
      await claim(key, prefix);
    }
  };
  return {
    add: (key: string): void => {
      if (ids.has(key) || pendingKeys.has(key)) {
        return;
      }
      pendingKeys.add(key);
      const prefix = readPrefix(cwd);
      tail = tail
        .then(async () => assign(key, await prefix))
        // An unavailable workspace disk must not interrupt a run.
        .catch(() => undefined)
        .finally(() => {
          pendingKeys.delete(key);
        });
    },
    ready: (): Promise<void> => tail,
    get: (key: string): string | undefined => ids.get(key),
  };
};

export const runDisplayKey = (run: {
  runId: string;
  meta?: { orchestrationId: string };
}): string =>
  run.meta === undefined
    ? `run:${run.runId}`
    : orchestrationDisplayKey(run.meta.orchestrationId);

export const orchestrationDisplayKey = (id: string): string =>
  `orchestration:${id}`;
