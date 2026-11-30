import { afterEach, assert, expect, test, vi } from "vitest";
import { mockRuns } from "../data-source.js";
import { parseUnifiedDiff } from "../unified-diff.js";
import { defineRunChanges, type RunChanges } from "./run-changes.js";

defineRunChanges();

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

const patch = `diff --git a/src/file name.ts b/src/file name.ts
--- a/src/file name.ts
+++ b/src/file name.ts
@@ -10,2 +10,3 @@
 unchanged
-const old = 1;
+const next = 2;
+<img src=x>
`;

test("parses file counts, line numbers, renames, binary files, and quoted paths", () => {
  const files = parseUnifiedDiff(
    patch +
      String.raw`diff --git "a/old\303\251" "b/new\303\251"
similarity index 100%
rename from "old\303\251"
rename to "new\303\251"
diff --git a/photo.png b/photo.png
Binary files a/photo.png and b/photo.png differ
`,
  );
  expect(files).toMatchObject([
    {
      oldPath: "src/file name.ts",
      newPath: "src/file name.ts",
      additions: 2,
      deletions: 1,
      lines: [
        { kind: "hunk" },
        { kind: "context", oldNumber: 10, newNumber: 10 },
        { kind: "removed", oldNumber: 11 },
        { kind: "added", newNumber: 11 },
        { kind: "added", newNumber: 12 },
      ],
    },
    { oldPath: "oldé", newPath: "newé", kind: "renamed" },
    { newPath: "photo.png", binary: true },
  ]);
});

test("updates an expanded file and renders patch text without creating markup", async () => {
  const [run] = mockRuns();
  const fetchDiff = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({ status: "ready", version: "1", patch }),
    )
    .mockResolvedValueOnce(
      Response.json({
        status: "ready",
        version: "2",
        patch: patch.replace("next = 2", "next = 3"),
      }),
    );
  vi.stubGlobal("fetch", fetchDiff);
  const changes = document.createElement("run-changes") as RunChanges;
  document.body.append(changes);
  const root = changes.shadowRoot;
  changes.select(
    { ...run, recordedDiff: { status: "ready", version: "1" } },
    "/repo with spaces",
  );
  await expect
    .poll(() => root?.querySelector(".add-count")?.textContent)
    .toBe("+2");
  expect(root?.querySelector(".remove-count")?.textContent).toBe("−1");
  expect(root?.querySelector(".preview")?.textContent).toContain(
    "+const next = 2;",
  );
  const details = root?.querySelector("details");
  assert(details);
  details.open = true;
  details.dispatchEvent(new Event("toggle"));
  expect(root?.querySelector('[role="region"] .old-number')?.textContent).toBe(
    "10",
  );
  expect(root?.querySelector("img")).toBeNull();
  expect(root?.querySelector('[role="region"]')?.textContent).toContain(
    "<img src=x>",
  );
  changes.select(
    { ...run, recordedDiff: { status: "ready", version: "2" } },
    "/repo with spaces",
  );
  await expect
    .poll(
      () => root?.querySelector('details[open] [role="region"]')?.textContent,
    )
    .toContain("+const next = 3;");
  expect(fetchDiff.mock.calls[0]?.[0]).toContain(
    "scope=run&cwd=%2Frepo+with+spaces",
  );
});

test("ignores a patch response after selecting a different attempt", async () => {
  const [run] = mockRuns();
  let respondFirst: (response: Response) => void = () => {
    throw new Error("The first response was not initialized");
  };
  const first = new Promise<Response>((resolve) => {
    respondFirst = resolve;
  });
  const fetchDiff = vi
    .fn<typeof fetch>()
    .mockReturnValueOnce(first)
    .mockResolvedValueOnce(
      Response.json({
        status: "ready",
        version: "2",
        patch: patch.replaceAll("file name.ts", "current.ts"),
      }),
    );
  vi.stubGlobal("fetch", fetchDiff);
  const changes = document.createElement("run-changes") as RunChanges;
  document.body.append(changes);
  changes.select(
    { ...run, recordedDiff: { status: "ready", version: "1" } },
    "/repo",
  );
  changes.select(
    {
      ...run,
      startedAt: "2026-11-26T18:00:00Z",
      recordedDiff: { status: "ready", version: "2" },
    },
    "/repo",
  );
  const path = () => changes.shadowRoot?.querySelector(".path")?.textContent;
  await expect.poll(path).toBe("src/current.ts");
  respondFirst(Response.json({ status: "ready", version: "1", patch }));
  await first;
  expect(fetchDiff.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  expect(path()).toBe("src/current.ts");
});

test("distinguishes waiting, empty, oversized, and older runs", () => {
  const [run] = mockRuns();
  const changes = document.createElement("run-changes") as RunChanges;
  const status = () =>
    changes.shadowRoot?.querySelector(".status")?.textContent;
  changes.select(run, "");
  expect(status()).toBe("Changes will appear after the first iteration.");
  changes.select({ ...run, status: "completed" }, "");
  expect(status()).toBe("No saved diff for this run.");
  changes.select(
    { ...run, recordedDiff: { status: "empty", version: "1" } },
    "",
  );
  expect(status()).toBe("No recorded changes.");
  changes.select(
    { ...run, recordedDiff: { status: "too-large", version: "2" } },
    "",
  );
  expect(status()).toBe("Diff exceeds the 1 MiB display limit.");
});
