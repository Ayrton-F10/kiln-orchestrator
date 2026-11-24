export interface DiffLine {
  readonly kind: "added" | "removed" | "context" | "hunk" | "note";
  readonly text: string;
  readonly oldNumber?: number;
  readonly newNumber?: number;
}

export interface DiffFile {
  oldPath: string;
  newPath: string;
  kind: "modified" | "added" | "deleted" | "renamed" | "copied";
  binary: boolean;
  additions: number;
  deletions: number;
  readonly lines: DiffLine[];
}

const quotedPath = /^"(?:[^"\\]|\\.)*"/u;
const escapes: Record<string, string> = {
  a: "\u0007",
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
  v: "\v",
};

// Git may quote non-ASCII paths as octal bytes and escape tabs and quotes.
const decodePath = (value: string): string => {
  if (!quotedPath.test(value)) {
    return value;
  }
  const bytes: number[] = [];
  const encoder = new TextEncoder();
  for (const [literal, escape] of value
    .slice(1, -1)
    .matchAll(/\\(?<escape>[0-7]{3}|.)|[^\\]+/gu)) {
    if (escape !== undefined && /^[0-7]{3}$/u.test(escape)) {
      bytes.push(Number.parseInt(escape, 8));
    } else {
      bytes.push(
        ...encoder.encode(
          escape === undefined ? literal : (escapes[escape] ?? escape),
        ),
      );
    }
  }
  return new TextDecoder().decode(Uint8Array.from(bytes));
};

const splitPaths = (line: string): [string, string] => {
  const [quoted] = quotedPath.exec(line) ?? [];
  if (quoted !== undefined) {
    return [quoted, line.slice(quoted.length + 1)];
  }
  const separator = line.indexOf(' "b/');
  if (separator !== -1) {
    return [line.slice(0, separator), line.slice(separator + 1)];
  }
  const sameName = line.slice(0, Math.floor(line.length / 2));
  const position =
    line === `${sameName} b/${sameName.slice(2)}`
      ? sameName.length
      : line.lastIndexOf(" b/");
  return position === -1
    ? [line, line]
    : [line.slice(0, position), line.slice(position + 1)];
};

const stripPrefix = (value: string): string =>
  decodePath(value.split("\t", 1)[0] ?? "").replace(/^[ab]\//u, "");

const newFile = (header: string): DiffFile => {
  const [oldPath, newPath] = splitPaths(header);
  return {
    oldPath: stripPrefix(oldPath),
    newPath: stripPrefix(newPath),
    kind: "modified",
    binary: false,
    additions: 0,
    deletions: 0,
    lines: [],
  };
};

const readMetadata = (file: DiffFile, line: string): void => {
  if (line.startsWith("new file mode ") || line === "--- /dev/null") {
    file.kind = "added";
  } else if (
    line.startsWith("deleted file mode ") ||
    line === "+++ /dev/null"
  ) {
    file.kind = "deleted";
  } else if (line.startsWith("--- ")) {
    file.oldPath = stripPrefix(line.slice(4));
  } else if (line.startsWith("+++ ")) {
    file.newPath = stripPrefix(line.slice(4));
  } else if (line.startsWith("rename from ") || line.startsWith("copy from ")) {
    file.kind = line.startsWith("rename") ? "renamed" : "copied";
    file.oldPath = decodePath(line.slice(line.indexOf("from ") + 5));
  } else if (line.startsWith("rename to ") || line.startsWith("copy to ")) {
    file.newPath = decodePath(line.slice(line.indexOf("to ") + 3));
  } else if (line.startsWith("Binary files ") || line === "GIT binary patch") {
    file.binary = true;
  }
};

interface HunkPosition {
  oldNumber: number;
  newNumber: number;
}

const readHunkLine = (
  file: DiffFile,
  line: string,
  position: HunkPosition,
): void => {
  if (line.startsWith("+")) {
    file.additions++;
    file.lines.push({
      kind: "added",
      text: line,
      newNumber: position.newNumber++,
    });
  } else if (line.startsWith("-")) {
    file.deletions++;
    file.lines.push({
      kind: "removed",
      text: line,
      oldNumber: position.oldNumber++,
    });
  } else if (line.startsWith(" ")) {
    file.lines.push({
      kind: "context",
      text: line,
      oldNumber: position.oldNumber++,
      newNumber: position.newNumber++,
    });
  } else if (line.startsWith("\\")) {
    file.lines.push({ kind: "note", text: line });
  }
};

export const parseUnifiedDiff = (patch: string): DiffFile[] => {
  const files: DiffFile[] = [];
  let file: DiffFile | undefined;
  let position: HunkPosition | undefined;
  for (const line of patch.split("\n")) {
    if (line.startsWith("diff --git ")) {
      file = newFile(line.slice(11));
      files.push(file);
      position = undefined;
    } else if (file !== undefined) {
      const hunk = /^@@ -(?<old>\d+)(?:,\d+)? \+(?<new>\d+)(?:,\d+)? @@/u.exec(
        line,
      )?.groups;
      if (hunk !== undefined) {
        position = { oldNumber: Number(hunk.old), newNumber: Number(hunk.new) };
        file.lines.push({ kind: "hunk", text: line });
      } else if (position === undefined) {
        readMetadata(file, line);
      } else {
        readHunkLine(file, line, position);
      }
    }
  }
  return files;
};
