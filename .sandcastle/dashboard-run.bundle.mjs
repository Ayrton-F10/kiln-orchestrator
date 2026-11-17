// src/run.ts
import { NodeContext, NodeFileSystem } from "@effect/platform-node";
import {
  appendFileSync,
  closeSync,
  fstatSync,
  mkdirSync,
  openSync,
  readSync
} from "node:fs";
import path, { join as join15 } from "node:path";
import { styleText as styleText2 } from "node:util";
import { Effect as Effect41, Layer as Layer6 } from "effect";

// src/dashboard/server.ts
import { Data as Data4, Effect as Effect13, Runtime } from "effect";

// src/dashboard/jj.ts
import { Effect as Effect10 } from "effect";

// src/hostGit.ts
import { execFile } from "node:child_process";
import { Effect as Effect5, Option as Option2 } from "effect";

// src/errors.ts
import { Data as Data2, Duration, Effect as Effect2 } from "effect";

// src/resolveCwd.ts
import { FileSystem } from "@effect/platform";
import { resolve } from "node:path";
import { Data, Effect } from "effect";
var CwdError = class extends Data.TaggedError("CwdError") {
};
var resolveCwd = (cwd2) => Effect.gen(function* () {
  const resolved = cwd2 === void 0 ? resolve(process.cwd()) : resolve(process.cwd(), cwd2);
  const fs = yield* FileSystem.FileSystem;
  const stat4 = yield* fs.stat(resolved).pipe(
    Effect.mapError(
      () => new CwdError({
        message: `cwd does not exist: ${resolved}`,
        cwd: resolved
      })
    )
  );
  if (stat4.type !== "Directory") {
    return yield* new CwdError({
      message: `cwd is not a directory: ${resolved}`,
      cwd: resolved
    });
  }
  return yield* fs.realPath(resolved).pipe(
    Effect.mapError(
      () => new CwdError({
        message: `cwd could not be resolved: ${resolved}`,
        cwd: resolved
      })
    )
  );
});

// src/errors.ts
var ExecError = class extends Data2.TaggedError("ExecError") {
};
var ExecHostError = class extends Data2.TaggedError("ExecHostError") {
};
var CopyError = class extends Data2.TaggedError("CopyError") {
};
var BwrapError = class extends Data2.TaggedError("BwrapError") {
};
var SeatbeltError = class extends Data2.TaggedError("SeatbeltError") {
};
var DockerError = class extends Data2.TaggedError("DockerError") {
};
var PodmanError = class extends Data2.TaggedError("PodmanError") {
};
var ImageNotFoundError = class extends Data2.TaggedError("ImageNotFoundError") {
};
var SyncError = class extends Data2.TaggedError("SyncError") {
};
var SyncOutPathError = class extends Data2.TaggedError("SyncOutPathError") {
};
var NativeInteractiveNotSupportedError = class extends Data2.TaggedError(
  "NativeInteractiveNotSupportedError"
) {
};
var NativeSandboxUnavailableError = class extends Data2.TaggedError(
  "NativeSandboxUnavailableError"
) {
};
var HostGitError = class extends Data2.TaggedError("HostGitError") {
};
var WorktreeError = class extends Data2.TaggedError("WorktreeError") {
};
var PromptError = class extends Data2.TaggedError("PromptError") {
};
var AgentError = class extends Data2.TaggedError("AgentError") {
};
var ConfigDirError = class extends Data2.TaggedError("ConfigDirError") {
};
var InitError = class extends Data2.TaggedError("InitError") {
};
var AgentIdleTimeoutError = class extends Data2.TaggedError(
  "AgentIdleTimeoutError"
) {
};
var WorktreeTimeoutError = class extends Data2.TaggedError(
  "WorktreeTimeoutError"
) {
};
var ContainerStartTimeoutError = class extends Data2.TaggedError(
  "ContainerStartTimeoutError"
) {
};
var CopyToWorktreeTimeoutError = class extends Data2.TaggedError(
  "CopyToWorktreeTimeoutError"
) {
};
var CopyToWorktreeError = class extends Data2.TaggedError(
  "CopyToWorktreeError"
) {
};
var SyncInTimeoutError = class extends Data2.TaggedError("SyncInTimeoutError") {
};
var HookTimeoutError = class extends Data2.TaggedError("HookTimeoutError") {
};
var GitSetupTimeoutError = class extends Data2.TaggedError(
  "GitSetupTimeoutError"
) {
};
var PromptExpansionTimeoutError = class extends Data2.TaggedError(
  "PromptExpansionTimeoutError"
) {
};
var CommitCollectionTimeoutError = class extends Data2.TaggedError(
  "CommitCollectionTimeoutError"
) {
};
var MergeToHostTimeoutError = class extends Data2.TaggedError(
  "MergeToHostTimeoutError"
) {
};
var withTimeout = (timeoutMs, onTimeout) => (effect) => effect.pipe(
  Effect2.timeoutFail({
    duration: Duration.millis(timeoutMs),
    onTimeout
  })
);
var ForkNotSupportedError = class extends Data2.TaggedError(
  "ForkNotSupportedError"
) {
};
var SessionCaptureError = class extends Data2.TaggedError(
  "SessionCaptureError"
) {
};

// src/hostGitConfig.ts
import { devNull } from "node:os";
var TRUSTED_SCOPES = /* @__PURE__ */ new Set([
  "system",
  "global",
  "command"
]);
var PINNED_GROUPS = [
  [["core.fsmonitor"], "false"],
  [["core.hookspath"], devNull],
  [["core.pager"], "cat"],
  [["core.editor"], "true"],
  [["sequence.editor"], "true"],
  [["diff.external"], ""],
  [["gpg.program", "gpg.openpgp.program"], "gpg"],
  [["gpg.x509.program"], "gpgsm"],
  [["gpg.ssh.program"], "ssh-keygen"],
  [["protocol.ext.allow"], "never"],
  [["submodule.recurse"], "false"],
  [["fetch.recursesubmodules"], "false"]
];
var REPO_SET_KEYS = /* @__PURE__ */ new Map([
  ["core.sshcommand", "ssh"],
  ["core.askpass", ""],
  ["core.alternaterefscommand", ""],
  ["gpg.ssh.defaultkeycommand", ""]
]);
var NAMED_KEYS = /* @__PURE__ */ new Map([
  ["filter.clean", ""],
  ["filter.smudge", ""],
  ["filter.process", ""],
  ["filter.required", "false"],
  ["diff.command", ""],
  ["diff.textconv", ""],
  ["merge.driver", ""],
  ["remote.uploadpack", "git-upload-pack"],
  ["remote.receivepack", "git-receive-pack"]
]);
var isTrusted = (entry) => TRUSTED_SCOPES.has(entry.scope);
var namedKeyClass = (key) => {
  const first = key.indexOf(".");
  const last = key.lastIndexOf(".");
  if (first === -1 || first === last) {
    return void 0;
  }
  return `${key.slice(0, first)}.${key.slice(last + 1)}`;
};
var isCredentialHelperKey = (key) => key.startsWith("credential.") && key.endsWith(".helper");
var lastTrustedValue = (entries, keys) => {
  const trusted = entries.filter((e) => isTrusted(e) && keys.includes(e.key));
  const last = trusted.at(-1);
  return last === void 0 ? void 0 : last.value ?? "true";
};
var pinnedOverrides = (entries) => PINNED_GROUPS.flatMap(([keys, neutral]) => {
  const value = lastTrustedValue(entries, keys) ?? neutral;
  return keys.map((key) => [key, value]);
});
var neutralForRepoSetKey = (key) => {
  const exact = REPO_SET_KEYS.get(key);
  if (exact !== void 0) {
    return exact;
  }
  const named2 = namedKeyClass(key);
  return named2 === void 0 ? void 0 : NAMED_KEYS.get(named2);
};
var repoSetOverrides = (entries) => {
  const repoKeys = new Set(
    entries.filter((e) => !isTrusted(e)).map((e) => e.key)
  );
  const overrides = [];
  for (const key of repoKeys) {
    const neutral = neutralForRepoSetKey(key);
    if (neutral !== void 0) {
      overrides.push([key, lastTrustedValue(entries, [key]) ?? neutral]);
    }
  }
  if (repoKeys.has("core.gitproxy")) {
    overrides.push(["protocol.git.allow", "never"]);
  }
  return overrides;
};
var credentialOverrides = (entries) => {
  const keys = /* @__PURE__ */ new Set([
    "credential.helper",
    ...entries.map((e) => e.key).filter((key) => isCredentialHelperKey(key))
  ]);
  return [
    ...[...keys].map((key) => [key, ""]),
    ...entries.filter((e) => isTrusted(e) && keys.has(e.key)).map((e) => [e.key, e.value ?? ""])
  ];
};
var hardeningOverrides = (entries) => [
  ...pinnedOverrides(entries),
  ...repoSetOverrides(entries),
  ...credentialOverrides(entries)
];
var parseConfigList = (output) => {
  const fields = output.split("\0");
  const entries = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const scope = fields[i] ?? "";
    const entry = fields[i + 1] ?? "";
    const newline = entry.indexOf("\n");
    entries.push(
      newline === -1 ? { scope, key: entry, value: void 0 } : {
        scope,
        key: entry.slice(0, newline),
        value: entry.slice(newline + 1)
      }
    );
  }
  return entries;
};
var withConfigOverrides = (env, overrides) => {
  const existing = Number(env["GIT_CONFIG_COUNT"] ?? "0");
  const start = Number.isInteger(existing) && existing > 0 ? existing : 0;
  const result2 = {
    ...env,
    GIT_CONFIG_COUNT: String(start + overrides.length)
  };
  for (const [offset, [key, value]] of overrides.entries()) {
    result2[`GIT_CONFIG_KEY_${start + offset}`] = key;
    result2[`GIT_CONFIG_VALUE_${start + offset}`] = value;
  }
  return result2;
};

// src/hostGitDir.ts
import { lstat, readFile, realpath } from "node:fs";
import { basename, dirname, join, resolve as resolve2 } from "node:path";
import { Effect as Effect3 } from "effect";
var refusal = (args, message) => new HostGitError({
  message: `Refusing to run git on the host: ${message}`,
  args,
  stdout: "",
  stderr: ""
});
var fsCall = (args, what, call) => Effect3.async((resume) => {
  call((error, value) => {
    resume(
      error === null ? Effect3.succeed(value) : Effect3.fail(refusal(args, `${what}: ${error.message}`))
    );
  });
});
var realPath = (args, p) => fsCall(args, `cannot resolve ${p}`, (done) => {
  realpath(p, done);
});
var readText = (args, p) => fsCall(args, `cannot read ${p}`, (done) => {
  readFile(p, "utf8", done);
});
var statOf = (args, p) => fsCall(args, `cannot stat ${p}`, (done) => {
  lstat(p, done);
});
var isManagedWorktree = (dir) => {
  const parent = dirname(resolve2(dir));
  return basename(parent) === "worktrees" && basename(dirname(parent)) === ".sandcastle";
};
var GITDIR_LINE = /^gitdir: (?<path>.+)$/u;
var readLinkedWorktree = (args, dir) => Effect3.gen(function* () {
  const dotGit = join(dir, ".git");
  const pointer = yield* readText(args, dotGit);
  const path2 = GITDIR_LINE.exec(pointer.trim())?.groups?.["path"];
  if (path2 === void 0) {
    return yield* refusal(args, `${dotGit} is not a gitdir pointer`);
  }
  const gitDir = yield* realPath(args, resolve2(dir, path2));
  const commondir = yield* readText(args, join(gitDir, "commondir"));
  const commonDir = yield* realPath(args, resolve2(gitDir, commondir.trim()));
  const layoutParent = yield* realPath(args, dirname(dirname(gitDir)));
  if (basename(dirname(gitDir)) !== "worktrees" || layoutParent !== commonDir) {
    return yield* refusal(
      args,
      `${dotGit} points at ${gitDir}, which is not a worktree of ${commonDir}`
    );
  }
  return { gitDir, commonDir };
});
var commonDirOf = (args, repoDir) => Effect3.gen(function* () {
  const dotGit = join(repoDir, ".git");
  const stat4 = yield* statOf(args, dotGit);
  if (stat4.isDirectory()) {
    return yield* realPath(args, dotGit);
  }
  const linked = yield* readLinkedWorktree(args, repoDir);
  return linked.commonDir;
});
var resolveGitDirPins = (cwd2, args) => Effect3.gen(function* () {
  const dotGit = join(cwd2, ".git");
  const managed = isManagedWorktree(cwd2);
  const stat4 = yield* statOf(args, dotGit).pipe(Effect3.option);
  if (stat4._tag === "None" || stat4.value.isDirectory()) {
    if (managed) {
      return yield* refusal(args, `${dotGit} is not a worktree's .git file`);
    }
    const none = {};
    return none;
  }
  if (!stat4.value.isFile()) {
    return yield* refusal(args, `${dotGit} is not a regular file`);
  }
  const dirs = yield* readLinkedWorktree(args, cwd2);
  if (managed) {
    const repoDir = dirname(dirname(dirname(resolve2(cwd2))));
    const expected = yield* commonDirOf(args, repoDir);
    if (dirs.commonDir !== expected) {
      return yield* refusal(
        args,
        `${dotGit} leads to ${dirs.commonDir}, not to ${expected}`
      );
    }
  }
  return {
    GIT_DIR: dirs.gitDir,
    GIT_COMMON_DIR: dirs.commonDir,
    GIT_WORK_TREE: cwd2
  };
});

// src/hostGitPath.ts
import { access, constants, realpath as realpath2, stat } from "node:fs";
import {
  basename as basename2,
  delimiter,
  dirname as dirname2,
  isAbsolute,
  join as join2,
  relative,
  resolve as resolve3
} from "node:path";
import { Effect as Effect4, Option } from "effect";
var SAFE_PROTOCOLS = "file:git:http:https:ssh";
var pathKey = (env) => Object.keys(env).find((key) => key.toUpperCase() === "PATH") ?? "PATH";
var attempt = (call) => Effect4.async((resume) => {
  call((error, value) => {
    resume(
      Effect4.succeed(error === null ? Option.some(value) : Option.none())
    );
  });
});
var formsOf = (p) => attempt((done) => {
  realpath2(p, done);
}).pipe(
  Effect4.map(
    (real) => Option.isSome(real) ? [resolve3(p), real.value] : [resolve3(p)]
  )
);
var isWithin = (child, parent) => {
  const rel = relative(parent, child);
  return rel === "" || !rel.startsWith("..") && !isAbsolute(rel);
};
var repoRoots = (cwd2, commonDir) => {
  if (commonDir === void 0) {
    return [cwd2];
  }
  return basename2(commonDir) === ".git" ? [cwd2, commonDir, dirname2(commonDir)] : [cwd2, commonDir];
};
var trustedPath = (pathValue, roots) => Effect4.gen(function* () {
  const rootForms = (yield* Effect4.all(roots.map((r) => formsOf(r)))).flat();
  const entries = pathValue.split(delimiter).filter((entry) => entry !== "" && isAbsolute(entry));
  const checked = yield* Effect4.all(
    entries.map(
      (entry) => formsOf(entry).pipe(
        Effect4.map((forms) => ({
          entry,
          inside: forms.some(
            (form) => rootForms.some((root) => isWithin(form, root))
          )
        }))
      )
    ),
    { concurrency: "unbounded" }
  );
  return checked.filter(({ inside }) => !inside).map(({ entry }) => entry).join(delimiter);
});
var isExecutableFile = (p) => Effect4.gen(function* () {
  const info = yield* attempt((done) => {
    stat(p, done);
  });
  if (Option.isNone(info) || !info.value.isFile()) {
    return false;
  }
  const executable = yield* attempt((done) => {
    access(p, constants.X_OK, (error) => {
      done(error, void 0);
    });
  });
  return Option.isSome(executable);
});
var findGit = (pathValue, env) => Effect4.gen(function* () {
  const extensions = process.platform === "win32" ? (env["PATHEXT"] ?? ".COM;.EXE;.BAT;.CMD").split(";").filter((ext) => ext.length > 0) : [""];
  const candidates = pathValue.split(delimiter).flatMap((dir) => extensions.map((ext) => join2(dir, `git${ext}`)));
  for (const candidate of candidates) {
    if (yield* isExecutableFile(candidate)) {
      return Option.some(candidate);
    }
  }
  return Option.none();
});
var withTrustedPrograms = (env, roots) => Effect4.gen(function* () {
  const key = pathKey(env);
  return {
    ...env,
    [key]: yield* trustedPath(env[key] ?? "", roots),
    GIT_ALLOW_PROTOCOL: env["GIT_ALLOW_PROTOCOL"] ?? SAFE_PROTOCOLS
  };
});
var pathOf = (env) => env[pathKey(env)] ?? "";

// src/hostGit.ts
var MAX_BUFFER = 10 * 1024 * 1024;
var ignoreStdinError = () => void 0;
var spawnGit = (args, { git, cwd: cwd2, env, input = "" }) => Effect5.async((resume) => {
  const child = execFile(
    git,
    [...args],
    { cwd: cwd2, env, maxBuffer: MAX_BUFFER, encoding: "utf8" },
    (error, stdout, stderr) => {
      if (error) {
        resume(
          Effect5.fail(
            new HostGitError({
              message: stderr.trim() || error.message,
              args,
              stdout,
              stderr
            })
          )
        );
        return;
      }
      resume(Effect5.succeed({ stdout, stderr }));
    }
  );
  child.stdin?.on("error", ignoreStdinError);
  child.stdin?.end(input);
});
var hostGitOutput = (args, cwd2, options) => Effect5.gen(function* () {
  const pins = yield* resolveGitDirPins(cwd2, args);
  const env = yield* withTrustedPrograms(
    {
      ...process.env,
      ...options?.env,
      ...pins,
      // Several callers match git's messages; under a localized locale they
      // would silently stop matching (issue #595).
      LC_ALL: "C",
      GIT_TERMINAL_PROMPT: "0"
    },
    repoRoots(cwd2, pins["GIT_COMMON_DIR"])
  );
  const found = yield* findGit(pathOf(env), env);
  if (Option2.isNone(found)) {
    return yield* new HostGitError({
      message: "git was not found on PATH (outside the repository)",
      args,
      stdout: "",
      stderr: ""
    });
  }
  const git = found.value;
  const listed = yield* spawnGit(["config", "--list", "--show-scope", "-z"], {
    git,
    cwd: cwd2,
    env
  }).pipe(Effect5.orElseSucceed(() => ({ stdout: "", stderr: "" })));
  const overrides = hardeningOverrides(parseConfigList(listed.stdout));
  return yield* spawnGit(args, {
    git,
    cwd: cwd2,
    env: withConfigOverrides(env, overrides),
    input: options?.input
  });
});
var hostGit = (args, cwd2, options) => hostGitOutput(args, cwd2, options).pipe(Effect5.map((o) => o.stdout));

// src/JjWorkspaceManager.ts
import { execFile as execFile2 } from "node:child_process";
import { Context, Effect as Effect9, Layer } from "effect";

// src/jjWorkspaceOperations.ts
import { Effect as Effect8 } from "effect";

// src/jjWorkspaceCore.ts
import { randomBytes } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { join as join3 } from "node:path";
import { Effect as Effect6, Schema } from "effect";

// src/jjWorkspaceTypes.ts
import { Data as Data3 } from "effect";
var JjError = class extends Data3.TaggedError("JjError") {
};

// src/jjWorkspaceCore.ts
var workspaceCreationSemaphore = Effect6.unsafeMakeSemaphore(1);
var CHANGE_TEMPLATE = String.raw`json(change_id) ++ "\t" ++ json(commit_id) ++ "\t" ++ json(description.first_line()) ++ "\t" ++ json(empty) ++ "\t" ++ json(conflict) ++ "\t" ++ json(bookmarks) ++ "\t" ++ json(working_copies) ++ "\n"`;
var RowSchema = Schema.parseJson(
  Schema.Tuple(
    Schema.String,
    Schema.String,
    Schema.String,
    Schema.Boolean,
    Schema.Boolean,
    Schema.Array(Schema.Struct({ name: Schema.String })),
    Schema.Array(Schema.Struct({ name: Schema.String }))
  )
);
var decodeRow = (row, workspaceName) => Schema.decodeUnknown(RowSchema)(`[${row.replaceAll("	", ",")}]`).pipe(
  Effect6.map(
    ([
      changeId,
      commitId,
      description,
      empty,
      conflict,
      bookmarks,
      workspaces
    ]) => ({
      changeId,
      commitId,
      description,
      empty,
      conflict,
      diffStat: "",
      workspaceName: workspaceName ?? (workspaces.map((item) => item.name).join(", ") || void 0),
      bookmark: bookmarks.map((item) => item.name).filter((name) => name.length > 0).join(", ") || void 0
    })
  ),
  Effect6.mapError(
    (error) => new JjError({
      message: `Invalid jj log row: ${String(error)}`,
      args: ["log"]
    })
  )
);
var snapshotWorkspace = (run2, path2) => run2(["-R", path2, "status"], path2).pipe(
  Effect6.catchAll(
    (error) => /stale.*working copy|working copy.*stale/u.test(
      error.message.toLowerCase()
    ) ? run2(["-R", path2, "workspace", "update-stale"], path2).pipe(
      Effect6.andThen(run2(["-R", path2, "status"], path2))
    ) : Effect6.fail(error)
  ),
  Effect6.asVoid
);
var getChanges = (run2, query) => Effect6.gen(function* () {
  const output = yield* run2(
    ["log", "-r", query.revset, "--no-graph", "-T", CHANGE_TEMPLATE],
    query.cwd
  );
  const rows = output.trimEnd().split("\n").filter(Boolean);
  return yield* Effect6.all(
    rows.map(
      (row) => Effect6.gen(function* () {
        const change = yield* decodeRow(row, query.workspaceName);
        const diffStat = query.includeDiffStat === false ? "" : yield* run2(
          ["diff", "-r", change.commitId, "--stat"],
          query.cwd
        );
        return { ...change, diffStat };
      })
    )
  );
});
var validateRepo = (run2, cwd2) => Effect6.gen(function* () {
  const root = (yield* run2(["root"], cwd2)).trim();
  const [changeId = "", commitId = ""] = (yield* run2(
    [
      "log",
      "-r",
      "@",
      "--no-graph",
      "-T",
      String.raw`change_id ++ "\n" ++ commit_id`
    ],
    cwd2
  )).trim().split("\n");
  return { root, changeId, commitId };
});
var freezeCurrentRevision = (run2, cwd2) => Effect6.gen(function* () {
  yield* run2(["status"], cwd2);
  yield* run2(["new", "@"], cwd2);
  return (yield* run2(
    ["log", "-r", "@-", "--no-graph", "-T", "commit_id"],
    cwd2
  )).trim();
});
var createWorkspaceUnlocked = (run2, cwd2, options) => Effect6.gen(function* () {
  const name = `${options?.name?.toLowerCase().replaceAll(/[^a-z0-9-]/gu, "-") ?? "run"}-${randomBytes(6).toString("hex")}`;
  const directory = join3(cwd2, ".sandcastle", "workspaces");
  const path2 = join3(directory, name);
  const baseRev = options?.baseRev ?? (yield* freezeCurrentRevision(run2, cwd2));
  yield* Effect6.tryPromise({
    try: () => mkdir(directory, { recursive: true }),
    catch: (error) => new JjError({ message: String(error), args: ["workspace", "add"] })
  });
  yield* run2(
    [
      "workspace",
      "add",
      path2,
      "--no-colocate",
      "--name",
      name,
      "-r",
      baseRev
    ],
    cwd2
  );
  return { path: path2, name, baseRev };
});
var createWorkspace = (run2, cwd2, options) => workspaceCreationSemaphore.withPermits(1)(
  createWorkspaceUnlocked(run2, cwd2, options)
);
var forgetWorkspace = (run2, cwd2, workspace) => run2(["workspace", "forget", workspace.name], cwd2).pipe(
  Effect6.andThen(
    Effect6.tryPromise({
      try: () => rm(workspace.path, { recursive: true, force: true }),
      catch: (error) => new JjError({
        message: String(error),
        args: ["workspace", "forget", workspace.name]
      })
    })
  ),
  Effect6.asVoid
);

// src/jjIntegration.ts
import { Effect as Effect7 } from "effect";
var integrationSemaphore = Effect7.unsafeMakeSemaphore(1);
var requireChange = (run2, request) => getChanges(run2, {
  revset: request.rev,
  cwd: request.cwd,
  workspaceName: request.workspaceName
}).pipe(
  Effect7.flatMap(
    ([change]) => change === void 0 ? Effect7.fail(
      new JjError({
        message: `Change ${request.rev} was not found`,
        args: ["log", "-r", request.rev]
      })
    ) : Effect7.succeed(change)
  )
);
var applyIntegration = (run2, request) => {
  const { source, target, cwd: cwd2, mode, description, workspaceName } = request;
  if (mode === "merge") {
    return run2(["new", target, source], cwd2).pipe(Effect7.asVoid);
  }
  if (mode === "squash") {
    return run2(
      [
        "squash",
        "--from",
        source,
        "--into",
        target,
        "-m",
        description || `Sandcastle ${workspaceName}`
      ],
      cwd2
    ).pipe(Effect7.asVoid);
  }
  return run2(["rebase", "-s", source, "-d", target], cwd2).pipe(Effect7.asVoid);
};
var preserveConflict = (run2, request) => {
  const { cwd: cwd2, workspaceName, source, resultRev, sourceChange, change } = request;
  const hasConflicts = change.conflict || sourceChange.conflict;
  return hasConflicts ? run2(
    [
      "bookmark",
      "set",
      `sandcastle/conflict/${workspaceName}`,
      "-r",
      change.conflict ? resultRev : source
    ],
    cwd2
  ).pipe(Effect7.as(hasConflicts)) : Effect7.succeed(false);
};
var prepareIntegration = (run2, request) => Effect7.gen(function* () {
  yield* snapshotWorkspace(run2, request.cwd);
  yield* snapshotWorkspace(run2, request.workspace.path);
  const source = `${request.workspace.name}@`;
  const target = request.options?.target ?? "@";
  const mode = request.options?.mode ?? "rebase";
  const sourceChange = yield* requireChange(run2, {
    rev: "@",
    cwd: request.workspace.path,
    workspaceName: request.workspace.name
  });
  return { source, target, mode, sourceChange };
});
var integrateChange = (run2, request) => Effect7.gen(function* () {
  const { cwd: cwd2, workspaceName, source, target, mode, sourceChange } = request;
  yield* applyIntegration(run2, {
    source,
    target,
    cwd: cwd2,
    workspaceName,
    description: sourceChange.description,
    mode
  });
  const resultRev = mode === "rebase" ? source : "@";
  const change = yield* requireChange(run2, {
    rev: resultRev,
    cwd: cwd2,
    workspaceName
  });
  const hasConflicts = yield* preserveConflict(run2, {
    cwd: cwd2,
    workspaceName,
    source,
    resultRev,
    sourceChange,
    change
  });
  if (mode === "rebase" && !hasConflicts) {
    yield* run2(["new", source], cwd2);
  }
  return {
    change,
    sourceChange: mode === "merge" ? sourceChange : void 0,
    hasConflicts
  };
});
var integrateUnlocked = (run2, request) => Effect7.gen(function* () {
  const { cwd: cwd2, workspace, options } = request;
  const { source, target, mode, sourceChange } = yield* prepareIntegration(
    run2,
    { cwd: cwd2, workspace, options }
  );
  if (sourceChange.empty) {
    return { change: sourceChange, hasConflicts: false };
  }
  return yield* integrateChange(run2, {
    cwd: cwd2,
    workspaceName: workspace.name,
    source,
    target,
    mode,
    sourceChange
  });
});
var integrate = (run2, request) => snapshotWorkspace(run2, request.workspace.path).pipe(
  Effect7.andThen(
    integrationSemaphore.withPermits(1)(integrateUnlocked(run2, request))
  )
);

// src/jjWorkspaceOperations.ts
var makeJjWorkspaceManager = (run2) => ({
  validate: (cwd2) => validateRepo(run2, cwd2),
  createWorkspace: (cwd2, options) => createWorkspace(run2, cwd2, options),
  snapshotWorkspace: (path2) => snapshotWorkspace(run2, path2),
  getChanges: (revset, cwd2, options) => getChanges(run2, { revset, cwd: cwd2, ...options }),
  getDiff: (rev, cwd2, stat4 = false) => run2(["diff", "-r", rev, stat4 ? "--stat" : "--git"], cwd2),
  integrate: (cwd2, workspace, options) => integrate(run2, { cwd: cwd2, workspace, options }),
  bookmark: (cwd2, workspace, name) => snapshotWorkspace(run2, workspace.path).pipe(
    Effect8.andThen(
      run2(["bookmark", "set", name, "-r", `${workspace.name}@`], cwd2)
    ),
    Effect8.asVoid
  ),
  forgetWorkspace: (cwd2, workspace) => forgetWorkspace(run2, cwd2, workspace)
});

// src/JjWorkspaceManager.ts
var JjCommandRunner = class extends Context.Tag(
  "@ai-hero/sandcastle/JjWorkspaceManager/JjCommandRunner"
)() {
};
var nodeJjCommandRunnerService = {
  run: (args, cwd2) => Effect9.async((resume) => {
    const child = execFile2(
      "jj",
      [...args],
      {
        cwd: cwd2,
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024,
        env: { ...process.env, JJ_COLOR: "never", NO_COLOR: "1" }
      },
      (error, stdout, stderr) => {
        resume(
          error ? Effect9.fail(
            new JjError({
              message: stderr.trim() || error.message,
              args
            })
          ) : Effect9.succeed(stdout)
        );
      }
    );
    return Effect9.sync(() => child.kill());
  })
};
var NodeJjCommandRunner = Layer.succeed(
  JjCommandRunner,
  nodeJjCommandRunnerService
);
var jjCommandRunnerService = (runner) => runner === void 0 ? nodeJjCommandRunnerService : {
  run: (args, cwd2) => Effect9.tryPromise({
    try: () => runner.run(args, cwd2),
    catch: (error) => new JjError({ message: String(error), args })
  })
};
var jjWorkspaceManagerService = (runner) => makeJjWorkspaceManager(jjCommandRunnerService(runner).run);
var jjCommandRunnerLayer = (runner) => Layer.succeed(JjCommandRunner, jjCommandRunnerService(runner));
var jjWorkspaceManagerLayer = (runner) => Layer.provide(JjWorkspaceManagerLive, jjCommandRunnerLayer(runner));
var JjWorkspaceManager = class extends Context.Tag(
  "@ai-hero/sandcastle/JjWorkspaceManager"
)() {
};
var JjWorkspaceManagerLive = Layer.effect(
  JjWorkspaceManager,
  JjCommandRunner.pipe(Effect9.map(({ run: run2 }) => makeJjWorkspaceManager(run2)))
);

// src/dashboard/registry.ts
import { DateTime } from "effect";

// src/dashboard/routes.ts
import { Effect as Effect11 } from "effect";

// src/dashboard/issue-tracker.ts
import { Effect as Effect12 } from "effect";
var TTL_MS = 5 * 60 * 1e3;

// src/dashboard/server.ts
var DashboardServerError = class extends Data4.TaggedError("DashboardServerError") {
};

// src/resumePrecheck.ts
var assertForkSupported = (provider) => {
  if (provider.sessionStorage?.canFork === false) {
    throw new ForkNotSupportedError({
      message: `${provider.name} cannot fork a session: its CLI resumes but has no fork. Use resume() to continue the session in place.`,
      agentProvider: provider.name
    });
  }
};
var assertResumeSessionExists = async (params) => {
  const { provider, sandboxTag, hostRepoDir, resumeSession } = params;
  if (!provider.sessionStorage) {
    throw new Error(`${provider.name} does not support resumeSession`);
  }
  if (sandboxTag === "none") {
    const found = await provider.sessionStorage.findByIdOnHost(resumeSession);
    if (found.path === void 0) {
      throw new Error(
        `resumeSession "${resumeSession}" not found under ${found.searchedRoot}`
      );
    }
    return;
  }
  const exists = await provider.sessionStorage.existsOnHost(
    hostRepoDir,
    resumeSession
  );
  if (!exists) {
    const sessionPath = provider.sessionStorage.hostSessionFilePath(
      hostRepoDir,
      resumeSession
    );
    throw new Error(
      sessionPath === void 0 ? `resumeSession "${resumeSession}" not found` : `resumeSession "${resumeSession}" not found: expected session file at ${sessionPath}`
    );
  }
};

// src/Display.ts
import { FileSystem as FileSystem2 } from "@effect/platform";
import { dirname as dirname3 } from "node:path";
import { Clock, Context as Context2, DateTime as DateTime2, Effect as Effect15, Layer as Layer2, Ref } from "effect";

// src/clackDisplayService.ts
import * as clack from "@clack/prompts";
import { Effect as Effect14 } from "effect";
import { styleText } from "node:util";
var severityToClack = {
  info: clack.log.info,
  success: clack.log.success,
  warn: clack.log.warning,
  error: clack.log.error
};
var terminalStyle = {
  status: (message) => styleText("bold", message),
  summaryTitle: (title) => styleText("bold", title),
  summaryRow: (key, value) => `${styleText("bold", key)}: ${styleText("dim", value)}`,
  toolCall: (text2) => styleText("dim", text2)
};
var printClackText = (text2) => {
  const trimmed = text2.replaceAll(/^\n+|\n+$/gu, "");
  if (trimmed.trim().length > 0) {
    clack.log.message(trimmed);
  }
};
var makeTextBuffer = () => {
  let pendingText = "";
  return {
    flush: () => {
      const text2 = pendingText;
      pendingText = "";
      printClackText(text2);
    },
    write: (chunk) => {
      pendingText += chunk;
      const lastNewline = pendingText.lastIndexOf("\n");
      if (lastNewline === -1) {
        return;
      }
      const complete = pendingText.slice(0, lastNewline);
      pendingText = pendingText.slice(lastNewline + 1);
      printClackText(complete);
    }
  };
};
var clackSpinner = (flushText) => (message, effect) => Effect14.acquireUseRelease(
  Effect14.sync(() => {
    flushText();
    const s = clack.spinner();
    s.start(message);
    return s;
  }),
  () => effect,
  (s, exit) => Effect14.sync(() => {
    if (exit._tag === "Success") {
      s.stop(message);
    } else {
      s.stop(`${message} (failed)`);
    }
  })
);
var clackTaskLog = (flushText) => (title, effect) => Effect14.acquireUseRelease(
  Effect14.sync(() => {
    flushText();
    return clack.taskLog({ title });
  }),
  (log2) => effect((msg) => {
    log2.message(msg);
  }),
  (log2, exit) => Effect14.sync(() => {
    if (exit._tag === "Success") {
      log2.success(title, { showLog: true });
    } else {
      log2.error(title, { showLog: true });
    }
  })
);
var makeClackDisplayService = Effect14.gen(function* () {
  const text2 = makeTextBuffer();
  const sync = (f) => Effect14.sync(() => {
    text2.flush();
    f();
  });
  yield* Effect14.addFinalizer(() => Effect14.sync(text2.flush));
  return {
    intro: (title) => sync(() => {
      clack.intro(styleText("inverse", ` ${title} `));
    }),
    status: (message, severity) => sync(() => {
      severityToClack[severity](terminalStyle.status(message));
    }),
    spinner: clackSpinner(text2.flush),
    summary: (title, rows) => sync(() => {
      const lines = Object.entries(rows).map(([key, value]) => terminalStyle.summaryRow(key, value)).join("\n");
      clack.note(lines, terminalStyle.summaryTitle(title));
    }),
    taskLog: clackTaskLog(text2.flush),
    text: (message) => sync(() => {
      clack.log.message(message);
    }),
    textChunk: (chunk) => Effect14.sync(() => {
      text2.write(chunk);
    }),
    toolCall: (name, formattedArgs) => sync(() => {
      clack.log.step(terminalStyle.toolCall(`${name}(${formattedArgs})`));
    })
  };
});

// src/Display.ts
var Display = class extends Context2.Tag("@ai-hero/sandcastle/Display")() {
};
var makeLogWriter = (fs, filePath) => {
  let midLine = false;
  return {
    appendToLog: (line) => Effect15.suspend(() => {
      const prefix = midLine ? "\n" : "";
      midLine = false;
      return fs.writeFileString(filePath, `${prefix}${line}
`, { flag: "a" }).pipe(Effect15.ignore);
    }),
    appendRaw: (chunk) => Effect15.suspend(() => {
      if (chunk.length === 0) {
        return Effect15.void;
      }
      midLine = !chunk.endsWith("\n");
      return fs.writeFileString(filePath, chunk, { flag: "a" }).pipe(Effect15.ignore);
    })
  };
};
var elapsedSince = (start) => Clock.currentTimeMillis.pipe(
  Effect15.map((now2) => ((now2 - start) / 1e3).toFixed(1))
);
var fileDisplayService = ({
  appendToLog,
  appendRaw
}) => ({
  intro: () => Effect15.void,
  status: (message, _severity) => appendToLog(message.replace(/^\[[^\]]+\] /u, "")),
  spinner: (message, effect) => Effect15.gen(function* () {
    yield* appendToLog(`${message}...`);
    const start = yield* Clock.currentTimeMillis;
    const result2 = yield* effect;
    const elapsed = yield* elapsedSince(start);
    yield* appendToLog(`${message} done (${elapsed}s)`);
    return result2;
  }),
  summary: (title, rows) => {
    const lines = Object.entries(rows).map(([key, value]) => `  ${key}: ${value}`).join("\n");
    return appendToLog(`${title}
${lines}`);
  },
  taskLog: (title, effect) => Effect15.gen(function* () {
    yield* appendToLog(title);
    const start = yield* Clock.currentTimeMillis;
    const messages = [];
    const result2 = yield* effect((msg) => {
      messages.push(msg);
    });
    const elapsed = yield* elapsedSince(start);
    for (const msg of messages) {
      yield* appendToLog(`  ${msg}`);
    }
    yield* appendToLog(`${title} done (${elapsed}s)`);
    return result2;
  }),
  text: (message) => appendToLog(message),
  textChunk: (chunk) => appendRaw(chunk),
  toolCall: (name, formattedArgs) => appendToLog(`${name}(${formattedArgs})`)
});
var FileDisplay = {
  layer: (filePath) => Layer2.effect(
    Display,
    Effect15.gen(function* () {
      const fs = yield* FileSystem2.FileSystem;
      yield* fs.makeDirectory(dirname3(filePath), { recursive: true }).pipe(Effect15.orDie);
      const delimiter2 = `
--- Run started: ${DateTime2.formatIso(yield* DateTime2.now)} ---
`;
      yield* fs.writeFileString(filePath, delimiter2, { flag: "a" }).pipe(Effect15.orDie);
      return fileDisplayService(makeLogWriter(fs, filePath));
    })
  )
};
var ClackDisplay = {
  layer: Layer2.scoped(Display, makeClackDisplayService)
};

// src/Orchestrator.ts
import { Deferred as Deferred2, Duration as Duration4, Effect as Effect34, Fiber, Runtime as Runtime3 } from "effect";

// src/AgentStreamEmitter.ts
import { Context as Context3, Effect as Effect16, Layer as Layer3 } from "effect";
var AgentStreamEmitter = class extends Context3.Tag(
  "@ai-hero/sandcastle/AgentStreamEmitter"
)() {
};
var agentStreamEmitterLayer = (onEvent) => Layer3.succeed(AgentStreamEmitter, {
  emit: onEvent ? (event) => Effect16.sync(() => {
    try {
      onEvent(event);
    } catch {
    }
  }) : () => Effect16.void
});

// src/PromptPreprocessor.ts
import { Clock as Clock2, Duration as Duration2, Effect as Effect17, Option as Option3 } from "effect";
var PROMPT_EXPANSION_TIMEOUT_MS = 3e4;
var SHELL_BLOCK_MARKER = "";
var MARKED_SHELL_BLOCK_PATTERN = new RegExp(
  `!${SHELL_BLOCK_MARKER}\`([^\`]+)\``,
  "gu"
);
var expandBlock = (block, sandbox, cwd2) => Effect17.gen(function* () {
  const { command } = block;
  const start = yield* Clock2.currentTimeMillis;
  const maybeResult = yield* sandbox.exec(command, { cwd: cwd2 }).pipe(Effect17.timeoutOption(Duration2.millis(PROMPT_EXPANSION_TIMEOUT_MS)));
  if (Option3.isNone(maybeResult)) {
    const elapsedMs = (yield* Clock2.currentTimeMillis) - start;
    return yield* new PromptExpansionTimeoutError({
      message: `Shell expression \`${command}\` timed out after ${elapsedMs}ms`,
      timeoutMs: PROMPT_EXPANSION_TIMEOUT_MS,
      expression: command,
      elapsedMs
    });
  }
  const execResult = maybeResult.value;
  if (execResult.exitCode !== 0) {
    return yield* new PromptError({
      message: `Command \`${command}\` exited with code ${execResult.exitCode}: ${execResult.stderr}`,
      exitCode: execResult.exitCode
    });
  }
  return { ...block, output: execResult.stdout.trimEnd() };
});
var spliceOutputs = (prompt, expanded) => {
  let result2 = "";
  let cursor2 = 0;
  for (const { index, text: text2, output } of expanded) {
    result2 += prompt.slice(cursor2, index) + output;
    cursor2 = index + text2.length;
  }
  result2 += prompt.slice(cursor2);
  return result2.replaceAll(SHELL_BLOCK_MARKER, "");
};
var preprocessPrompt = (prompt, sandbox, cwd2) => {
  const blocks = [...prompt.matchAll(MARKED_SHELL_BLOCK_PATTERN)].map(
    (match) => ({
      text: match[0],
      command: match[1] ?? "",
      index: match.index
    })
  );
  if (blocks.length === 0) {
    return Effect17.succeed(prompt.replaceAll(SHELL_BLOCK_MARKER, ""));
  }
  return Effect17.gen(function* () {
    const display = yield* Display;
    return yield* display.taskLog(
      "Expanding shell expressions",
      (message) => Effect17.gen(function* () {
        const expanded = yield* Effect17.all(
          blocks.map((block) => expandBlock(block, sandbox, cwd2)),
          { concurrency: "unbounded" }
        );
        for (const { command, output } of expanded) {
          const tokens = Math.ceil(output.length / 4);
          message(`${command} \u2192 ~${tokens} tokens`);
        }
        return spliceOutputs(prompt, expanded);
      })
    );
  });
};

// src/SandboxFactory.ts
import { Console as Console3, Context as Context4, Effect as Effect33, Exit, Layer as Layer4 } from "effect";
import { FileSystem as FileSystem4 } from "@effect/platform";
import { join as join12, resolve as resolve6 } from "node:path";

// src/WorktreeManager.ts
import { Console, Effect as Effect18, Option as Option4 } from "effect";
import { FileSystem as FileSystem3 } from "@effect/platform";
import { randomBytes as randomBytes2 } from "node:crypto";
import { join as join4, normalize } from "node:path";
var WORKTREE_TIMEOUT_MS = 3e4;
var NO_CONFIG_LOCK_FLAGS = [
  "-c",
  "branch.autoSetupMerge=false",
  "-c",
  "push.autoSetupRemote=false"
];
var pad = (n) => String(n).padStart(2, "0");
var formatTimestamp = (date) => `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
var randomBranchSuffix = () => randomBytes2(3).toString("hex");
var sanitizeName = (name) => name.toLowerCase().replaceAll(/[^a-z0-9]/gu, (char) => "-".repeat(char.length));
var execGit = (args, cwd2) => hostGit(args, cwd2).pipe(
  Effect18.mapError((e) => new WorktreeError({ message: e.message }))
);
var generateTempBranchName = (name) => {
  const ts = formatTimestamp(/* @__PURE__ */ new Date());
  const suffix = randomBranchSuffix();
  if (name !== void 0 && name !== "") {
    return `sandcastle/${sanitizeName(name)}/${ts}-${suffix}`;
  }
  return `sandcastle/${ts}-${suffix}`;
};
var getCurrentBranch = (repoDir) => execGit(["rev-parse", "--abbrev-ref", "HEAD"], repoDir).pipe(
  Effect18.map((output) => output.trim())
);
var normalizePath = (p) => p.replaceAll("\\", "/");
var findCollidingWorktree = (existing, branch, worktreePath) => existing.find((wt) => wt.branch === branch) ?? existing.find((wt) => normalizePath(wt.path) === normalizePath(worktreePath));
var isManagedWorktreePath = (worktreePath, worktreesDir) => normalizePath(worktreePath).startsWith(normalizePath(worktreesDir));
var isOrphanedWorktreePath = (entryPath, activeWorktreePaths) => {
  const normalizedEntry = normalizePath(entryPath);
  for (const active of activeWorktreePaths) {
    if (normalizePath(active) === normalizedEntry) {
      return false;
    }
  }
  return true;
};
var listWorktrees = (repoDir) => execGit(["worktree", "list", "--porcelain"], repoDir).pipe(
  Effect18.map((output) => {
    const entries = [];
    let currentPath = null;
    let currentBranch = null;
    for (const line of output.split("\n")) {
      if (line.startsWith("worktree ")) {
        if (currentPath !== null) {
          entries.push({ path: currentPath, branch: currentBranch });
        }
        currentPath = line.slice("worktree ".length).trim();
        currentBranch = null;
      } else if (line.startsWith("branch ")) {
        currentBranch = line.slice("branch refs/heads/".length).trim();
      }
    }
    if (currentPath !== null) {
      entries.push({ path: currentPath, branch: currentBranch });
    }
    return entries;
  })
);
var worktreeTimeout = (repoDir, operation, noun) => new WorktreeTimeoutError({
  message: `Worktree ${noun} timed out after ${WORKTREE_TIMEOUT_MS}ms`,
  timeoutMs: WORKTREE_TIMEOUT_MS,
  path: repoDir,
  operation
});
var headSha = (worktreePath) => execGit(["rev-parse", "HEAD"], worktreePath).pipe(
  Effect18.map((s) => s.trim()),
  Effect18.orElseSucceed(() => "")
);
var tryUnlockedGit = (args, worktreePath) => Effect18.either(execGit([...NO_CONFIG_LOCK_FLAGS, ...args], worktreePath));
var fastForwardFromOrigin = (worktreePath, branch) => Effect18.gen(function* () {
  const headRef = yield* execGit(
    ["symbolic-ref", "--quiet", "HEAD"],
    worktreePath
  ).pipe(
    Effect18.map((s) => s.trim()),
    Effect18.orElseSucceed(() => "")
  );
  if (headRef !== `refs/heads/${branch}`) {
    yield* Console.log(
      `Reusing worktree at ${worktreePath} (branch '${branch}') \u2014 HEAD is not on '${branch}', skipping origin refresh`
    );
    return;
  }
  const fetchResult = yield* tryUnlockedGit(
    ["fetch", "origin", branch],
    worktreePath
  );
  if (fetchResult._tag === "Left") {
    yield* Console.log(
      `Could not fetch from origin (reusing worktree at ${worktreePath} as-is, branch '${branch}')`
    );
    return;
  }
  const before = yield* headSha(worktreePath);
  const mergeResult = yield* tryUnlockedGit(
    ["merge", "--ff-only", `origin/${branch}`],
    worktreePath
  );
  if (mergeResult._tag === "Left") {
    yield* Console.log(
      `Branch '${branch}' has diverged from origin (reusing worktree at ${worktreePath} as-is)`
    );
    return;
  }
  const after = yield* headSha(worktreePath);
  yield* Console.log(
    before && after && before !== after ? `Fast-forwarded worktree at ${worktreePath} (branch '${branch}') to origin/${branch}` : `Reusing existing worktree at ${worktreePath} (branch '${branch}')`
  );
});
var reuseCollidingWorktree = (collision, branch, worktreesDir) => Effect18.gen(function* () {
  if (isManagedWorktreePath(collision.path, worktreesDir)) {
    const dirty = yield* hasUncommittedChanges(collision.path);
    yield* dirty ? Console.warn(
      `Reusing worktree at ${collision.path} (branch '${branch}') \u2014 worktree has uncommitted changes`
    ) : fastForwardFromOrigin(collision.path, branch);
    return { path: normalize(collision.path), branch };
  }
  return yield* new WorktreeError({
    message: `Branch '${branch}' is already checked out in worktree at '${collision.path}'. Sandcastle's branch and merge-to-head strategies run the agent in a git worktree under .sandcastle/worktrees/, and git refuses to check out the same branch in two worktrees at once (HEAD would become ambiguous). Pick a different branch, or switch the main working tree to a different branch before re-running.`
  });
});
var addBranchWorktree = (repoDir, worktreePath, target) => execGit(
  [...NO_CONFIG_LOCK_FLAGS, "worktree", "add", worktreePath, target.branch],
  repoDir
).pipe(
  Effect18.catchAll((e) => {
    if (e.message.includes("invalid reference")) {
      return execGit(
        [
          ...NO_CONFIG_LOCK_FLAGS,
          "worktree",
          "add",
          "-b",
          target.branch,
          worktreePath,
          target.baseBranch ?? "HEAD"
        ],
        repoDir
      );
    }
    return Effect18.fail(e);
  })
);
var addOrReuseBranchWorktree = (repoDir, worktreePath, target) => Effect18.gen(function* () {
  const { branch, worktreesDir } = target;
  const existing = yield* listWorktrees(repoDir);
  const collision = findCollidingWorktree(existing, branch, worktreePath);
  if (collision) {
    return yield* reuseCollidingWorktree(collision, branch, worktreesDir);
  }
  yield* addBranchWorktree(repoDir, worktreePath, target);
  return { path: worktreePath, branch };
});
var addTempBranchWorktree = (repoDir, worktreePath, branch) => execGit(
  [
    ...NO_CONFIG_LOCK_FLAGS,
    "worktree",
    "add",
    "-b",
    branch,
    worktreePath,
    "HEAD"
  ],
  repoDir
).pipe(
  Effect18.catchAll((e) => {
    if (e.message.includes("already checked out") || e.message.includes("already exists")) {
      return Effect18.fail(
        new WorktreeError({
          message: `Branch '${branch}' is already checked out in another worktree. Use a different branch name, or wait for the other run to finish.`
        })
      );
    }
    return Effect18.fail(e);
  })
);
var create = (repoDir, opts) => Effect18.gen(function* () {
  const fs = yield* FileSystem3.FileSystem;
  const worktreesDir = join4(repoDir, ".sandcastle", "worktrees");
  yield* fs.makeDirectory(worktreesDir, { recursive: true }).pipe(Effect18.mapError((e) => new WorktreeError({ message: e.message })));
  const explicitBranch = opts?.branch;
  const hasExplicitBranch = explicitBranch !== void 0 && explicitBranch !== "";
  const branch = hasExplicitBranch ? explicitBranch : opts?.tempBranch ?? generateTempBranchName(opts?.name);
  const worktreePath = join4(worktreesDir, branch.replaceAll("/", "-"));
  if (hasExplicitBranch) {
    return yield* addOrReuseBranchWorktree(repoDir, worktreePath, {
      branch,
      baseBranch: opts?.baseBranch,
      worktreesDir
    });
  }
  yield* addTempBranchWorktree(repoDir, worktreePath, branch);
  return { path: worktreePath, branch };
}).pipe(
  withTimeout(
    WORKTREE_TIMEOUT_MS,
    () => worktreeTimeout(repoDir, "create", "creation")
  )
);
var hasUncommittedChanges = (worktreePath) => execGit(["status", "--porcelain"], worktreePath).pipe(
  Effect18.map((output) => output.trim().length > 0)
);
var remove = (worktreePath) => {
  const repoDir = join4(worktreePath, "..", "..", "..");
  return execGit(["worktree", "remove", "--force", worktreePath], repoDir).pipe(
    Effect18.asVoid
  );
};
var deleteTempBranchIfUnused = (repoDir, branch) => Effect18.gen(function* () {
  const ref = `refs/heads/${branch}`;
  const exists = yield* execGit(
    ["show-ref", "--verify", "--quiet", ref],
    repoDir
  ).pipe(
    Effect18.as(true),
    Effect18.catchAll(() => Effect18.succeed(false))
  );
  if (!exists) {
    return { unmergedCommits: 0 };
  }
  const count = yield* execGit(
    // `--exclude` patterns for `--branches` are matched without `refs/heads/`.
    [
      "rev-list",
      "--count",
      ref,
      "--not",
      `--exclude=${branch}`,
      "--branches"
    ],
    repoDir
  );
  const unmergedCommits = Number.parseInt(count.trim(), 10) || 0;
  if (unmergedCommits > 0) {
    return { unmergedCommits };
  }
  yield* execGit(["branch", "-D", branch], repoDir);
  return { unmergedCommits: 0 };
});
var readEntriesIfPresent = (fs, dir) => fs.readDirectory(dir).pipe(
  Effect18.map((es) => es),
  Effect18.catchSome(
    (e) => e._tag === "SystemError" && e.reason === "NotFound" ? Option4.some(Effect18.succeed(null)) : Option4.none()
  ),
  Effect18.mapError((e) => new WorktreeError({ message: e.message }))
);
var listActiveWorktreePaths = (repoDir) => execGit(["worktree", "list", "--porcelain"], repoDir).pipe(
  Effect18.map(
    (worktreeList) => new Set(
      worktreeList.split("\n").filter((line) => line.startsWith("worktree ")).map((line) => line.slice("worktree ".length).trim())
    )
  )
);
var removeDir = (fs, dir) => fs.remove(dir, { recursive: true, force: true }).pipe(
  Effect18.mapError(
    (e) => new WorktreeError({
      message: `Failed to remove ${dir}: ${e.message}`
    })
  )
);
var pruneStale = (repoDir) => Effect18.gen(function* () {
  const fs = yield* FileSystem3.FileSystem;
  yield* execGit(["worktree", "prune"], repoDir);
  const worktreesDir = join4(repoDir, ".sandcastle", "worktrees");
  const entries = yield* readEntriesIfPresent(fs, worktreesDir);
  if (entries === null) {
    return;
  }
  const realWorktreesDir = yield* fs.realPath(worktreesDir).pipe(Effect18.catchAll(() => Effect18.succeed(worktreesDir)));
  const activeWorktreePaths = yield* listActiveWorktreePaths(repoDir);
  for (const entry of entries) {
    const entryPath = join4(realWorktreesDir, entry);
    const isDir = yield* fs.stat(entryPath).pipe(
      Effect18.map((s) => s.type === "Directory"),
      Effect18.catchAll(() => Effect18.succeed(false))
    );
    if (isDir && isOrphanedWorktreePath(entryPath, activeWorktreePaths)) {
      yield* removeDir(fs, entryPath);
    }
  }
}).pipe(
  withTimeout(
    WORKTREE_TIMEOUT_MS,
    () => worktreeTimeout(repoDir, "prune", "prune")
  )
);

// src/CopyToWorktree.ts
import { execFile as execFile3 } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { mkdir as mkdir2 } from "node:fs/promises";
import { dirname as dirname4, join as join5, sep } from "node:path";
import { Effect as Effect19 } from "effect";
var COPY_TO_WORKTREE_TIMEOUT_MS = 6e4;
var getCopyOnWriteFlags = (platform) => platform === "darwin" ? ["-cR"] : ["-R", "--reflink=auto"];
var createDir = (dir, relativePath) => Effect19.tryPromise({
  try: () => mkdir2(dir, { recursive: true }),
  catch: (e) => {
    const message = e instanceof Error ? e.message : String(e);
    return new CopyToWorktreeError({
      message: `Failed to copy ${relativePath} to worktree: ${message}`,
      path: relativePath,
      stderr: message,
      exitCode: null
    });
  }
});
var copyFailed = (relativePath, error, stderr) => new CopyToWorktreeError({
  message: `Failed to copy ${relativePath} to worktree: ${stderr || error.message}`,
  path: relativePath,
  stderr: stderr || error.message,
  exitCode: typeof error.code === "number" ? error.code : null
});
var copyPath = (copy) => Effect19.async((resume) => {
  const { cowFlags, cpSrc, dest, relativePath } = copy;
  let child;
  let interrupted = false;
  child = execFile3("cp", [...cowFlags, cpSrc, dest], (error) => {
    if (interrupted) {
      return;
    }
    if (!error) {
      resume(Effect19.void);
      return;
    }
    child = execFile3(
      "cp",
      ["-R", cpSrc, dest],
      (fallbackError, _, stderr) => {
        resume(
          fallbackError ? Effect19.fail(copyFailed(relativePath, fallbackError, stderr)) : Effect19.void
        );
      }
    );
  });
  return Effect19.sync(() => {
    interrupted = true;
    child.kill("SIGKILL");
  });
});
var copyToWorktree = (paths, hostRepoDir, worktreePath, timeoutMs) => {
  const effectiveTimeout = timeoutMs ?? COPY_TO_WORKTREE_TIMEOUT_MS;
  return Effect19.gen(function* () {
    const cowFlags = getCopyOnWriteFlags(process.platform);
    for (const relativePath of paths) {
      const src = join5(hostRepoDir, relativePath);
      if (!existsSync(src)) {
        continue;
      }
      const dest = join5(worktreePath, relativePath);
      const isDirectory = statSync(src).isDirectory();
      const dirToCreate = isDirectory ? dest : dirname4(dest);
      const cpSrc = isDirectory ? `${src}${sep}.` : src;
      yield* createDir(dirToCreate, relativePath);
      yield* copyPath({ cowFlags, cpSrc, dest, relativePath });
    }
  }).pipe(
    withTimeout(
      effectiveTimeout,
      () => new CopyToWorktreeTimeoutError({
        message: `Copying files to worktree timed out after ${effectiveTimeout}ms`,
        timeoutMs: effectiveTimeout,
        paths
      })
    )
  );
};

// src/SandboxLifecycle.ts
import { Effect as Effect27 } from "effect";

// src/sandboxSetup.ts
import { Deferred, Duration as Duration3, Effect as Effect20, Runtime as Runtime2, Schedule } from "effect";

// src/hostShell.ts
import { spawn } from "node:child_process";

// src/shutdownRegistry.ts
var teardownCallbacks = /* @__PURE__ */ new Set();
var listenersInstalled = false;
var runTeardowns = () => {
  for (const teardown of teardownCallbacks) {
    try {
      teardown();
    } catch {
    }
  }
};
var handleExit = () => {
  runTeardowns();
};
var handleSignal = () => {
  detachListeners();
  runTeardowns();
  process.exit(1);
};
var attachListeners = () => {
  if (listenersInstalled) {
    return;
  }
  listenersInstalled = true;
  process.on("exit", handleExit);
  process.on("SIGINT", handleSignal);
  process.on("SIGTERM", handleSignal);
};
var detachListeners = () => {
  if (!listenersInstalled) {
    return;
  }
  listenersInstalled = false;
  process.removeListener("exit", handleExit);
  process.removeListener("SIGINT", handleSignal);
  process.removeListener("SIGTERM", handleSignal);
};
var registerShutdown = (teardown) => {
  teardownCallbacks.add(teardown);
  attachListeners();
  let active = true;
  return () => {
    if (!active) {
      return;
    }
    active = false;
    teardownCallbacks.delete(teardown);
    if (teardownCallbacks.size === 0) {
      detachListeners();
    }
  };
};

// src/hostShell.ts
var execHostShell = (command, options) => new Promise((resolve7, reject) => {
  const signals = options.signals.filter(
    (s) => s !== void 0
  );
  const aborted = signals.find((s) => s.aborted);
  if (aborted) {
    reject(abortError(command, aborted));
    return;
  }
  const usesProcessGroup = process.platform !== "win32";
  const child = spawn(command, {
    cwd: options.cwd,
    shell: true,
    detached: usesProcessGroup
  });
  const tree = treeKiller(child, usesProcessGroup);
  const stopListening = onAnyAbort(signals, (signal) => {
    tree.kill();
    reject(abortError(command, signal));
  });
  const unregisterShutdown = registerShutdown(tree.kill);
  const finish = () => {
    tree.markExited();
    stopListening();
    unregisterShutdown();
  };
  const output = collectOutput(child);
  child.on("error", (err) => {
    finish();
    reject(err);
  });
  child.on("close", (code, killSignal) => {
    finish();
    if (code === 0) {
      resolve7({ stdout: output.stdout, stderr: output.stderr });
      return;
    }
    reject(commandFailed(command, output, { code, signal: killSignal }));
  });
});
var treeKiller = (child, usesProcessGroup) => {
  let exited = false;
  const kill = () => {
    if (exited || child.pid === void 0) {
      return;
    }
    try {
      if (usesProcessGroup) {
        process.kill(-child.pid, "SIGKILL");
      } else {
        child.kill("SIGKILL");
      }
    } catch {
    }
  };
  const markExited = () => {
    exited = true;
  };
  return { kill, markExited };
};
var onAnyAbort = (signals, onAbort) => {
  const listeners = signals.map((signal) => {
    const listener = () => {
      onAbort(signal);
    };
    signal.addEventListener("abort", listener);
    return { signal, listener };
  });
  return () => {
    for (const { signal, listener } of listeners) {
      signal.removeEventListener("abort", listener);
    }
  };
};
var collectOutput = (child) => {
  const output = { stdout: "", stderr: "" };
  child.stdout?.setEncoding("utf8").on("data", (d) => {
    output.stdout += d;
  });
  child.stderr?.setEncoding("utf8").on("data", (d) => {
    output.stderr += d;
  });
  return output;
};
var commandFailed = (command, output, exit) => Object.assign(new Error(`Command failed: ${command}
${output.stderr}`), {
  code: exit.code,
  signal: exit.signal,
  stdout: output.stdout,
  stderr: output.stderr
});
var abortError = (command, signal) => Object.assign(
  new Error(`Command aborted: ${command} (${String(signal.reason)})`),
  { name: "AbortError" }
);

// src/sandboxSetup.ts
var HOOK_TIMEOUT_MS = 6e4;
var GIT_SETUP_MAX_RETRIES = 2;
var GIT_SETUP_RETRY_DELAY_MS = 250;
var TRANSIENT_EXEC_EXIT_CODES = /* @__PURE__ */ new Set([126, 137]);
var isTransientExecError = (err) => err._tag === "ExecError" && err.exitCode !== void 0 && TRANSIENT_EXEC_EXIT_CODES.has(err.exitCode);
var execOk = (sandbox, command, options) => Effect20.flatMap(
  sandbox.exec(command, options),
  (result2) => result2.exitCode === 0 ? Effect20.succeed(result2) : Effect20.fail(
    new ExecError({
      command,
      exitCode: result2.exitCode,
      message: `Command failed (exit ${result2.exitCode}): ${command}
${result2.stderr}`
    })
  )
);
var execOkWithGitTimeout = (target, command, options) => execOk(target.sandbox, command, options).pipe(
  withTimeout(
    target.timeoutMs,
    () => new GitSetupTimeoutError({
      message: `Git command timed out after ${target.timeoutMs}ms: ${command}`,
      timeoutMs: target.timeoutMs,
      command
    })
  ),
  // Each attempt is bounded by its own timeout (above); retry only transient
  // exec races, so a genuine git error or a hung exec still fails fast.
  Effect20.retry({
    while: isTransientExecError,
    times: GIT_SETUP_MAX_RETRIES,
    schedule: Schedule.spaced(Duration3.millis(GIT_SETUP_RETRY_DELAY_MS))
  })
);
var escapeDoubleQuotes = (value) => value.replaceAll('"', String.raw`\"`);
var setUpSandboxGit = (setup) => Effect20.gen(function* () {
  const target = {
    sandbox: setup.sandbox,
    timeoutMs: setup.gitSetupTimeoutMs
  };
  const { name, email } = setup.identity;
  yield* execOkWithGitTimeout(
    target,
    `git config --global --add safe.directory "${setup.sandboxRepoDir}"`
  );
  if (name) {
    yield* execOkWithGitTimeout(
      target,
      `git config --global user.name "${escapeDoubleQuotes(name)}"`
    );
  }
  if (email) {
    yield* execOkWithGitTimeout(
      target,
      `git config --global user.email "${escapeDoubleQuotes(email)}"`
    );
  }
  const head = yield* execOkWithGitTimeout(
    target,
    "git rev-parse --abbrev-ref HEAD",
    { cwd: setup.sandboxRepoDir }
  );
  return head.stdout.trim();
});
var runHostHook = (hook, cwd2, signal) => {
  const timeout = hook.timeoutMs ?? HOOK_TIMEOUT_MS;
  return Effect20.tryPromise({
    try: (effectSignal) => execHostShell(hook.command, {
      cwd: cwd2,
      signals: [signal, effectSignal]
    }),
    catch: (err) => new ExecError({
      command: hook.command,
      message: `Host hook failed: ${hook.command}
${err instanceof Error ? err.message : String(err)}`
    })
  }).pipe(
    withTimeout(
      timeout,
      () => new HookTimeoutError({
        message: `Host hook '${hook.command}' timed out after ${timeout}ms`,
        timeoutMs: timeout,
        command: hook.command
      })
    )
  );
};
var abortError2 = (signal) => new ExecError({
  command: "abort",
  message: `Aborted: ${signal.reason}`
});
var raceAbort = (signal) => Effect20.gen(function* () {
  const aborted = yield* Deferred.make();
  if (signal.aborted) {
    yield* Deferred.fail(aborted, abortError2(signal));
    return { aborted };
  }
  const runFork = Runtime2.runFork(yield* Effect20.runtime());
  const onAbort = () => {
    runFork(Deferred.fail(aborted, abortError2(signal)));
  };
  signal.addEventListener("abort", onAbort, { once: true });
  return {
    aborted,
    cleanup: () => {
      signal.removeEventListener("abort", onAbort);
    }
  };
});
var runSandboxHook = (hook, target) => {
  const timeout = hook.timeoutMs ?? HOOK_TIMEOUT_MS;
  return Effect20.raceFirst(
    execOk(target.sandbox, hook.command, {
      cwd: target.sandboxRepoDir,
      sudo: hook.sudo
    }).pipe(
      withTimeout(
        timeout,
        () => new HookTimeoutError({
          message: `Hook '${hook.command}' timed out after ${timeout}ms`,
          timeoutMs: timeout,
          command: hook.command
        })
      )
    ),
    Deferred.await(target.aborted)
  );
};
var runOnSandboxReadyHooks = (hooks) => Effect20.gen(function* () {
  const { aborted, cleanup } = yield* raceAbort(hooks.signal);
  const target = {
    sandbox: hooks.sandbox,
    sandboxRepoDir: hooks.sandboxRepoDir,
    aborted
  };
  const all = [
    ...hooks.sandboxHooks.map((hook) => runSandboxHook(hook, target)),
    ...hooks.hostHooks.map(
      (hook) => runHostHook(hook, hooks.hostWorktreePath, hooks.signal)
    )
  ];
  yield* (all.length > 0 ? Effect20.all(all, { concurrency: "unbounded" }) : Effect20.void).pipe(Effect20.ensuring(Effect20.sync(() => cleanup?.())));
});

// src/JjSandboxLifecycle.ts
import { Effect as Effect21 } from "effect";
var mapJjError = (effect) => effect.pipe(
  Effect21.mapError((error) => new WorktreeError({ message: error.message }))
);
var finishHead = ({
  options: _options,
  manager,
  result: result2,
  path: path2
}) => Effect21.gen(function* () {
  const changes = yield* mapJjError(manager.getChanges("@", path2));
  return {
    result: result2,
    branch: "@",
    commits: [],
    changes,
    hasConflicts: changes.some((change) => change.conflict)
  };
});
var finishBookmark = (request) => Effect21.gen(function* () {
  const { options, manager, result: result2, workspaceName, branch } = request;
  const workspace = {
    path: request.path,
    name: workspaceName,
    baseRev: request.baseHead
  };
  yield* mapJjError(manager.bookmark(options.hostRepoDir, workspace, branch));
  const changes = yield* mapJjError(
    manager.getChanges(`${workspaceName}@`, options.hostRepoDir, {
      workspaceName
    })
  );
  yield* mapJjError(manager.forgetWorkspace(options.hostRepoDir, workspace));
  return {
    result: result2,
    branch,
    commits: [],
    changes,
    bookmark: branch,
    workspaceName,
    hasConflicts: changes.some((change) => change.conflict)
  };
});
var finishIntegration = (request) => Effect21.gen(function* () {
  const { options, manager, result: result2, workspaceName } = request;
  const workspace = {
    path: request.path,
    name: workspaceName,
    baseRev: request.baseHead
  };
  const integrated = yield* mapJjError(
    manager.integrate(options.hostRepoDir, workspace, {
      mode: options.jjStrategy
    })
  );
  yield* mapJjError(manager.forgetWorkspace(options.hostRepoDir, workspace));
  return {
    result: result2,
    branch: "@",
    commits: [],
    changes: integrated.sourceChange ? [integrated.sourceChange, integrated.change] : [integrated.change],
    workspaceName,
    hasConflicts: integrated.hasConflicts
  };
});
var finishJj = (request) => {
  const strategy = request.options.branchStrategy ?? { type: "head" };
  if (strategy.type === "head" || request.workspaceName === void 0) {
    return finishHead(request);
  }
  const named2 = { ...request, workspaceName: request.workspaceName };
  return strategy.type === "branch" ? finishBookmark({ ...named2, branch: strategy.branch }) : finishIntegration(named2);
};
var withJjLifecycle = (options, sandbox, work) => Effect21.gen(function* () {
  const manager = yield* JjWorkspaceManager;
  const path2 = options.hostWorktreePath ?? options.hostRepoDir;
  const strategy = options.branchStrategy ?? { type: "head" };
  const workspaceName = strategy.type === "head" ? void 0 : path2.split(/[\\/]/u).at(-1);
  yield* runOnSandboxReadyHooks({
    sandbox,
    sandboxRepoDir: options.sandboxRepoDir,
    hostWorktreePath: path2,
    signal: options.signal ?? new AbortController().signal,
    sandboxHooks: options.hooks?.sandbox?.onSandboxReady ?? [],
    hostHooks: options.hooks?.host?.onSandboxReady ?? []
  });
  const baseHead = (yield* mapJjError(manager.validate(path2))).commitId;
  const result2 = yield* work({
    sandbox,
    sandboxRepoDir: options.sandboxRepoDir,
    baseHead
  });
  yield* mapJjError(manager.snapshotWorkspace(path2));
  return yield* finishJj({
    options,
    manager,
    workspaceName,
    path: path2,
    baseHead,
    result: result2
  });
}).pipe(
  Effect21.provideService(
    JjWorkspaceManager,
    jjWorkspaceManagerService(options.jjCommandRunner)
  )
);

// src/GitSandboxLifecycle.ts
import { Effect as Effect26 } from "effect";

// src/lifecycleHostGit.ts
import { Effect as Effect22 } from "effect";
var readHostCurrentBranch = (options) => options.branch !== void 0 && options.branch !== "" ? Effect22.succeed(null) : hostGit(["rev-parse", "--abbrev-ref", "HEAD"], options.hostRepoDir).pipe(
  Effect22.map((stdout) => stdout.trim()),
  Effect22.orDie
);
var readHostIdentity = (hostRepoDir) => {
  const readIdentity = (key) => hostGit(["config", key], hostRepoDir).pipe(
    Effect22.map((stdout) => stdout.trim()),
    Effect22.orElseSucceed(() => "")
  );
  return Effect22.all([readIdentity("user.name"), readIdentity("user.email")], {
    concurrency: "unbounded"
  }).pipe(Effect22.map(([name, email]) => ({ name, email })));
};
var collectCommits = (range, hostRepoDir) => hostGit(["rev-list", ...range, "--reverse"], hostRepoDir).pipe(
  Effect22.map((stdout) => {
    const lines = stdout.trim();
    return lines === "" ? [] : lines.split("\n").map((sha) => ({ sha }));
  }),
  Effect22.orElseSucceed(() => [])
);
var mergeToHost = (sourceBranch, targetBranch, hostRepoDir) => (
  // `--`: the branch name comes from the sandbox.
  hostGit(["merge", "--", sourceBranch], hostRepoDir).pipe(
    Effect22.asVoid,
    Effect22.catchAll(
      (e) => Effect22.gen(function* () {
        const gitOutput = [e.stdout, e.stderr].map((s) => s.trim()).filter((s) => s !== "").join("\n");
        const mergeStarted = yield* hostGit(
          ["rev-parse", "-q", "--verify", "MERGE_HEAD"],
          hostRepoDir
        ).pipe(
          Effect22.as(true),
          Effect22.orElseSucceed(() => false)
        );
        if (mergeStarted) {
          yield* hostGit(["merge", "--abort"], hostRepoDir).pipe(Effect22.ignore);
        }
        return yield* new SyncError({
          message: `Merge of '${sourceBranch}' onto '${targetBranch}' failed${mergeStarted ? " and was aborted" : ""}, so '${targetBranch}' is unchanged.${gitOutput === "" ? " " : `
git merge said:
${gitOutput}
`}The temporary branch '${sourceBranch}' has been preserved. To retry: git merge ${sourceBranch} (resolve any conflicts and commit), then clean up: git branch -D ${sourceBranch}`
        });
      })
    )
  )
);
var collectCommitsLogged = (range, hostRepoDir, timeoutMs) => Effect22.gen(function* () {
  const display = yield* Display;
  return yield* display.taskLog(
    "Collecting commits",
    () => collectCommits([range], hostRepoDir).pipe(
      withTimeout(
        timeoutMs,
        () => new CommitCollectionTimeoutError({
          message: `Commit collection timed out after ${timeoutMs}ms`,
          timeoutMs
        })
      )
    )
  );
});
var mergeToHostWithTimeout = (merge) => mergeToHost(merge.tempBranch, merge.hostBranch, merge.hostRepoDir).pipe(
  withTimeout(
    merge.mergeToHostTimeoutMs,
    () => new MergeToHostTimeoutError({
      message: `Merge of '${merge.tempBranch}' to '${merge.hostBranch}' timed out after ${merge.mergeToHostTimeoutMs}ms`,
      timeoutMs: merge.mergeToHostTimeoutMs,
      sourceBranch: merge.tempBranch,
      targetBranch: merge.hostBranch
    })
  )
);
var mergeTempBranch = (merge) => Effect22.gen(function* () {
  const display = yield* Display;
  if (!merge.keepSourceBranch) {
    yield* execOk(merge.sandbox, "git checkout --detach", {
      cwd: merge.sandboxRepoDir
    });
  }
  if (merge.hasNewCommits) {
    yield* display.taskLog(
      `Merging to ${merge.hostBranch}`,
      () => mergeToHostWithTimeout(merge)
    );
  }
  if (!merge.keepSourceBranch) {
    yield* hostGit(
      ["branch", "-D", "--", merge.tempBranch],
      merge.hostRepoDir
    ).pipe(Effect22.ignore);
  }
});

// src/syncOut.ts
import { existsSync as existsSync2 } from "node:fs";
import {
  mkdir as mkdir3,
  readdir,
  readFile as readFile3,
  rm as rm2,
  stat as stat2,
  writeFile
} from "node:fs/promises";
import { basename as basename3, dirname as dirname5, join as join7, relative as relative3 } from "node:path";
import { Console as Console2, DateTime as DateTime3, Effect as Effect25 } from "effect";

// src/RecoveryMessage.ts
var stepsWithChanges = (input) => {
  const steps = [
    { key: "commits", label: "committed changes", has: input.hasCommits },
    { key: "diff", label: "uncommitted changes", has: input.hasDiff },
    { key: "untracked", label: "untracked files", has: input.hasUntracked }
  ];
  return steps.filter((step) => step.has);
};
var gitAmResolution = (remaining) => [
  "Resolve conflicts, then continue with:",
  `  git am --continue`,
  ...remaining.length > 0 ? [
    "",
    "After all commits are applied, run the remaining steps:",
    formatCommandBlock(remaining)
  ] : []
];
var applyResolution = (remaining) => remaining.length > 0 ? ["Run the remaining steps:", formatCommandBlock(remaining)] : [];
var buildRecoveryMessage = (input) => {
  const { patchDir, failedStep, branch } = input;
  const hasBranch = branch !== void 0 && branch !== "";
  const cmdPatchDir = hasBranch ? `../../${patchDir}` : patchDir;
  const steps = stepsWithChanges(input);
  const failedIndex = steps.findIndex((s) => s.key === failedStep);
  const failedStepInfo = steps[failedIndex];
  if (failedStepInfo === void 0) {
    throw new Error(
      `Recovery step "${failedStep}" failed, but it had no changes to apply.`
    );
  }
  const preamble = hasBranch ? [
    "Set up worktree, then resolve:",
    formatCommandBlock([
      `git worktree add .sandcastle/worktree ${branch}`,
      `cd .sandcastle/worktree`
    ]),
    ""
  ] : [];
  const resolution = failedStep === "commits" ? gitAmResolution(
    buildRemainingCommands(cmdPatchDir, steps.slice(failedIndex + 1))
  ) : applyResolution(
    buildRemainingCommands(cmdPatchDir, steps.slice(failedIndex))
  );
  return [
    `Patch application failed at step ${failedIndex + 1} (${failedStepInfo.label}).`,
    "",
    ...preamble,
    ...resolution
  ].join("\n");
};
var buildRemainingCommands = (patchDir, steps) => {
  const commands = [];
  for (const step of steps) {
    if (!step.has) {
      continue;
    }
    if (step.key === "commits") {
      commands.push(`git am --3way ${patchDir}/*.patch`);
    } else if (step.key === "diff") {
      commands.push(`git apply ${patchDir}/changes.patch`);
    } else if (step.key === "untracked") {
      commands.push(`cp -r ${patchDir}/untracked/* .`);
    }
  }
  return commands;
};
var formatCommandBlock = (commands) => {
  if (commands.length === 1) {
    return `  ${commands[0]}`;
  }
  return commands.map((cmd, i) => i < commands.length - 1 ? `  ${cmd} && \\` : `  ${cmd}`).join("\n");
};

// src/syncOutPaths.ts
import { lstat as lstat2, readlink, realpath as realpath3 } from "node:fs";
import { isAbsolute as isAbsolute2, join as join6, relative as relative2, sep as sep2 } from "node:path";
import { Effect as Effect24, Option as Option6 } from "effect";

// src/syncOutRefusal.ts
import { posix, win32 } from "node:path";
var refusal2 = (path2, reason) => new SyncOutPathError({
  message: `Refusing to sync ${JSON.stringify(path2)} out of the sandbox: ${reason}`,
  path: path2
});
var isGitSegment = (segment) => segment.toLowerCase().replace(/[. ]+$/u, "") === ".git";
var isAbsoluteAnywhere = (p) => posix.isAbsolute(p) || win32.isAbsolute(p) || /^[a-z]:/iu.test(p);

// src/syncOutPatchSymlinks.ts
import { readFile as readFile2 } from "node:fs";
import { posix as posix2 } from "node:path";
import { Effect as Effect23, Option as Option5 } from "effect";

// src/patchFileChanges.ts
var newChange = () => ({
  symlink: false,
  modeOnly: false,
  binary: false,
  deleted: false,
  path: void 0,
  oldPath: void 0,
  from: void 0,
  inHunk: false,
  newLines: []
});
var C_ESCAPES = {
  a: "\x07",
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "	",
  v: "\v"
};
var unquote = (raw) => {
  if (raw.length < 2 || !raw.startsWith('"') || !raw.endsWith('"')) {
    return raw;
  }
  const latin1 = raw.slice(1, -1).replaceAll(
    /\\(?<escaped>[0-7]{3}|.)/gu,
    (_match, escaped) => /^[0-7]{3}$/u.test(escaped) ? String.fromCodePoint(Number.parseInt(escaped, 8)) : C_ESCAPES[escaped] ?? escaped
  );
  return Buffer.from(latin1, "latin1").toString("utf8");
};
var stripPrefix = (raw) => {
  const path2 = unquote(raw.trim());
  const slash = path2.indexOf("/");
  return slash === -1 ? path2 : path2.slice(slash + 1);
};
var named = (match) => match.groups?.["p"] ?? "";
var HEADER_RULES = [
  [
    /^new file mode 120000$/u,
    (c) => {
      c.symlink = true;
    }
  ],
  [
    /^new mode 120000$/u,
    (c) => {
      c.symlink = true;
      c.modeOnly = true;
    }
  ],
  [
    /^index [0-9a-f]+\.\.[0-9a-f]+ 120000$/u,
    (c) => {
      c.symlink = true;
    }
  ],
  [
    /^deleted file mode /u,
    (c) => {
      c.deleted = true;
    }
  ],
  [
    /^\+\+\+ (?<p>.*)$/u,
    (c, m) => {
      const raw = named(m);
      if (raw.trim() === "/dev/null") {
        c.deleted = true;
      } else {
        c.path = stripPrefix(raw);
      }
    }
  ],
  [
    /^--- (?<p>.*)$/u,
    (c, m) => {
      const raw = named(m);
      c.oldPath = raw.trim() === "/dev/null" ? void 0 : stripPrefix(raw);
    }
  ],
  [
    /^(?:rename|copy) to (?<p>.*)$/u,
    (c, m) => {
      c.path = unquote(named(m));
    }
  ],
  [
    /^(?:rename|copy) from (?<p>.*)$/u,
    (c, m) => {
      c.from = unquote(named(m));
    }
  ],
  [
    /^(?:GIT binary patch$|Binary files )/u,
    (c) => {
      c.binary = true;
    }
  ],
  [
    /^@@/u,
    (c) => {
      c.inHunk = true;
      c.modeOnly = false;
    }
  ]
];
var applyHeaderLine = (change, line) => {
  for (const [pattern, apply] of HEADER_RULES) {
    const match = pattern.exec(line);
    if (match !== null) {
      apply(change, match);
      return;
    }
  }
};
var applyHunkLine = (change, line) => {
  if (/^[+ ]/u.test(line)) {
    change.newLines.push(line.slice(1));
  }
  return /^(?:[+\- \\]|@@)/u.test(line);
};
var parsePatch = (patch) => {
  const changes = [];
  let current;
  for (const raw of patch.split("\n")) {
    const line = raw.replace(/\r$/u, "");
    if (line.startsWith("diff --git ")) {
      current = newChange();
      changes.push(current);
    } else if (current !== void 0) {
      const stillInHunk = current.inHunk && applyHunkLine(current, line);
      if (!stillInHunk) {
        current.inHunk = false;
        applyHeaderLine(current, line);
      }
    }
  }
  return changes;
};

// src/syncOutPatchSymlinks.ts
var checkSymlinkTarget = (linkPath, target) => {
  if (target === "" || target.includes("\0")) {
    return Effect23.fail(refusal2(linkPath, "it is a symlink with no target"));
  }
  if (isAbsoluteAnywhere(target)) {
    return Effect23.fail(refusal2(linkPath, `it is a symlink to ${target}`));
  }
  const resolved = posix2.normalize(
    posix2.join(posix2.dirname(linkPath), target.replaceAll("\\", "/"))
  );
  if (resolved === ".." || resolved.startsWith("../")) {
    return Effect23.fail(
      refusal2(linkPath, `it is a symlink to ${target}, outside the worktree`)
    );
  }
  return resolved.split("/").some((segment) => isGitSegment(segment)) ? Effect23.fail(refusal2(linkPath, `it is a symlink to ${target}, in .git`)) : Effect23.void;
};
var targetOf = (change, symlinkAt) => {
  if (change.newLines.length > 0) {
    return Effect23.succeed(
      change.newLines.length === 1 ? Option5.fromNullable(change.newLines[0]) : Option5.none()
    );
  }
  return change.from === void 0 ? Effect23.succeed(Option5.none()) : symlinkAt(change.from);
};
var checkChange = (change, path2, symlinkAt) => Effect23.gen(function* () {
  const keepsType = !change.symlink && change.newLines.length === 0;
  if (!change.symlink && !(keepsType && change.from !== void 0)) {
    return Option5.none();
  }
  if (change.binary || change.modeOnly) {
    return yield* refusal2(path2, "a symlink whose target can't be checked");
  }
  const target = yield* targetOf(change, symlinkAt);
  if (Option5.isNone(target)) {
    return change.symlink ? yield* refusal2(path2, "a symlink whose target can't be checked") : Option5.none();
  }
  yield* checkSymlinkTarget(path2, target.value);
  return target;
});
var checkPatchSymlinks = (patches, hostSymlinkAt2) => Effect23.gen(function* () {
  const made = /* @__PURE__ */ new Map();
  const symlinkAt = (relPath) => Option5.match(Option5.fromNullable(made.get(relPath)), {
    onNone: () => hostSymlinkAt2(relPath),
    onSome: (known) => Effect23.succeed(known)
  });
  for (const change of patches.flatMap((patch) => parsePatch(patch))) {
    const path2 = change.deleted ? change.path ?? change.oldPath : change.path;
    if (path2 === void 0) {
      if (change.symlink) {
        return yield* refusal2("(unknown)", "a symlink with no path");
      }
      continue;
    }
    made.set(
      path2,
      change.deleted ? Option5.none() : yield* checkChange(change, path2, symlinkAt)
    );
  }
});
var checkPatchFileSymlinks = (paths, hostSymlinkAt2) => Effect23.gen(function* () {
  const patches = yield* Effect23.all(
    paths.map(
      (path2) => Effect23.async((resume) => {
        readFile2(path2, "utf8", (error, text2) => {
          resume(
            error === null ? Effect23.succeed(text2) : Effect23.fail(refusal2(path2, "the patch can't be read"))
          );
        });
      })
    )
  );
  yield* checkPatchSymlinks(patches, hostSymlinkAt2);
});

// src/syncOutPaths.ts
var splitSegments = (path2) => path2.split(/[\\/]/u).filter((segment) => segment !== "" && segment !== ".");
var relativePathProblem = (path2, segments) => {
  if (path2.includes("\0")) {
    return "it contains a NUL byte";
  }
  if (isAbsoluteAnywhere(path2)) {
    return "it is an absolute path";
  }
  if (segments.includes("..")) {
    return "it has a '..' segment";
  }
  if (segments.some((segment) => isGitSegment(segment))) {
    return "it is inside .git";
  }
  return segments.length === 0 ? "it is empty" : void 0;
};
var checkRelativePath = (path2) => {
  const segments = splitSegments(path2);
  const problem = relativePathProblem(path2, segments);
  return problem === void 0 ? Effect24.succeed(segments) : Effect24.fail(refusal2(path2, problem));
};
var checkPatchName = (name) => /[\\/\0]/u.test(name) || name === "." || name === ".." || name === "" ? Effect24.fail(refusal2(name, "a patch name must be a single file name")) : Effect24.succeed(name);
var attempt2 = (call) => Effect24.async((resume) => {
  call((error, value) => {
    resume(
      Effect24.succeed(error === null ? Option6.some(value) : Option6.none())
    );
  });
});
var lstatOf = (p) => attempt2((done) => {
  lstat2(p, done);
});
var realPathOf = (p) => attempt2((done) => {
  realpath3(p, done);
});
var readLinkOf = (p) => attempt2((done) => {
  readlink(p, done);
});
var realRootOf = (dir) => realPathOf(dir).pipe(
  Effect24.flatMap(
    (real) => Option6.isSome(real) ? Effect24.succeed(real.value) : Effect24.fail(refusal2(dir, "the host worktree can't be resolved"))
  )
);
var deepestExisting = (root, segments) => Effect24.gen(function* () {
  for (let depth = segments.length; depth > 0; depth--) {
    const candidate = join6(root, ...segments.slice(0, depth));
    if (Option6.isSome(yield* lstatOf(candidate))) {
      return Option6.some(candidate);
    }
  }
  return Option6.none();
});
var isOutside = (rel) => rel === ".." || rel.startsWith(`..${sep2}`) || isAbsolute2(rel);
var checkResolvesInside = (realRoot, relPath, existing) => Effect24.gen(function* () {
  const real = yield* realPathOf(existing);
  if (Option6.isNone(real)) {
    return yield* refusal2(relPath, `${existing} is a symlink to nowhere`);
  }
  const rel = relative2(realRoot, real.value);
  if (isOutside(rel)) {
    return yield* refusal2(relPath, `${existing} leads outside the worktree`);
  }
  if (splitSegments(rel).some((segment) => isGitSegment(segment))) {
    return yield* refusal2(relPath, `${existing} leads inside .git`);
  }
});
var resolveHostDestination = (realRoot, relPath) => Effect24.gen(function* () {
  const segments = yield* checkRelativePath(relPath);
  const existing = yield* deepestExisting(realRoot, segments);
  if (Option6.isSome(existing)) {
    yield* checkResolvesInside(realRoot, relPath, existing.value);
  }
  return join6(realRoot, ...segments);
});
var checkStagedFile = (staged, relPath) => lstatOf(staged).pipe(
  Effect24.flatMap(
    (stat4) => Option6.isSome(stat4) && stat4.value.isFile() ? Effect24.void : Effect24.fail(refusal2(relPath, "it is not a regular file"))
  )
);
var hostSymlinkAt = (realRoot) => (relPath) => Effect24.gen(function* () {
  const p = join6(realRoot, ...splitSegments(relPath));
  const stat4 = yield* lstatOf(p);
  return Option6.isSome(stat4) && stat4.value.isSymbolicLink() ? yield* readLinkOf(p) : Option6.none();
});

// src/syncOut.ts
var SYNC_BASE_REF = "refs/sandcastle/sync-base";
var execHostGit = (args, cwd2) => hostGit(args, cwd2).pipe(
  Effect25.mapError(
    (e) => new SyncError({
      message: `Host command failed: git ${args.join(" ")}
${e.message}`
    })
  )
);
var execOk2 = (handle, command, options) => Effect25.tryPromise({
  try: () => handle.exec(command, options),
  catch: (e) => new SyncError({
    message: `Sandbox exec failed: ${command}
${e instanceof Error ? e.message : String(e)}`
  })
}).pipe(
  Effect25.flatMap(
    (result2) => result2.exitCode === 0 ? Effect25.succeed(result2) : Effect25.fail(
      new SyncError({
        message: `Sandbox command failed (exit ${result2.exitCode}): ${command}
${result2.stderr}`
      })
    )
  )
);
var execSandbox = (handle, command, options) => Effect25.tryPromise({
  try: () => handle.exec(command, options),
  catch: (e) => new SyncError({
    message: `Sandbox exec failed: ${command}
${e instanceof Error ? e.message : String(e)}`
  })
});
var isEmptyPatch = (patchPath) => Effect25.tryPromise({
  try: async () => {
    const info = await stat2(patchPath);
    if (info.size === 0) {
      return true;
    }
    const content = await readFile3(patchPath, "utf8");
    return !content.includes("diff --git");
  },
  catch: (e) => new SyncError({
    message: `Failed to check patch ${patchPath}: ${e instanceof Error ? e.message : String(e)}`
  })
});
var removePatchDir = (hostRepoDir, patchDir) => Effect25.tryPromise({
  try: async () => {
    await rm2(patchDir, { recursive: true, force: true });
    const patchesRoot = join7(hostRepoDir, ".sandcastle", "patches");
    try {
      const remaining = await readdir(patchesRoot);
      if (remaining.length === 0) {
        await rm2(patchesRoot, {
          recursive: true,
          force: true
        });
      }
    } catch {
    }
  },
  catch: () => new SyncError({ message: "Failed to clean up patch directory" })
});
var pad2 = (n) => String(n).padStart(2, "0");
var createPatchDir = (hostRepoDir) => DateTime3.now.pipe(
  // Local time, as the directory name has always used.
  Effect25.map(
    (now2) => DateTime3.toParts(DateTime3.setZone(now2, DateTime3.zoneMakeLocal()))
  ),
  Effect25.flatMap(
    (now2) => Effect25.tryPromise({
      try: async () => {
        const base = `${now2.year}${pad2(now2.month)}${pad2(now2.day)}-${pad2(now2.hours)}${pad2(now2.minutes)}${pad2(now2.seconds)}`;
        const patchesRoot = join7(hostRepoDir, ".sandcastle", "patches");
        await mkdir3(patchesRoot, { recursive: true });
        let dirName = base;
        let counter = 0;
        while (existsSync2(join7(patchesRoot, dirName))) {
          counter++;
          dirName = `${base}-${counter}`;
        }
        const patchDir = join7(patchesRoot, dirName);
        await mkdir3(patchDir, { recursive: true });
        return patchDir;
      },
      catch: (e) => new SyncError({
        message: `Failed to create patch directory: ${e instanceof Error ? e.message : String(e)}`
      })
    })
  )
);
var countCommitsToSync = (sandbox, cwd2, hostHead) => Effect25.gen(function* () {
  const baseResult = yield* sandbox.exec(`git rev-parse --verify --quiet ${SYNC_BASE_REF}`, { cwd: cwd2 }).pipe(
    Effect25.catchAll(
      () => Effect25.succeed({
        stdout: "",
        stderr: "",
        exitCode: 1
      })
    )
  );
  const base = baseResult.exitCode === 0 && baseResult.stdout.trim().length > 0 ? baseResult.stdout.trim() : hostHead;
  const countResult = yield* sandbox.exec(`git rev-list "${base}..HEAD" --count`, { cwd: cwd2 }).pipe(
    Effect25.catchAll(
      () => Effect25.succeed({
        stdout: "0",
        stderr: "",
        exitCode: 1
      })
    )
  );
  if (countResult.exitCode !== 0) {
    return 0;
  }
  const parsed = Number.parseInt(countResult.stdout.trim(), 10);
  return Number.isNaN(parsed) ? 0 : parsed;
});
var readSyncBase = (handle, hostHead) => execSandbox(handle, `git rev-parse --verify --quiet ${SYNC_BASE_REF}`, {
  cwd: handle.worktreePath
}).pipe(
  Effect25.map(
    (result2) => result2.exitCode === 0 && result2.stdout.trim().length > 0 ? result2.stdout.trim() : hostHead
  )
);
var listUntracked = (handle) => execSandbox(handle, "git ls-files --others --exclude-standard", {
  cwd: handle.worktreePath
}).pipe(
  Effect25.map(
    (result2) => result2.exitCode === 0 && result2.stdout.trim().length > 0 ? result2.stdout.trim().split("\n").filter((f) => f.length > 0) : []
  )
);
var inspectSandbox = (hostRepoDir, handle) => Effect25.gen(function* () {
  const hostHead = (yield* execHostGit(
    ["rev-parse", "HEAD"],
    hostRepoDir
  )).trim();
  const sandboxHead = (yield* execOk2(handle, "git rev-parse HEAD", {
    cwd: handle.worktreePath
  })).stdout.trim();
  const base = yield* readSyncBase(handle, hostHead);
  const diffResult = yield* execSandbox(handle, "git diff HEAD", {
    cwd: handle.worktreePath
  });
  const untrackedFiles = yield* listUntracked(handle);
  return {
    base,
    sandboxHead,
    hasCommits: base !== sandboxHead,
    hasDiff: diffResult.exitCode === 0 && diffResult.stdout.trim().length > 0,
    diff: diffResult.stdout,
    hasUntracked: untrackedFiles.length > 0,
    untrackedFiles
  };
});
var diffPathOf = (run2) => join7(run2.patchDir, "changes.patch");
var stagedUntrackedPath = (run2, i) => join7(run2.untrackedDir, ...run2.untrackedSegments[i] ?? []);
var saveCommitPatches = (run2) => Effect25.gen(function* () {
  const { handle } = run2;
  const mkTempResult = yield* execOk2(
    handle,
    "mktemp -d -t sandcastle-patches-XXXXXX"
  );
  const sandboxPatchDir = mkTempResult.stdout.trim();
  const nonEmptyPatches = [];
  try {
    yield* execOk2(
      handle,
      `git format-patch "${run2.changes.base}..HEAD" -o "${sandboxPatchDir}"`,
      { cwd: handle.worktreePath }
    );
    const lsResult = yield* execOk2(handle, `ls -1 "${sandboxPatchDir}"`);
    const patchNames = lsResult.stdout.trim().split("\n").filter((name) => name.length > 0);
    for (const patchName of patchNames) {
      yield* checkPatchName(patchName);
      const sandboxPatchPath = `${sandboxPatchDir}/${patchName}`;
      const hostPatchPath = join7(run2.patchDir, patchName);
      yield* Effect25.tryPromise({
        try: () => handle.copyFileOut(sandboxPatchPath, hostPatchPath),
        catch: (e) => new SyncError({
          message: `Failed to copy patch ${patchName}: ${e instanceof Error ? e.message : String(e)}`
        })
      });
      if (!(yield* isEmptyPatch(hostPatchPath))) {
        nonEmptyPatches.push(hostPatchPath);
      }
    }
  } finally {
    yield* execSandbox(handle, `rm -rf "${sandboxPatchDir}"`);
  }
  return nonEmptyPatches;
});
var saveDiff = (run2) => Effect25.tryPromise({
  try: () => writeFile(diffPathOf(run2), run2.changes.diff),
  catch: (e) => new SyncError({
    message: `Failed to write diff patch: ${e instanceof Error ? e.message : String(e)}`
  })
});
var saveUntracked = (run2) => Effect25.gen(function* () {
  for (const [i, relPath] of run2.changes.untrackedFiles.entries()) {
    const sandboxFilePath = `${run2.handle.worktreePath}/${relPath}`;
    const hostFilePath = stagedUntrackedPath(run2, i);
    yield* Effect25.tryPromise({
      try: async () => {
        await mkdir3(dirname5(hostFilePath), { recursive: true });
        await run2.handle.copyFileOut(sandboxFilePath, hostFilePath);
      },
      catch: (e) => new SyncError({
        message: `Failed to save untracked file ${relPath}: ${e instanceof Error ? e.message : String(e)}`
      })
    });
  }
});
var checkUntrackedDestinations = (run2) => Effect25.all(
  run2.changes.untrackedFiles.map(
    (relPath, i) => checkStagedFile(stagedUntrackedPath(run2, i), relPath).pipe(
      Effect25.andThen(() => resolveHostDestination(run2.realRoot, relPath))
    )
  )
);
var copyUntrackedToHost = (run2, destinations) => Effect25.tryPromise({
  try: async () => {
    for (const [i, destPath] of destinations.entries()) {
      const srcPath = stagedUntrackedPath(run2, i);
      await mkdir3(dirname5(destPath), { recursive: true });
      const content = await readFile3(srcPath);
      await writeFile(destPath, content);
    }
  },
  catch: (e) => new SyncError({
    message: `Failed to copy untracked files: ${e instanceof Error ? e.message : String(e)}`
  })
});
var failed = (effect) => Effect25.either(effect).pipe(Effect25.map((result2) => result2._tag === "Left"));
var applySaved = (run2, nonEmptyPatches) => Effect25.gen(function* () {
  const { hostRepoDir, changes } = run2;
  if (nonEmptyPatches.length > 0) {
    yield* Effect25.either(execHostGit(["am", "--abort"], hostRepoDir));
    if (yield* failed(
      execHostGit(["am", "--3way", ...nonEmptyPatches], hostRepoDir)
    )) {
      return "commits";
    }
  }
  if (changes.hasDiff && (yield* failed(execHostGit(["apply", diffPathOf(run2)], hostRepoDir)))) {
    return "diff";
  }
  if (changes.hasUntracked) {
    const destinations = yield* checkUntrackedDestinations(run2);
    if (yield* failed(copyUntrackedToHost(run2, destinations))) {
      return "untracked";
    }
  }
  return void 0;
});
var completeSyncOut = (run2, nonEmptyPatches, failedStep) => Effect25.gen(function* () {
  const { changes } = run2;
  if (changes.hasCommits && failedStep !== "commits") {
    yield* execOk2(
      run2.handle,
      `git update-ref ${SYNC_BASE_REF} ${changes.sandboxHead}`,
      { cwd: run2.handle.worktreePath }
    );
  }
  if (failedStep) {
    const msg = buildRecoveryMessage({
      patchDir: join7(".sandcastle", "patches", basename3(run2.patchDir)),
      failedStep,
      hasCommits: nonEmptyPatches.length > 0,
      hasDiff: changes.hasDiff,
      hasUntracked: changes.hasUntracked
    });
    yield* Console2.error(`
${msg}`);
  } else {
    yield* removePatchDir(run2.hostRepoDir, run2.patchDir);
  }
});
var saveAndCheck = (run2) => Effect25.gen(function* () {
  const { changes } = run2;
  const nonEmptyPatches = changes.hasCommits ? yield* saveCommitPatches(run2) : [];
  if (changes.hasDiff) {
    yield* saveDiff(run2);
  }
  if (changes.hasUntracked) {
    yield* saveUntracked(run2);
  }
  yield* checkUntrackedDestinations(run2);
  yield* checkPatchFileSymlinks(
    [...nonEmptyPatches, ...changes.hasDiff ? [diffPathOf(run2)] : []],
    hostSymlinkAt(run2.realRoot)
  );
  return nonEmptyPatches;
});
var syncOut = (hostRepoDir, handle) => {
  let createdPatchDir;
  return Effect25.gen(function* () {
    const realRoot = yield* realRootOf(hostRepoDir);
    const changes = yield* inspectSandbox(hostRepoDir, handle);
    if (!changes.hasCommits && !changes.hasDiff && !changes.hasUntracked) {
      return;
    }
    const untrackedSegments = yield* Effect25.all(
      changes.untrackedFiles.map((relPath) => checkRelativePath(relPath))
    );
    const patchDir = yield* createPatchDir(hostRepoDir);
    createdPatchDir = patchDir;
    yield* resolveHostDestination(realRoot, relative3(hostRepoDir, patchDir));
    const run2 = {
      hostRepoDir,
      handle,
      realRoot,
      changes,
      untrackedSegments,
      patchDir,
      untrackedDir: join7(patchDir, "untracked")
    };
    const nonEmptyPatches = yield* saveAndCheck(run2);
    const failedStep = yield* applySaved(run2, nonEmptyPatches);
    yield* completeSyncOut(run2, nonEmptyPatches, failedStep);
  }).pipe(
    // A refused path leaves nothing the sandbox wrote behind on the host.
    Effect25.tapError(
      (e) => e._tag === "SyncOutPathError" && createdPatchDir !== void 0 ? removePatchDir(hostRepoDir, createdPatchDir).pipe(Effect25.ignore) : Effect25.void
    )
  );
};

// src/GitSandboxLifecycle.ts
var GIT_SETUP_TIMEOUT_MS = 1e4;
var COMMIT_COLLECTION_TIMEOUT_MS = 3e4;
var MERGE_TO_HOST_TIMEOUT_MS = 3e4;
var resolveRun = (options, sandbox) => ({
  options,
  sandbox,
  // Resolve effective timeouts, falling back to the built-in defaults.
  gitSetupTimeoutMs: options.timeouts?.gitSetupMs ?? GIT_SETUP_TIMEOUT_MS,
  commitCollectionTimeoutMs: options.timeouts?.commitCollectionMs ?? COMMIT_COLLECTION_TIMEOUT_MS,
  mergeToHostTimeoutMs: options.timeouts?.mergeToHostMs ?? MERGE_TO_HOST_TIMEOUT_MS,
  signal: options.signal ?? new AbortController().signal,
  hostSideWorktreePath: options.hostWorktreePath ?? options.sandboxRepoDir
});
var setUpSandbox = (run2, identity) => Effect26.gen(function* () {
  const display = yield* Display;
  const { sandbox, options } = run2;
  const { sandboxRepoDir, hooks } = options;
  return yield* display.taskLog(
    "Setting up sandbox",
    (message) => Effect26.gen(function* () {
      const resolvedBranch = yield* setUpSandboxGit({
        sandbox,
        sandboxRepoDir,
        gitSetupTimeoutMs: run2.gitSetupTimeoutMs,
        identity
      });
      const sandboxHooks = hooks?.sandbox?.onSandboxReady ?? [];
      const hostHooks = hooks?.host?.onSandboxReady ?? [];
      for (const hook of sandboxHooks) {
        message(hook.command);
      }
      for (const hook of hostHooks) {
        message(`[host] ${hook.command}`);
      }
      yield* runOnSandboxReadyHooks({
        sandbox,
        sandboxRepoDir,
        hostWorktreePath: run2.hostSideWorktreePath,
        signal: run2.signal,
        sandboxHooks,
        hostHooks
      });
      return resolvedBranch;
    })
  );
});
var syncToHost = (run2, baseHead) => Effect26.gen(function* () {
  const { applyToHost, sandboxRepoDir } = run2.options;
  if (!applyToHost) {
    return;
  }
  const display = yield* Display;
  const commitCount = yield* countCommitsToSync(
    run2.sandbox,
    sandboxRepoDir,
    baseHead
  );
  yield* display.taskLog(
    commitCount > 0 ? `Syncing ${commitCount} commit${commitCount === 1 ? "" : "s"} to host` : "No commits to sync out",
    () => applyToHost()
  );
});
var mergeBack = (run2, branches) => Effect26.gen(function* () {
  const { baseHead } = branches;
  const hasNewCommits = yield* hostGit(
    ["rev-list", `${baseHead}..HEAD`, "--count"],
    run2.hostSideWorktreePath
  ).pipe(
    Effect26.map((stdout) => Math.trunc(Number(stdout.trim())) > 0),
    Effect26.orElseSucceed(() => false)
  );
  yield* mergeTempBranch({
    sandbox: run2.sandbox,
    sandboxRepoDir: run2.options.sandboxRepoDir,
    hostRepoDir: run2.options.hostRepoDir,
    keepSourceBranch: run2.options.keepSourceBranch === true,
    mergeToHostTimeoutMs: run2.mergeToHostTimeoutMs,
    hasNewCommits,
    tempBranch: branches.tempBranch,
    hostBranch: branches.hostBranch
  });
  return yield* collectCommitsLogged(
    `${baseHead}..HEAD`,
    run2.options.hostRepoDir,
    run2.commitCollectionTimeoutMs
  );
});
var withGitLifecycle = (options, sandbox, work) => Effect26.gen(function* () {
  const run2 = resolveRun(options, sandbox);
  const { sandboxRepoDir } = options;
  const hostCurrentBranch = yield* readHostCurrentBranch(options);
  const identity = yield* readHostIdentity(options.hostRepoDir);
  const resolvedBranch = yield* setUpSandbox(run2, identity);
  const targetBranch = options.branch ?? resolvedBranch;
  const baseHead = yield* hostGit(
    ["rev-parse", "HEAD"],
    run2.hostSideWorktreePath
  ).pipe(
    Effect26.map((stdout) => stdout.trim()),
    Effect26.orDie
  );
  const result2 = yield* work({ sandbox, sandboxRepoDir, baseHead });
  yield* syncToHost(run2, baseHead);
  if (hostCurrentBranch === null) {
    const commits2 = yield* collectCommitsLogged(
      `${baseHead}..refs/heads/${targetBranch}`,
      options.hostRepoDir,
      run2.commitCollectionTimeoutMs
    );
    return { result: result2, branch: targetBranch, commits: commits2 };
  }
  const commits = yield* mergeBack(run2, {
    baseHead,
    tempBranch: resolvedBranch,
    hostBranch: hostCurrentBranch
  });
  return { result: result2, branch: hostCurrentBranch, commits };
});

// src/SandboxLifecycle.ts
var runHostHooks = (hooks, cwd2, signal) => Effect27.gen(function* () {
  for (const hook of hooks) {
    yield* runHostHook(hook, cwd2, signal);
  }
});
var withSandboxLifecycle = (options, sandbox, work) => options.vcs === "jj" ? withJjLifecycle(options, sandbox, work) : withGitLifecycle(options, sandbox, work);

// src/startSandbox.ts
import { Effect as Effect32 } from "effect";
import { existsSync as existsSync4 } from "node:fs";
import { join as join11, posix as posix4 } from "node:path";

// src/syncIn.ts
import { mkdtemp, rm as rm3 } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join as join8 } from "node:path";
import { Effect as Effect28 } from "effect";
var execHostGit2 = (args, cwd2) => hostGit(args, cwd2).pipe(
  Effect28.mapError(
    (e) => new SyncError({
      message: `Host command failed: git ${args.join(" ")}
${e.message}`
    })
  )
);
var execOk3 = (handle, command, options) => Effect28.tryPromise({
  try: () => handle.exec(command, options),
  catch: (e) => new SyncError({
    message: `Sandbox exec failed: ${command}
${e instanceof Error ? e.message : String(e)}`
  })
}).pipe(
  Effect28.flatMap(
    (result2) => result2.exitCode === 0 ? Effect28.succeed(result2) : Effect28.fail(
      new SyncError({
        message: `Sandbox command failed (exit ${result2.exitCode}): ${command}
${result2.stderr}`
      })
    )
  )
);
var copyBundleIn = (handle, bundleHostPath) => Effect28.gen(function* () {
  const mkTempResult = yield* execOk3(
    handle,
    "mktemp -d -t sandcastle-XXXXXX"
  );
  const sandboxTmpDir = mkTempResult.stdout.trim();
  const bundleSandboxPath = `${sandboxTmpDir}/repo.bundle`;
  yield* Effect28.tryPromise({
    try: () => handle.copyIn(bundleHostPath, bundleSandboxPath),
    catch: (e) => new SyncError({
      message: `Failed to copy bundle into sandbox: ${e instanceof Error ? e.message : String(e)}`
    })
  });
  return { sandboxTmpDir, bundleSandboxPath };
});
var verifyHeadsMatch = (hostRepoDir, handle) => Effect28.gen(function* () {
  const hostHead = (yield* execHostGit2(
    ["rev-parse", "HEAD"],
    hostRepoDir
  )).trim();
  const sandboxHead = (yield* execOk3(handle, "git rev-parse HEAD", {
    cwd: handle.worktreePath
  })).stdout.trim();
  return yield* hostHead === sandboxHead ? Effect28.void : new SyncError({
    message: `HEAD mismatch after sync-in: host=${hostHead} sandbox=${sandboxHead}`
  });
});
var cloneViaBundle = (hostRepoDir, handle, { bundleHostPath, branch }) => Effect28.gen(function* () {
  yield* execHostGit2(
    ["bundle", "create", bundleHostPath, "--all"],
    hostRepoDir
  );
  const { sandboxTmpDir, bundleSandboxPath } = yield* copyBundleIn(
    handle,
    bundleHostPath
  );
  const { worktreePath } = handle;
  yield* execOk3(
    handle,
    `git clone "${bundleSandboxPath}" "${worktreePath}_clone"`
  );
  yield* execOk3(
    handle,
    `rm -rf "${worktreePath}" && mv "${worktreePath}_clone" "${worktreePath}"`
  );
  yield* execOk3(handle, `git checkout "${branch}"`, {
    cwd: worktreePath
  });
  yield* Effect28.tryPromise({
    try: () => handle.exec(`rm -rf "${sandboxTmpDir}"`),
    catch: () => new SyncError({ message: "Failed to clean up sandbox temp dir" })
  });
  yield* verifyHeadsMatch(hostRepoDir, handle);
});
var syncIn = (hostRepoDir, handle) => Effect28.gen(function* () {
  const branch = (yield* execHostGit2(
    ["rev-parse", "--abbrev-ref", "HEAD"],
    hostRepoDir
  )).trim();
  const bundleDir = yield* Effect28.tryPromise({
    try: () => mkdtemp(join8(tmpdir(), "sandcastle-bundle-")),
    catch: (e) => new SyncError({
      message: `Failed to create temp dir: ${e instanceof Error ? e.message : String(e)}`
    })
  });
  yield* Effect28.ensuring(
    cloneViaBundle(hostRepoDir, handle, {
      bundleHostPath: join8(bundleDir, "repo.bundle"),
      branch
    }),
    // Clean up host-side bundle temp dir (runs regardless of success/failure)
    Effect28.promise(() => rm3(bundleDir, { recursive: true, force: true }))
  );
  return { branch };
});

// src/createClosingIfAbandoned.ts
import { Effect as Effect29 } from "effect";
var createClosingIfAbandoned = (create2, onError) => Effect29.suspend(() => {
  let pending;
  return Effect29.tryPromise({
    try: () => pending = create2(),
    catch: onError
  }).pipe(
    Effect29.onInterrupt(
      () => Effect29.sync(() => {
        pending?.then((handle) => handle.close()).catch(() => void 0);
      })
    )
  );
});

// src/mountUtils.ts
import { existsSync as existsSync3, rm as rmCallback, statSync as statSync2 } from "node:fs";
import { tmpdir as tmpdir2, homedir } from "node:os";
import { isAbsolute as isAbsolute3, resolve as resolve4, join as join9, dirname as dirname6 } from "node:path";
import { mkdtemp as mkdtemp2, writeFile as writeFile2 } from "node:fs/promises";
import { Effect as Effect30 } from "effect";
var PARENT_GIT_SANDBOX_DIR = "/.sandcastle-parent-git";
var expandTilde = (p, homeDirPath) => {
  const home = homeDirPath ?? homedir();
  if (p === "~") {
    return home;
  }
  if (p.startsWith("~/") || p.startsWith("~\\")) {
    return `${home}/${p.slice(2)}`;
  }
  return p;
};
var resolveHostPath = (hostPath) => {
  const expanded = expandTilde(hostPath);
  return isAbsolute3(expanded) ? expanded : resolve4(process.cwd(), expanded);
};
var resolveSandboxPath = (sandboxPath, sandboxHomedir) => {
  const hasTilde = sandboxPath === "~" || sandboxPath.startsWith("~/") || sandboxPath.startsWith("~\\");
  if (hasTilde && sandboxHomedir === void 0) {
    throw new Error(
      `sandboxPath "${sandboxPath}" contains a tilde but the provider has no sandboxHomedir set`
    );
  }
  const expanded = hasTilde ? expandTilde(sandboxPath, sandboxHomedir) : sandboxPath;
  return isAbsolute3(expanded) ? expanded : resolve4(SANDBOX_REPO_DIR, expanded);
};
var resolveUserMounts = (mounts, sandboxHomedir) => mounts.map((m) => {
  const resolvedHostPath = resolveHostPath(m.hostPath);
  if (!existsSync3(resolvedHostPath)) {
    throw new Error(
      `Mount hostPath does not exist: ${m.hostPath}${m.hostPath === resolvedHostPath ? "" : ` (resolved to ${resolvedHostPath})`}`
    );
  }
  return {
    hostPath: resolvedHostPath,
    sandboxPath: resolveSandboxPath(m.sandboxPath, sandboxHomedir),
    ...m.readonly === true ? { readonly: true } : {}
  };
});
var normalizeMounts = (mounts, repo, platform = process.platform) => {
  if (platform !== "win32") {
    return mounts;
  }
  const { worktreeHostPath, sandboxRepoDir } = repo;
  const normalizedWorktree = worktreeHostPath.replaceAll("\\", "/");
  return mounts.map((m) => {
    const hostPath = m.hostPath.replaceAll("\\", "/");
    let { sandboxPath } = m;
    if (/^[A-Za-z]:[/\\]/u.test(sandboxPath) || sandboxPath.includes("\\")) {
      const normalizedSandboxPath = sandboxPath.replaceAll("\\", "/");
      if (normalizedSandboxPath.startsWith(`${normalizedWorktree}/`)) {
        const relativeSuffix = normalizedSandboxPath.slice(
          normalizedWorktree.length
        );
        sandboxPath = sandboxRepoDir + relativeSuffix;
      } else if (normalizedSandboxPath === normalizedWorktree) {
        sandboxPath = sandboxRepoDir;
      } else {
        sandboxPath = normalizedSandboxPath;
      }
    }
    return { ...m, hostPath, sandboxPath };
  });
};
var parseGitdirPath = (gitdirPath) => {
  const normalized = gitdirPath.replaceAll("\\", "/").replace(/\/+$/u, "");
  const segments = normalized.split("/");
  const worktreeName = segments.pop() ?? "";
  segments.pop();
  const parentGitDir = segments.join("/");
  return { worktreeName, parentGitDir };
};
var patchGitMountsForWindows = (gitMounts, worktreeHostPath, sandboxRepoDir, readFile6, statFile, platform = process.platform) => Effect30.gen(function* () {
  if (platform !== "win32") {
    return gitMounts;
  }
  const gitEntryPath = join9(worktreeHostPath, ".git");
  const gitdirPath = yield* readWorktreeGitdir(gitEntryPath, {
    readFile: readFile6 ?? defaultReadFile,
    statFile: statFile ?? defaultStatFile
  });
  if (gitdirPath === void 0) {
    return gitMounts;
  }
  const { parentGitDir, worktreeName } = parseGitdirPath(gitdirPath);
  const override = yield* writeGitOverride(
    `${PARENT_GIT_SANDBOX_DIR}/worktrees/${worktreeName}`
  );
  return overlayGitMounts(gitMounts, {
    parentGitDir,
    gitEntryPath,
    overrideMount: {
      ...override,
      sandboxPath: `${sandboxRepoDir}/.git`,
      readonly: true
    }
  });
});
var defaultReadFile = async (p) => {
  const { readFile: rf } = await import("node:fs/promises");
  return rf(p, "utf8");
};
var defaultStatFile = async (p) => {
  const { stat: stat4 } = await import("node:fs/promises");
  const s = await stat4(p);
  return s.isDirectory() ? "directory" : "file";
};
var readWorktreeGitdir = (gitEntryPath, fileAccess) => Effect30.gen(function* () {
  const { readFile: readFile6, statFile } = fileAccess;
  const gitEntryType = yield* Effect30.tryPromise({
    try: () => statFile(gitEntryPath),
    catch: () => null
  }).pipe(Effect30.catchAll(() => Effect30.succeed(null)));
  if (gitEntryType === null || gitEntryType === "directory") {
    return void 0;
  }
  const content = yield* Effect30.tryPromise({
    try: () => readFile6(gitEntryPath),
    catch: () => null
  }).pipe(
    Effect30.map((s) => s.trim()),
    Effect30.catchAll(() => Effect30.succeed(null))
  );
  if (content === null) {
    return void 0;
  }
  return /^gitdir:\s*(.+)$/u.exec(content)?.[1];
});
var writeGitOverride = (correctedGitdir) => Effect30.gen(function* () {
  const tempDir = yield* Effect30.tryPromise({
    try: () => mkdtemp2(join9(tmpdir2(), "sandcastle-git-")),
    catch: (e) => new WorktreeError({
      message: `Failed to create temp dir for git override: ${e instanceof Error ? e.message : String(e)}`
    })
  });
  const tempGitFile = join9(tempDir, "git-override");
  yield* Effect30.tryPromise({
    try: () => writeFile2(tempGitFile, `gitdir: ${correctedGitdir}
`),
    catch: (e) => new WorktreeError({
      message: `Failed to write git override file: ${e instanceof Error ? e.message : String(e)}`
    })
  }).pipe(
    Effect30.tapError(
      () => removeMountTempDirs([
        { hostPath: tempGitFile, sandboxPath: "", tempDir }
      ])
    )
  );
  return { hostPath: tempGitFile, tempDir };
});
var overlayGitMounts = (gitMounts, paths) => {
  const normalizedParentGitDir = paths.parentGitDir.replaceAll("\\", "/");
  const gitFileHostPath = paths.gitEntryPath.replaceAll("\\", "/");
  const correctedMounts = [];
  let replacedGitFile = false;
  for (const m of gitMounts) {
    const normalizedHostPath = m.hostPath.replaceAll("\\", "/");
    if (normalizedHostPath === normalizedParentGitDir) {
      correctedMounts.push({ ...m, sandboxPath: PARENT_GIT_SANDBOX_DIR });
    } else if (normalizedHostPath === gitFileHostPath) {
      correctedMounts.push({ ...m, ...paths.overrideMount });
      replacedGitFile = true;
    } else {
      correctedMounts.push(m);
    }
  }
  if (!replacedGitFile) {
    correctedMounts.push(paths.overrideMount);
  }
  return correctedMounts;
};
var removeMountTempDirs = (mounts) => Effect30.forEach(
  mounts.flatMap((m) => m.tempDir === void 0 ? [] : [m.tempDir]),
  (dir) => (
    // A dir that can't be removed is left behind; nothing depends on it.
    Effect30.async((resume) => {
      rmCallback(dir, { recursive: true, force: true }, (error) => {
        resume(Effect30.succeed(error));
      });
    })
  ),
  { discard: true }
);

// src/protectGitMounts.ts
import { lstat as lstat3, mkdir as mkdir4, readFile as readFile4, realpath as realpath4 } from "node:fs";
import {
  dirname as dirname7,
  isAbsolute as isAbsolute4,
  join as join10,
  posix as posix3,
  relative as relative4,
  resolve as resolve5,
  sep as sep3
} from "node:path";
import { Effect as Effect31, Option as Option7 } from "effect";
var GITDIR_LINE2 = /^gitdir: (?<path>.+)$/u;
var attempt3 = (call) => Effect31.async((resume) => {
  call((error, value) => {
    resume(
      Effect31.succeed(error === null ? Option7.some(value) : Option7.none())
    );
  });
});
var realPath2 = (p) => attempt3((done) => {
  realpath4(p, done);
});
var readText2 = (p) => attempt3((done) => {
  readFile4(p, "utf8", done);
});
var statOf2 = (p) => attempt3((done) => {
  lstat3(p, done);
});
var ensureDir = (p) => attempt3((done) => {
  mkdir4(p, { recursive: true }, done);
});
var toMountPath = (p) => process.platform === "win32" ? p.replaceAll("\\", "/") : p;
var relativeWithin = (child, parent) => {
  const rel = relative4(parent, child);
  return rel.startsWith("..") || isAbsolute4(rel) ? Option7.none() : Option7.some(rel);
};
var commonDirControlPaths = (commonDir) => Effect31.gen(function* () {
  yield* ensureDir(join10(commonDir, "hooks"));
  yield* ensureDir(join10(commonDir, "info"));
  return ["config", "hooks", "info"].map((name) => join10(commonDir, name));
});
var linkedWorktreeControlPaths = (dir, gitdir) => Effect31.gen(function* () {
  const dotGit = yield* realPath2(join10(dir, ".git"));
  const adminDir = yield* realPath2(resolve5(dir, gitdir));
  if (Option7.isNone(dotGit) || Option7.isNone(adminDir)) {
    return [];
  }
  const commondirFile = join10(adminDir.value, "commondir");
  const commondir = yield* readText2(commondirFile);
  if (Option7.isNone(commondir)) {
    return [dotGit.value];
  }
  const commonDir = yield* realPath2(
    resolve5(adminDir.value, commondir.value.trim())
  );
  return [
    dotGit.value,
    commondirFile,
    ...Option7.isSome(commonDir) ? yield* commonDirControlPaths(commonDir.value) : []
  ];
});
var controlPathsOf = (dir) => Effect31.gen(function* () {
  const dotGit = join10(dir, ".git");
  const stat4 = yield* statOf2(dotGit);
  if (Option7.isNone(stat4)) {
    return [];
  }
  if (stat4.value.isDirectory()) {
    const real = yield* realPath2(dotGit);
    return Option7.isSome(real) ? yield* commonDirControlPaths(real.value) : [];
  }
  const pointer = yield* readText2(dotGit);
  const gitdir = pointer.pipe(
    Option7.flatMap(
      (text2) => Option7.fromNullable(GITDIR_LINE2.exec(text2.trim())?.groups?.["path"])
    )
  );
  return Option7.isSome(gitdir) ? yield* linkedWorktreeControlPaths(dir, gitdir.value) : [];
});
var reposOf = (mounts, worktreeOrRepoPath) => [
  .../* @__PURE__ */ new Set([
    worktreeOrRepoPath,
    ...mounts.filter((m) => posix3.basename(toMountPath(m.hostPath)) === ".git").map((m) => dirname7(m.hostPath))
  ])
];
var protectAt = (result2, hostPath, sandboxPath) => result2.some((m) => m.sandboxPath === sandboxPath) ? result2.map(
  (m) => m.sandboxPath === sandboxPath ? { ...m, readonly: true } : m
) : [
  ...result2,
  { hostPath: toMountPath(hostPath), sandboxPath, readonly: true }
];
var anchorsWithin = (mount, realMountPath, rel) => {
  if (mount.readonly === true) {
    return [];
  }
  const parts = rel.split(sep3);
  return parts.slice(1).map((_, i) => {
    const dir = parts.slice(0, i + 1).join(sep3);
    return {
      hostPath: toMountPath(join10(realMountPath, dir)),
      sandboxPath: posix3.join(mount.sandboxPath, toMountPath(dir))
    };
  });
};
var protectGitControlFiles = (mounts, worktreeOrRepoPath) => Effect31.gen(function* () {
  const controlPaths = new Set(
    (yield* Effect31.forEach(
      reposOf(mounts, worktreeOrRepoPath),
      (repo) => controlPathsOf(repo)
    )).flat()
  );
  const withRealPaths = yield* Effect31.all(
    mounts.map(
      (mount) => realPath2(mount.hostPath).pipe(Effect31.map((real) => ({ mount, real })))
    )
  );
  let result2 = mounts.map((m) => ({
    hostPath: m.hostPath,
    sandboxPath: m.sandboxPath,
    readonly: m.readonly
  }));
  const anchors = /* @__PURE__ */ new Map();
  for (const controlPath of controlPaths) {
    for (const { mount, real } of withRealPaths) {
      const rel = real.pipe(
        Option7.flatMap((path2) => relativeWithin(controlPath, path2))
      );
      if (Option7.isSome(rel) && Option7.isSome(real)) {
        for (const anchor of anchorsWithin(mount, real.value, rel.value)) {
          anchors.set(anchor.sandboxPath, anchor);
        }
        const sandboxPath = rel.value === "" ? mount.sandboxPath : posix3.join(mount.sandboxPath, toMountPath(rel.value));
        result2 = protectAt(result2, controlPath, sandboxPath);
      }
    }
  }
  const taken = new Set(result2.map((m) => m.sandboxPath));
  return [
    ...result2.slice(0, mounts.length),
    ...[...anchors.values()].filter((a) => !taken.has(a.sandboxPath)),
    ...result2.slice(mounts.length)
  ];
});

// src/startSandbox.ts
var CONTAINER_START_TIMEOUT_MS = 12e4;
var SYNC_IN_TIMEOUT_MS = 12e4;
var COPY_PATHS_TIMEOUT_MS = 12e4;
var toResult = (handle) => ({
  handle,
  sandbox: makeSandboxFromHandle(handle),
  worktreePath: handle.worktreePath
});
var isBindMountOptions = (options) => options.provider.tag === "bind-mount";
var isNoSandboxOptions = (options) => options.provider.tag === "none";
var startSandbox = (options) => {
  if (isBindMountOptions(options)) {
    return startBindMountSandbox(options);
  }
  if (isNoSandboxOptions(options)) {
    return startNoSandbox(options);
  }
  return startIsolatedSandbox(options);
};
var startNoSandbox = (options) => Effect32.tryPromise({
  try: () => options.provider.create({
    worktreePath: options.worktreeOrRepoPath,
    env: options.env
  }),
  catch: (e) => new WorktreeError({
    message: `Provider '${options.provider.name}' create failed: ${e instanceof Error ? e.message : String(e)}`
  })
}).pipe(Effect32.map((handle) => toResult(handle)));
var bindMounts = (options) => normalizeMounts(
  [
    { hostPath: options.worktreeOrRepoPath, sandboxPath: options.repoDir },
    ...options.gitMounts
  ],
  {
    worktreeHostPath: options.worktreeOrRepoPath,
    sandboxRepoDir: SANDBOX_REPO_DIR
  }
);
var startBindMountSandbox = (options) => {
  const { worktreeOrRepoPath, provider } = options;
  const normalizedMounts = bindMounts(options);
  return (options.protectGit === false ? Effect32.succeed(normalizedMounts) : protectGitControlFiles(normalizedMounts, worktreeOrRepoPath)).pipe(
    Effect32.flatMap(
      (mounts) => createClosingIfAbandoned(
        () => provider.create({
          worktreePath: process.platform === "win32" ? worktreeOrRepoPath.replaceAll("\\", "/") : worktreeOrRepoPath,
          hostRepoPath: options.hostRepoDir,
          mounts,
          env: options.env
        }),
        (e) => new WorktreeError({
          message: `Provider '${provider.name}' create failed: ${e instanceof Error ? e.message : String(e)}`
        })
      )
    ),
    Effect32.map((handle) => toResult(handle)),
    withTimeout(
      CONTAINER_START_TIMEOUT_MS,
      () => new ContainerStartTimeoutError({
        message: `Sandbox container start timed out after ${CONTAINER_START_TIMEOUT_MS}ms`,
        timeoutMs: CONTAINER_START_TIMEOUT_MS
      })
    )
  );
};
var copyPathsIn = (handle, paths, sourceDir) => Effect32.gen(function* () {
  for (const relativePath of paths) {
    const hostPath = join11(sourceDir, relativePath);
    if (!existsSync4(hostPath)) {
      continue;
    }
    const sandboxPath = posix4.join(handle.worktreePath, relativePath);
    yield* Effect32.tryPromise({
      try: () => handle.copyIn(hostPath, sandboxPath),
      catch: (e) => new WorktreeError({
        message: `Failed to copy ${relativePath} into sandbox: ${e instanceof Error ? e.message : String(e)}`
      })
    });
  }
}).pipe(
  withTimeout(
    COPY_PATHS_TIMEOUT_MS,
    () => new CopyToWorktreeTimeoutError({
      message: `Copying paths to worktree timed out after ${COPY_PATHS_TIMEOUT_MS}ms`,
      timeoutMs: COPY_PATHS_TIMEOUT_MS,
      paths
    })
  )
);
var startIsolatedSandbox = (options) => Effect32.gen(function* () {
  const handle = yield* createClosingIfAbandoned(
    () => options.provider.create({ env: options.env }),
    (e) => new WorktreeError({
      message: `Isolated provider '${options.provider.name}' setup failed: ${e instanceof Error ? e.message : String(e)}`
    })
  ).pipe(
    withTimeout(
      CONTAINER_START_TIMEOUT_MS,
      () => new ContainerStartTimeoutError({
        message: `Isolated sandbox container start timed out after ${CONTAINER_START_TIMEOUT_MS}ms`,
        timeoutMs: CONTAINER_START_TIMEOUT_MS
      })
    )
  );
  yield* Effect32.gen(function* () {
    yield* syncIn(options.hostRepoDir, handle).pipe(
      withTimeout(
        SYNC_IN_TIMEOUT_MS,
        () => new SyncInTimeoutError({
          message: `Sync-in timed out after ${SYNC_IN_TIMEOUT_MS}ms`,
          timeoutMs: SYNC_IN_TIMEOUT_MS
        })
      )
    );
    if (options.copyPaths && options.copyPaths.length > 0) {
      yield* copyPathsIn(handle, options.copyPaths, options.copySourceDir);
    }
  }).pipe(
    Effect32.onError(
      () => Effect32.tryPromise(() => handle.close()).pipe(Effect32.ignore)
    )
  );
  return toResult(handle);
});

// src/SandboxFactory.ts
var getCopyIn = (handle) => {
  if ("copyIn" in handle) {
    return (hostPath, sandboxPath) => Effect33.tryPromise({
      try: () => handle.copyIn(hostPath, sandboxPath),
      catch: (e) => new CopyError({
        message: `copyIn failed: ${e instanceof Error ? e.message : String(e)}`
      })
    });
  }
  if ("copyFileIn" in handle) {
    return (hostPath, sandboxPath) => Effect33.tryPromise({
      try: () => handle.copyFileIn(hostPath, sandboxPath),
      catch: (e) => new CopyError({
        message: `copyFileIn failed: ${e instanceof Error ? e.message : String(e)}`
      })
    });
  }
  return () => Effect33.fail(
    new CopyError({
      message: "copyIn is not supported for this sandbox provider"
    })
  );
};
var makeSandboxFromHandle = (handle) => ({
  exec: (command, options) => Effect33.tryPromise({
    try: () => handle.exec(command, options),
    catch: (e) => new ExecError({
      command,
      message: `exec failed: ${e instanceof Error ? e.message : String(e)}`
    })
  }),
  copyIn: getCopyIn(handle),
  copyFileOut: "copyFileOut" in handle ? (sandboxPath, hostPath) => Effect33.tryPromise({
    try: () => handle.copyFileOut(sandboxPath, hostPath),
    catch: (e) => new CopyError({
      message: `copyFileOut failed: ${e instanceof Error ? e.message : String(e)}`
    })
  }) : () => Effect33.fail(
    new CopyError({
      message: "copyFileOut is not supported for this sandbox provider"
    })
  )
});
var SANDBOX_REPO_DIR = "/home/agent/workspace";
var SandboxFactory = class extends Context4.Tag(
  "@ai-hero/sandcastle/SandboxFactory"
)() {
};
var SandboxConfig = class extends Context4.Tag(
  "@ai-hero/sandcastle/SandboxFactory/SandboxConfig"
)() {
};
var printWorktreePreservedMessage = (worktreePath, reason) => {
  console.error(`
${reason}`);
  console.error(`  To review: cd ${worktreePath}`);
  console.error(`  To clean up: git worktree remove --force ${worktreePath}`);
};
var cleanupTempBranch = (hostRepoDir, tempBranch) => deleteTempBranchIfUnused(hostRepoDir, tempBranch).pipe(
  Effect33.tap(({ unmergedCommits }) => {
    if (unmergedCommits === 0) {
      return Effect33.void;
    }
    const s = unmergedCommits === 1 ? "" : "s";
    return Effect33.all([
      Console3.error(
        `
Temporary branch '${tempBranch}' kept: it has ${unmergedCommits} commit${s} not on any other branch.`
      ),
      Console3.error(`  To merge: git merge ${tempBranch}`),
      Console3.error(`  To discard: git branch -D ${tempBranch}`)
    ]);
  }),
  Effect33.asVoid,
  Effect33.catchAll(() => Effect33.void)
);
var cleanupWorktree = (worktreePath, exit, options) => {
  const { signal, temp } = options;
  if (!Exit.isSuccess(exit) && signal?.aborted === true) {
    printWorktreePreservedMessage(
      worktreePath,
      `Worktree preserved at ${worktreePath}`
    );
    return Effect33.succeed(worktreePath);
  }
  return hasUncommittedChanges(worktreePath).pipe(
    Effect33.catchAll(() => Effect33.succeed(false)),
    Effect33.flatMap((isDirty) => {
      if (isDirty) {
        printWorktreePreservedMessage(
          worktreePath,
          Exit.isSuccess(exit) ? `Run succeeded but worktree has uncommitted changes at ${worktreePath}` : `Worktree preserved at ${worktreePath}`
        );
        return Effect33.succeed(worktreePath);
      }
      const announceRemoval = Exit.isSuccess(exit) ? Effect33.void : Console3.error(`
Worktree removed (no uncommitted changes)`);
      return announceRemoval.pipe(
        Effect33.andThen(remove(worktreePath)),
        Effect33.andThen(
          temp ? cleanupTempBranch(temp.hostRepoDir, temp.branch) : Effect33.void
        ),
        Effect33.map(() => void 0)
      );
    })
  );
};
var attachPreservedPath = (path2, e) => {
  if (path2 !== void 0) {
    if (e instanceof AgentIdleTimeoutError) {
      return new AgentIdleTimeoutError({
        message: e.message,
        timeoutMs: e.timeoutMs,
        preservedWorktreePath: path2
      });
    }
    if (e instanceof AgentError) {
      return new AgentError({
        message: e.message,
        preservedWorktreePath: path2
      });
    }
  }
  return e;
};
var resolveGitMounts = (gitPath) => Effect33.gen(function* () {
  const fs = yield* FileSystem4.FileSystem;
  const stat4 = yield* fs.stat(gitPath);
  if (stat4.type === "Directory") {
    return [{ hostPath: gitPath, sandboxPath: gitPath }];
  }
  const content = (yield* fs.readFileString(gitPath)).trim();
  const gitdirPath = /^gitdir:\s*(?<gitdir>.+)$/u.exec(content)?.groups?.["gitdir"];
  if (gitdirPath === void 0) {
    return [{ hostPath: gitPath, sandboxPath: gitPath }];
  }
  const parentGitDir = resolve6(gitdirPath, "..", "..");
  return [
    { hostPath: gitPath, sandboxPath: gitPath },
    { hostPath: parentGitDir, sandboxPath: parentGitDir }
  ];
});
var WorktreeDockerSandboxFactory = {
  layer: Layer4.effect(
    SandboxFactory,
    Effect33.gen(function* () {
      const {
        env,
        hostRepoDir,
        copyToWorktree: copyPaths,
        name,
        tempBranch,
        sandboxProvider,
        branchStrategy,
        hooks,
        signal,
        timeouts
      } = yield* SandboxConfig;
      const onWorktreeReady = hooks?.host?.onWorktreeReady ?? [];
      const isHeadMode = branchStrategy.type === "head";
      const branch = branchStrategy.type === "branch" ? branchStrategy.branch : void 0;
      const baseBranch = branchStrategy.type === "branch" ? branchStrategy.baseBranch : void 0;
      const fileSystem = yield* FileSystem4.FileSystem;
      const display = yield* Display;
      const tempBranchOf = (worktreeInfo) => branch === void 0 ? { hostRepoDir, branch: worktreeInfo.branch } : void 0;
      const pruneAndCreate = () => pruneStale(hostRepoDir).pipe(
        Effect33.catchAll(
          (e) => Console3.error(
            "[sandcastle] Warning: failed to prune stale worktrees:",
            e.message
          )
        ),
        Effect33.andThen(
          branch !== void 0 && branch !== "" ? create(hostRepoDir, { branch, baseBranch }) : create(hostRepoDir, { name, tempBranch })
        ),
        Effect33.provideService(FileSystem4.FileSystem, fileSystem),
        // A SIGINT/SIGTERM exits the process before the release below runs,
        // so the worktree stays on disk. Say where it is, as createSandbox()
        // does, instead of leaving it behind silently.
        Effect33.map((info) => ({
          ...info,
          unregisterShutdown: registerShutdown(() => {
            printWorktreePreservedMessage(
              info.path,
              `Worktree preserved at ${info.path}`
            );
          })
        }))
      );
      const prepareWorktree = (worktreePath) => (copyPaths && copyPaths.length > 0 ? display.spinner(
        "Copying to worktree",
        copyToWorktree(
          copyPaths,
          hostRepoDir,
          worktreePath,
          timeouts?.copyToWorktreeMs
        )
      ) : Effect33.void).pipe(
        Effect33.andThen(
          onWorktreeReady.length > 0 ? runHostHooks(onWorktreeReady, worktreePath, signal) : Effect33.void
        ),
        Effect33.andThen(
          resolveGitMounts(join12(hostRepoDir, ".git")).pipe(
            Effect33.provideService(FileSystem4.FileSystem, fileSystem),
            Effect33.mapError(
              (e) => new WorktreeError({
                message: `Failed to resolve git mounts: ${String(e)}`
              })
            )
          )
        ),
        Effect33.flatMap(
          (gitMounts) => patchGitMountsForWindows(gitMounts, worktreePath, SANDBOX_REPO_DIR)
        )
      );
      const releaseWorktree = (worktreeInfo, exit) => Effect33.sync(worktreeInfo.unregisterShutdown).pipe(
        Effect33.andThen(
          cleanupWorktree(worktreeInfo.path, exit, {
            signal,
            temp: tempBranchOf(worktreeInfo)
          })
        )
      );
      return {
        withSandbox: (makeEffect) => {
          if (sandboxProvider.tag === "none") {
            let preservedPath;
            if (isHeadMode) {
              return (onWorktreeReady.length > 0 ? runHostHooks(onWorktreeReady, hostRepoDir, signal) : Effect33.void).pipe(
                Effect33.andThen(
                  Effect33.acquireUseRelease(
                    startSandbox({
                      provider: sandboxProvider,
                      hostRepoDir,
                      env,
                      worktreeOrRepoPath: hostRepoDir
                    }),
                    ({ sandbox, worktreePath }) => makeEffect(
                      {
                        hostWorktreePath: hostRepoDir,
                        sandboxRepoPath: worktreePath
                      },
                      sandbox
                    ),
                    ({ handle }) => Effect33.tryPromise({
                      try: () => handle.close(),
                      catch: () => void 0
                    }).pipe(Effect33.orDie)
                  ).pipe(
                    Effect33.map((value) => ({
                      value,
                      preservedWorktreePath: void 0
                    }))
                  )
                )
              );
            }
            return Effect33.acquireUseRelease(
              pruneAndCreate(),
              (worktreeInfo) => (copyPaths && copyPaths.length > 0 ? display.spinner(
                "Copying to worktree",
                copyToWorktree(
                  copyPaths,
                  hostRepoDir,
                  worktreeInfo.path,
                  timeouts?.copyToWorktreeMs
                )
              ) : Effect33.void).pipe(
                Effect33.andThen(
                  onWorktreeReady.length > 0 ? runHostHooks(onWorktreeReady, worktreeInfo.path, signal) : Effect33.void
                ),
                Effect33.andThen(
                  Effect33.acquireUseRelease(
                    startSandbox({
                      provider: sandboxProvider,
                      hostRepoDir,
                      env,
                      worktreeOrRepoPath: worktreeInfo.path
                    }),
                    ({ sandbox, worktreePath }) => makeEffect(
                      {
                        hostWorktreePath: worktreeInfo.path,
                        sandboxRepoPath: worktreePath
                      },
                      sandbox
                    ),
                    ({ handle }) => Effect33.tryPromise({
                      try: () => handle.close(),
                      catch: () => void 0
                    }).pipe(Effect33.orDie)
                  )
                )
              ),
              (worktreeInfo, exit) => releaseWorktree(worktreeInfo, exit).pipe(
                Effect33.tap((p) => {
                  preservedPath = p;
                }),
                Effect33.asVoid,
                Effect33.orDie
              )
            ).pipe(
              Effect33.map((value) => ({
                value,
                preservedWorktreePath: preservedPath
              })),
              Effect33.mapError(
                (e) => attachPreservedPath(preservedPath, e)
              )
            );
          }
          if (sandboxProvider.tag === "isolated") {
            let preservedPath;
            return Effect33.acquireUseRelease(
              pruneAndCreate(),
              (worktreeInfo) => (onWorktreeReady.length > 0 ? runHostHooks(onWorktreeReady, worktreeInfo.path, signal) : Effect33.void).pipe(
                Effect33.andThen(
                  Effect33.acquireUseRelease(
                    startIsolatedSandbox({
                      provider: sandboxProvider,
                      hostRepoDir: worktreeInfo.path,
                      env,
                      copyPaths,
                      copySourceDir: hostRepoDir
                    }),
                    ({ sandbox, worktreePath, handle }) => makeEffect(
                      {
                        hostWorktreePath: worktreeInfo.path,
                        sandboxRepoPath: worktreePath,
                        applyToHost: () => syncOut(worktreeInfo.path, handle)
                      },
                      sandbox
                    ),
                    ({ handle }) => Effect33.tryPromise({
                      try: () => handle.close(),
                      catch: () => void 0
                    }).pipe(Effect33.orDie)
                  )
                )
              ),
              (worktreeInfo, exit) => releaseWorktree(worktreeInfo, exit).pipe(
                Effect33.tap((p) => {
                  preservedPath = p;
                }),
                Effect33.asVoid,
                Effect33.orDie
              )
            ).pipe(
              Effect33.map((value) => ({
                value,
                preservedWorktreePath: preservedPath
              })),
              Effect33.mapError(
                (e) => attachPreservedPath(preservedPath, e)
              )
            );
          }
          if (isHeadMode) {
            const gitPath = join12(hostRepoDir, ".git");
            return (onWorktreeReady.length > 0 ? runHostHooks(onWorktreeReady, hostRepoDir, signal) : Effect33.void).pipe(
              Effect33.andThen(resolveGitMounts(gitPath)),
              Effect33.provideService(FileSystem4.FileSystem, fileSystem),
              Effect33.mapError(
                (e) => new WorktreeError({
                  message: `Failed to resolve git mounts: ${String(e)}`
                })
              ),
              Effect33.flatMap(
                (gitMounts) => (
                  // Patch git mounts for Windows worktree compatibility (ADR-0006)
                  patchGitMountsForWindows(
                    gitMounts,
                    hostRepoDir,
                    SANDBOX_REPO_DIR
                  )
                )
              ),
              Effect33.flatMap(
                (gitMounts) => Effect33.acquireUseRelease(
                  startBindMountSandbox({
                    provider: sandboxProvider,
                    hostRepoDir,
                    env,
                    worktreeOrRepoPath: hostRepoDir,
                    gitMounts,
                    repoDir: SANDBOX_REPO_DIR
                  }),
                  // Use
                  ({ sandbox, worktreePath, handle }) => makeEffect(
                    {
                      hostWorktreePath: hostRepoDir,
                      sandboxRepoPath: worktreePath,
                      bindMountHandle: handle
                    },
                    sandbox
                  ),
                  // Release
                  ({ handle }) => Effect33.tryPromise({
                    try: () => handle.close(),
                    catch: () => void 0
                  }).pipe(Effect33.orDie)
                ).pipe(
                  Effect33.ensuring(removeMountTempDirs(gitMounts)),
                  Effect33.map((value) => ({
                    value,
                    preservedWorktreePath: void 0
                  }))
                )
              )
            );
          }
          let preservedWorktreePath;
          return Effect33.acquireUseRelease(
            // Acquire: prune stale worktrees (best-effort), then create the worktree.
            pruneAndCreate(),
            // Use: copy files, run host hooks, resolve+patch git mounts, then start
            // the sandbox under a nested acquireUseRelease.
            (worktreeInfo) => prepareWorktree(worktreeInfo.path).pipe(
              Effect33.flatMap(
                (gitMounts) => Effect33.acquireUseRelease(
                  // sandboxProvider is guaranteed bind-mount here
                  // (isolated providers return early above)
                  startBindMountSandbox({
                    provider: sandboxProvider,
                    hostRepoDir,
                    env,
                    worktreeOrRepoPath: worktreeInfo.path,
                    gitMounts,
                    repoDir: SANDBOX_REPO_DIR
                  }),
                  ({ sandbox, worktreePath, handle }) => makeEffect(
                    {
                      hostWorktreePath: worktreeInfo.path,
                      sandboxRepoPath: worktreePath,
                      bindMountHandle: handle
                    },
                    sandbox
                  ),
                  ({ handle }) => Effect33.tryPromise({
                    try: () => handle.close(),
                    catch: () => void 0
                  }).pipe(Effect33.orDie)
                ).pipe(Effect33.ensuring(removeMountTempDirs(gitMounts)))
              )
            ),
            // Release: remove or preserve the worktree based on dirty state.
            (worktreeInfo, exit) => releaseWorktree(worktreeInfo, exit).pipe(
              Effect33.tap((p) => {
                preservedWorktreePath = p;
              }),
              Effect33.asVoid,
              Effect33.orDie
            )
          ).pipe(
            Effect33.map((value) => ({
              value,
              preservedWorktreePath
            })),
            Effect33.mapError(
              (e) => attachPreservedPath(preservedWorktreePath, e)
            )
          );
        }
      };
    })
  )
};

// src/TextDeltaBuffer.ts
var LENGTH_THRESHOLD = 80;
var DEBOUNCE_MS = 50;
var SENTENCE_BOUNDARY_RE = /[.!?] $/u;
var TextDeltaBuffer = class {
  buffer = "";
  timer = null;
  onFlush;
  constructor(onFlush) {
    this.onFlush = onFlush;
  }
  write(text2) {
    if (text2.length === 0) {
      return;
    }
    this.buffer += text2;
    this.clearTimer();
    if (this.shouldFlush()) {
      this.doFlush();
      return;
    }
    this.timer = setTimeout(() => {
      this.doFlush();
    }, DEBOUNCE_MS);
  }
  /** Force-flush any buffered text. */
  flush() {
    this.clearTimer();
    this.doFlush();
  }
  /** Flush remaining buffer and clean up. */
  dispose() {
    this.flush();
  }
  shouldFlush() {
    if (this.buffer.includes("\n")) {
      return true;
    }
    if (SENTENCE_BOUNDARY_RE.test(this.buffer)) {
      return true;
    }
    if (this.buffer.length >= LENGTH_THRESHOLD) {
      return true;
    }
    return false;
  }
  doFlush() {
    if (this.buffer.length === 0) {
      return;
    }
    const text2 = this.buffer;
    this.buffer = "";
    this.onFlush(text2);
  }
  clearTimer() {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
};

// src/ContextWindow.ts
var formatContextWindow = (contextWindow) => {
  const used = `${Math.ceil(contextWindow.tokens / 1e3)}k`;
  return contextWindow.limit === void 0 ? used : `${used} / ${Math.floor(contextWindow.limit / 1e3)}k`;
};
var buildContextWindowLines = (iterations) => iterations.flatMap(
  (it) => it.contextWindow ? [`Context window: ${formatContextWindow(it.contextWindow)}`] : []
);

// src/Orchestrator.ts
var IDLE_WARNING_INTERVAL_MS = 6e4;
var invokeAgent = (sandbox, sandboxRepoDir, prompt, provider, idleTimeoutMs, completionTimeoutMs, completionSignals, onText, onToolCall, onRawLine, onIdleWarning, onCompletionTimeout, onContextWindow, idleWarningIntervalMs = IDLE_WARNING_INTERVAL_MS, resumeSession, forkSession, signal) => Effect34.gen(function* () {
  let resultText = "";
  let streamError;
  let sessionId;
  let usage;
  let accumulatedOutput = "";
  const getResult = (fallback) => {
    if (resultText !== "" && accumulatedOutput.endsWith(resultText)) {
      return accumulatedOutput;
    }
    return resultText === "" ? fallback : resultText;
  };
  const timeoutSignal = yield* Deferred2.make();
  const completionTimeoutDeferred = yield* Deferred2.make();
  const runFork = Runtime3.runFork(yield* Effect34.runtime());
  let timeoutFiber = null;
  let completionDetected = false;
  let warningFiber = null;
  let idleMinuteCounter = 0;
  let settled = false;
  const interruptFiber = (fiber) => {
    if (fiber !== null) {
      runFork(Fiber.interrupt(fiber));
    }
  };
  const startWarningInterval = () => {
    interruptFiber(warningFiber);
    idleMinuteCounter = 0;
    warningFiber = runFork(
      Effect34.gen(function* () {
        while (true) {
          yield* Effect34.sleep(Duration4.millis(idleWarningIntervalMs));
          idleMinuteCounter++;
          onIdleWarning(idleMinuteCounter);
        }
      })
    );
  };
  const resetTimer = () => {
    interruptFiber(timeoutFiber);
    if (completionDetected) {
      timeoutFiber = runFork(
        Effect34.gen(function* () {
          yield* Effect34.sleep(Duration4.millis(completionTimeoutMs));
          onCompletionTimeout(completionTimeoutMs);
          yield* Deferred2.succeed(completionTimeoutDeferred, {
            result: getResult(accumulatedOutput),
            sessionId,
            usage
          });
        })
      );
    } else {
      timeoutFiber = runFork(
        Effect34.gen(function* () {
          yield* Effect34.sleep(Duration4.millis(idleTimeoutMs));
          yield* Deferred2.fail(
            timeoutSignal,
            new AgentIdleTimeoutError({
              message: `Agent idle for ${idleTimeoutMs / 1e3} seconds \u2014 no output received. Increase the idleTimeoutSeconds option to allow longer silences.`,
              timeoutMs: idleTimeoutMs
            })
          );
        })
      );
      startWarningInterval();
    }
  };
  const abortDeferred = yield* Deferred2.make();
  let abortCleanup = null;
  if (signal) {
    if (signal.aborted) {
      return yield* Effect34.die(signal.reason);
    }
    const onAbort = () => {
      runFork(Deferred2.die(abortDeferred, signal.reason));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    abortCleanup = () => {
      signal.removeEventListener("abort", onAbort);
    };
  }
  resetTimer();
  const execEffect = Effect34.gen(function* () {
    const printCmd = provider.buildPrintCommand({
      prompt,
      dangerouslySkipPermissions: true,
      resumeSession,
      forkSession
    });
    const execResult = yield* sandbox.exec(printCmd.command, {
      onLine: (line) => {
        if (settled) {
          return;
        }
        try {
          onRawLine(line);
        } catch {
        }
        for (const parsed of provider.parseStreamLine(line)) {
          if (parsed.type === "text") {
            onText(parsed.text);
            accumulatedOutput += parsed.text;
          } else if (parsed.type === "context_window") {
            onContextWindow(parsed.contextWindow);
          } else if (parsed.type === "result") {
            resultText = parsed.result;
          } else if (parsed.type === "tool_call") {
            onToolCall(parsed.name, parsed.args);
          } else if (parsed.type === "session_id") {
            sessionId = parsed.sessionId;
          } else if (parsed.type === "usage") {
            usage = parsed.usage;
          } else if (parsed.type === "error") {
            streamError = parsed.message;
          }
        }
        if (!completionDetected && completionSignals.some(
          (sig) => accumulatedOutput.includes(sig) || resultText.includes(sig)
        )) {
          completionDetected = true;
          interruptFiber(warningFiber);
          warningFiber = null;
        }
        resetTimer();
      },
      cwd: sandboxRepoDir,
      stdin: printCmd.stdin
    });
    if (execResult.exitCode !== 0) {
      let errorDetail = execResult.stderr;
      if (!errorDetail.trim()) {
        errorDetail = streamError ?? "";
      }
      if (!errorDetail.trim()) {
        errorDetail = resultText;
      }
      if (!errorDetail.trim()) {
        const lines = execResult.stdout.split("\n").filter((l) => l.trim());
        errorDetail = lines.slice(-20).join("\n");
      }
      return yield* new AgentError({
        message: `${provider.name} exited with code ${execResult.exitCode}:
${errorDetail}`
      });
    }
    if (streamError !== void 0) {
      return yield* new AgentError({
        message: `${provider.name} reported an error:
${streamError}`
      });
    }
    return { result: getResult(execResult.stdout), sessionId, usage };
  }).pipe(
    Effect34.ensuring(
      Effect34.sync(() => {
        interruptFiber(timeoutFiber);
        timeoutFiber = null;
        interruptFiber(warningFiber);
        warningFiber = null;
      })
    )
  );
  let raced = Effect34.raceFirst(execEffect, Deferred2.await(timeoutSignal));
  raced = Effect34.raceFirst(raced, Deferred2.await(completionTimeoutDeferred));
  if (signal) {
    raced = Effect34.raceFirst(raced, Deferred2.await(abortDeferred));
  }
  return yield* raced.pipe(
    Effect34.ensuring(
      Effect34.sync(() => {
        settled = true;
        abortCleanup?.();
        interruptFiber(timeoutFiber);
        timeoutFiber = null;
        interruptFiber(warningFiber);
        warningFiber = null;
      })
    )
  );
});
var DEFAULT_COMPLETION_SIGNAL = "<promise>COMPLETE</promise>";
var DEFAULT_IDLE_TIMEOUT_SECONDS = 10 * 60;
var DEFAULT_COMPLETION_TIMEOUT_SECONDS = 60;
var notifyIteration = (observer, event) => {
  try {
    observer?.(event);
  } catch {
  }
};
var orchestrate = (options) => {
  const idleTimeoutMs = (options.idleTimeoutSeconds ?? DEFAULT_IDLE_TIMEOUT_SECONDS) * 1e3;
  const completionTimeoutMs = (options.completionTimeoutSeconds ?? DEFAULT_COMPLETION_TIMEOUT_SECONDS) * 1e3;
  return Effect34.gen(function* () {
    const factory = yield* SandboxFactory;
    const display = yield* Display;
    const streamEmitter = yield* AgentStreamEmitter;
    const runFork = Runtime3.runFork(yield* Effect34.runtime());
    const { hostRepoDir, iterations, hooks, prompt, branch, provider } = options;
    const { sessionStorage } = provider;
    let completionSignals;
    if (options.completionSignal === void 0) {
      completionSignals = [DEFAULT_COMPLETION_SIGNAL];
    } else if (Array.isArray(options.completionSignal)) {
      completionSignals = options.completionSignal;
    } else {
      completionSignals = [options.completionSignal];
    }
    const label = (msg) => options.name !== void 0 && options.name !== "" ? `[${options.name}] ${msg}` : msg;
    const allCommits = [];
    const allChanges = [];
    let bookmark;
    let workspaceName;
    let hasConflicts = false;
    const allIterations = [];
    let allStdout = "";
    let resolvedBranch = "";
    let iterationPreservedPath;
    const checkAbort = () => options.signal?.aborted === true ? Effect34.die(options.signal.reason) : Effect34.void;
    for (let i = 1; i <= iterations; i++) {
      yield* checkAbort();
      yield* display.status(label(`Iteration ${i}/${iterations}`), "info");
      notifyIteration(options.onIterationEvent, {
        type: "iteration_started",
        iteration: i
      });
      const sandboxResult = yield* factory.withSandbox(
        ({ hostWorktreePath, sandboxRepoPath, applyToHost, bindMountHandle }, sandbox) => withSandboxLifecycle(
          {
            hostRepoDir,
            sandboxRepoDir: sandboxRepoPath,
            hooks,
            branch,
            hostWorktreePath,
            applyToHost,
            signal: options.signal,
            timeouts: options.timeouts,
            keepSourceBranch: options.keepSourceBranch,
            vcs: options.vcs,
            branchStrategy: options.branchStrategy,
            jjStrategy: options.jjStrategy,
            jjCommandRunner: options.jjCommandRunner
          },
          sandbox,
          (ctx) => Effect34.gen(function* () {
            const iterationResumeSession = i === 1 ? options.resumeSession : void 0;
            const iterationForkSession = i === 1 ? options.forkSession : void 0;
            if (iterationResumeSession !== void 0 && iterationResumeSession !== "" && bindMountHandle && sessionStorage) {
              yield* display.status(label("Resuming session"), "info");
              yield* Effect34.tryPromise({
                try: () => sessionStorage.resumeIntoSandbox({
                  hostCwd: hostRepoDir,
                  sandboxCwd: ctx.sandboxRepoDir,
                  sessionId: iterationResumeSession,
                  handle: bindMountHandle
                }),
                catch: (e) => new SessionCaptureError({
                  message: `Session resume failed: ${e instanceof Error ? e.message : String(e)}`,
                  sessionId: iterationResumeSession
                })
              });
            }
            const fullPrompt = options.skipPromptExpansion === true ? prompt : yield* preprocessPrompt(
              prompt,
              ctx.sandbox,
              ctx.sandboxRepoDir
            );
            yield* display.status(label("Agent started"), "success");
            const textBuffer = new TextDeltaBuffer((chunk) => {
              runFork(display.textChunk(chunk));
              runFork(
                streamEmitter.emit({
                  type: "text",
                  message: chunk,
                  iteration: i,
                  timestamp: /* @__PURE__ */ new Date()
                })
              );
            });
            const onText = (text2) => {
              textBuffer.write(text2);
            };
            const onToolCall = (name, formattedArgs) => {
              textBuffer.flush();
              runFork(display.toolCall(name, formattedArgs));
              runFork(
                streamEmitter.emit({
                  type: "toolCall",
                  name,
                  formattedArgs,
                  iteration: i,
                  timestamp: /* @__PURE__ */ new Date()
                })
              );
            };
            const onRawLine = (line) => {
              runFork(
                streamEmitter.emit({
                  type: "raw",
                  line,
                  iteration: i,
                  timestamp: /* @__PURE__ */ new Date()
                })
              );
            };
            const onIdleWarning = (minutes) => {
              const msg = minutes === 1 ? "Agent idle for 1 minute" : `Agent idle for ${minutes} minutes`;
              runFork(display.status(label(msg), "warn"));
            };
            const onCompletionTimeout = (timeoutMs) => {
              runFork(
                display.status(
                  label(
                    `Completion signal seen but agent process is hanging \u2014 force-completing after ${timeoutMs / 1e3}s grace window.`
                  ),
                  "warn"
                )
              );
            };
            let contextWindow;
            const onContextWindow = (cw) => {
              contextWindow = cw;
            };
            const {
              result: agentOutput,
              sessionId,
              usage: streamUsage
            } = yield* invokeAgent(
              ctx.sandbox,
              ctx.sandboxRepoDir,
              fullPrompt,
              provider,
              idleTimeoutMs,
              completionTimeoutMs,
              completionSignals,
              onText,
              onToolCall,
              onRawLine,
              onIdleWarning,
              onCompletionTimeout,
              onContextWindow,
              options._idleWarningIntervalMs,
              iterationResumeSession,
              iterationForkSession,
              options.signal
            );
            textBuffer.dispose();
            yield* display.status(label("Agent stopped"), "info");
            let sessionFilePath;
            let usage = streamUsage;
            if (provider.captureSessions && sessionStorage && sessionId !== void 0 && sessionId !== "" && bindMountHandle) {
              yield* display.status(label("Capturing session"), "info");
              yield* Effect34.tryPromise({
                try: () => sessionStorage.captureToHost({
                  hostCwd: hostRepoDir,
                  sandboxCwd: ctx.sandboxRepoDir,
                  sessionId,
                  handle: bindMountHandle
                }),
                catch: (e) => new SessionCaptureError({
                  message: `Session capture failed: ${e instanceof Error ? e.message : String(e)}`,
                  sessionId
                })
              });
              sessionFilePath = sessionStorage.hostSessionFilePath(
                hostRepoDir,
                sessionId
              );
              if (provider.parseSessionUsage || provider.parseSessionContextWindow) {
                const content = yield* Effect34.promise(
                  () => sessionStorage.readHostSession(hostRepoDir, sessionId).catch(() => void 0)
                );
                if (content !== void 0 && content !== "") {
                  const parsedUsage = provider.parseSessionUsage?.(content);
                  if (parsedUsage) {
                    usage = parsedUsage;
                  }
                  const parsedContextWindow = provider.parseSessionContextWindow?.(content);
                  if (parsedContextWindow) {
                    contextWindow = parsedContextWindow;
                  }
                }
              }
            }
            const matchedSignal = completionSignals.find(
              (sig) => agentOutput.includes(sig)
            );
            return {
              completionSignal: matchedSignal,
              stdout: agentOutput,
              sessionId,
              sessionFilePath,
              usage,
              contextWindow
            };
          })
        )
      ).pipe(
        // A failed iteration ends the run before run() prints the context
        // window lines, so print the completed iterations' lines here.
        Effect34.tapError(
          () => Effect34.forEach(
            buildContextWindowLines(allIterations),
            (line) => display.text(line)
          )
        )
      );
      const lifecycleResult = sandboxResult.value;
      iterationPreservedPath = sandboxResult.preservedWorktreePath;
      allCommits.push(...lifecycleResult.commits);
      allChanges.push(...lifecycleResult.changes ?? []);
      bookmark = lifecycleResult.bookmark ?? bookmark;
      workspaceName = lifecycleResult.workspaceName ?? workspaceName;
      hasConflicts ||= lifecycleResult.hasConflicts === true;
      notifyIteration(options.onIterationEvent, {
        type: "iteration_completed",
        iteration: i,
        changes: lifecycleResult.changes,
        workspaceName: lifecycleResult.workspaceName
      });
      allStdout += lifecycleResult.result.stdout;
      resolvedBranch = lifecycleResult.branch;
      allIterations.push({
        sessionId: lifecycleResult.result.sessionId,
        sessionFilePath: lifecycleResult.result.sessionFilePath,
        usage: lifecycleResult.result.usage,
        contextWindow: lifecycleResult.result.contextWindow
      });
      if (lifecycleResult.result.completionSignal !== void 0) {
        yield* display.status(
          label(`Agent signaled completion after ${i} iteration(s).`),
          "success"
        );
        return {
          iterations: allIterations,
          completionSignal: lifecycleResult.result.completionSignal,
          stdout: allStdout,
          commits: allCommits,
          changes: allChanges,
          bookmark,
          workspaceName,
          hasConflicts,
          branch: resolvedBranch,
          preservedWorktreePath: iterationPreservedPath
        };
      }
    }
    yield* display.status(
      label(`Reached max iterations (${iterations}).`),
      "info"
    );
    return {
      iterations: allIterations,
      completionSignal: void 0,
      stdout: allStdout,
      commits: allCommits,
      changes: allChanges,
      bookmark,
      workspaceName,
      hasConflicts,
      branch: resolvedBranch,
      preservedWorktreePath: iterationPreservedPath
    };
  });
};

// src/PromptResolver.ts
import { FileSystem as FileSystem5 } from "@effect/platform";
import { Effect as Effect35 } from "effect";
var resolvePrompt = (options) => {
  const { prompt, promptFile } = options;
  if (prompt !== void 0 && promptFile !== void 0) {
    return Effect35.fail(
      new PromptError({
        message: "Cannot provide both prompt and promptFile"
      })
    );
  }
  if (prompt !== void 0) {
    return Effect35.succeed({ text: prompt, source: "inline" });
  }
  if (promptFile === void 0) {
    return Effect35.fail(
      new PromptError({
        message: "Must provide either prompt or promptFile. Pass prompt: '...' or promptFile: './.sandcastle/prompt.md' to run()."
      })
    );
  }
  return Effect35.gen(function* () {
    const fs = yield* FileSystem5.FileSystem;
    const text2 = yield* fs.readFileString(promptFile).pipe(
      Effect35.mapError(
        (e) => new PromptError({
          message: `Failed to read prompt from ${promptFile}: ${String(e)}`
        })
      )
    );
    return { text: text2, source: "template" };
  });
};

// src/EnvResolver.ts
import { FileSystem as FileSystem6 } from "@effect/platform";
import { Effect as Effect36 } from "effect";
import { join as join13 } from "node:path";
var ESCAPES = {
  n: "\n",
  r: "\r",
  t: "	",
  "\\": "\\"
};
var unquote2 = (value) => {
  const isDoubleQuoted = value.length >= 2 && value.startsWith('"') && value.at(-1) === '"';
  const isSingleQuoted = value.length >= 2 && value.startsWith("'") && value.at(-1) === "'";
  if (isSingleQuoted) {
    return value.slice(1, -1);
  }
  if (!isDoubleQuoted) {
    return value;
  }
  return value.slice(1, -1).replaceAll(/\\(?<escape>[nrt\\])/gu, (_, ch) => ESCAPES[ch] ?? ch);
};
var parseEnvLine = (line) => {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) {
    return void 0;
  }
  const eqIndex = trimmed.indexOf("=");
  if (eqIndex === -1) {
    return void 0;
  }
  const key = trimmed.slice(0, eqIndex).trim();
  return [key, unquote2(trimmed.slice(eqIndex + 1).trim())];
};
var parseEnvFile = (filePath) => Effect36.gen(function* () {
  const fs = yield* FileSystem6.FileSystem;
  const content = yield* fs.readFileString(filePath).pipe(Effect36.catchAll(() => Effect36.succeed(null)));
  if (content === null) {
    return {};
  }
  const entries = content.split("\n").map((line) => parseEnvLine(line)).filter((entry) => entry !== void 0);
  return Object.fromEntries(entries);
});
var resolveEnv = (repoDir) => Effect36.gen(function* () {
  const sandcastleEnv = yield* parseEnvFile(
    join13(repoDir, ".sandcastle", ".env")
  );
  const result2 = {};
  for (const [key, fileValue] of Object.entries(sandcastleEnv)) {
    const value = fileValue || (process.env[key] ?? "");
    if (value) {
      result2[key] = value;
    }
  }
  return result2;
});

// src/ErrorHandler.ts
import { Effect as Effect37 } from "effect";
var formatErrorMessage = (error) => {
  switch (error._tag) {
    case "ExecError": {
      return `Command failed in sandbox (${error.command}): ${error.message}`;
    }
    case "ExecHostError": {
      return `Command failed on host (${error.command}): ${error.message}`;
    }
    case "CopyError": {
      return `File copy failed: ${error.message}`;
    }
    case "DockerError": {
      return `Docker operation failed: ${error.message}. Is Docker running?`;
    }
    case "PodmanError": {
      return `Podman operation failed: ${error.message}. Is Podman running?`;
    }
    case "SyncError": {
      return `Git sync failed: ${error.message}`;
    }
    case "WorktreeError": {
      return `Git worktree operation failed: ${error.message}`;
    }
    case "PromptError": {
      return `Failed to resolve prompt: ${error.message}`;
    }
    case "AgentError": {
      return `Agent invocation failed: ${error.message}`;
    }
    case "ConfigDirError":
    case "InitError":
    case "AgentIdleTimeoutError":
    case "WorktreeTimeoutError":
    case "ContainerStartTimeoutError":
    case "CopyToWorktreeTimeoutError":
    case "CopyToWorktreeError":
    case "SyncInTimeoutError":
    case "HookTimeoutError":
    case "GitSetupTimeoutError":
    case "PromptExpansionTimeoutError":
    case "CommitCollectionTimeoutError":
    case "MergeToHostTimeoutError":
    case "SessionCaptureError":
    case "SyncOutPathError":
    case "CwdError":
    case "ImageNotFoundError": {
      return error.message;
    }
  }
};

// src/mergeProviderEnv.ts
var mergeProviderEnv = (options) => {
  const { resolvedEnv, agentProviderEnv, sandboxProviderEnv } = options;
  const agentKeys = Object.keys(agentProviderEnv);
  const sandboxKeys = new Set(Object.keys(sandboxProviderEnv));
  const overlapping = agentKeys.filter((k) => sandboxKeys.has(k));
  if (overlapping.length > 0) {
    throw new Error(
      `Overlapping env keys between agent provider and sandbox provider: ${overlapping.join(", ")}`
    );
  }
  return {
    ...resolvedEnv,
    ...sandboxProviderEnv,
    ...agentProviderEnv
  };
};

// src/PromptArgumentSubstitution.ts
import { Effect as Effect38 } from "effect";
var SHELL_BLOCK_PATTERN = /!`(?<command>[^`]+)`/gu;
var BUILT_IN_PROMPT_ARG_KEYS = [
  "SOURCE_BRANCH",
  "TARGET_BRANCH"
];
var PLACEHOLDER_PATTERN = /\{\{\s*(?<key>[A-Za-z_][A-Za-z0-9_]*)\s*\}\}/gu;
var placeholderKeys = (text2) => [...text2.matchAll(PLACEHOLDER_PATTERN)].map((m) => m.groups?.["key"] ?? "");
var validateNoArgsWithInlinePrompt = (args) => {
  if (Object.keys(args).length === 0) {
    return Effect38.void;
  }
  return Effect38.fail(
    new PromptError({
      message: 'promptArgs is only supported with promptFile. Inline prompts (prompt: "...") are passed to the agent as-is \u2014 interpolate values directly in JavaScript, or switch to promptFile to use {{KEY}} substitution.'
    })
  );
};
var validateNoBuiltInArgOverride = (args) => {
  for (const key of BUILT_IN_PROMPT_ARG_KEYS) {
    if (key in args) {
      return Effect38.fail(
        new PromptError({
          message: `"${key}" is a built-in prompt argument and cannot be overridden via promptArgs`
        })
      );
    }
  }
  return Effect38.void;
};
var HTML_COMMENT_PATTERN = /<!--[\s\S]*?(?:-->|$)/gu;
var markShellBlocks = (prompt) => {
  const commentRanges = [...prompt.matchAll(HTML_COMMENT_PATTERN)].map(
    (m) => [m.index, m.index + m[0].length]
  );
  return prompt.replaceAll(
    SHELL_BLOCK_PATTERN,
    (block, command, offset) => commentRanges.some(([start, end]) => offset >= start && offset < end) ? block : `!${SHELL_BLOCK_MARKER}\`${command}\``
  );
};
var sanitizeArgs = (args) => Object.fromEntries(
  Object.entries(args).map(([key, value]) => [
    key,
    typeof value === "string" ? value.replaceAll(SHELL_BLOCK_MARKER, "") : value
  ])
);
var checkReferencedArgs = (referencedKeys, args) => Effect38.gen(function* () {
  for (const key of referencedKeys) {
    if (!(key in args)) {
      return yield* new PromptError({
        message: `Prompt argument "{{${key}}}" has no matching value in promptArgs`
      });
    }
    const value = args[key];
    if (value === null || value === void 0) {
      return yield* new PromptError({
        message: `Prompt argument "{{${key}}}" has value ${value === null ? "null" : "undefined"} in promptArgs`
      });
    }
  }
});
var warnUnusedArgs = (args, referencedKeys, silentKeys) => Effect38.gen(function* () {
  const display = yield* Display;
  for (const key of Object.keys(args)) {
    if (!referencedKeys.has(key) && silentKeys?.has(key) !== true) {
      yield* display.status(
        `Prompt argument "${key}" was provided but not referenced in the prompt`,
        "warn"
      );
    }
  }
});
var substitutePromptArgs = (prompt, args, silentKeys) => {
  const markedPrompt = markShellBlocks(
    prompt.replaceAll(SHELL_BLOCK_MARKER, "")
  );
  const sanitizedArgs = sanitizeArgs(args);
  const keys = placeholderKeys(markedPrompt);
  if (keys.length === 0 && Object.keys(sanitizedArgs).length === 0) {
    return Effect38.succeed(markedPrompt);
  }
  return Effect38.gen(function* () {
    const referencedKeys = new Set(keys);
    yield* checkReferencedArgs(referencedKeys, sanitizedArgs);
    yield* warnUnusedArgs(sanitizedArgs, referencedKeys, silentKeys);
    return markedPrompt.replaceAll(
      PLACEHOLDER_PATTERN,
      (_match, key) => String(sanitizedArgs[key])
    );
  });
};

// src/Output.ts
var StructuredOutputError = class extends Error {
  tag;
  rawMatched;
  cause;
  commits;
  branch;
  preservedWorktreePath;
  /** Session ID of the iteration that produced the bad output, when available. */
  sessionId;
  /** Host path to the captured session JSONL, when the session was captured. */
  sessionFilePath;
  constructor(message, options) {
    super(message);
    this.name = "StructuredOutputError";
    this.tag = options.tag;
    this.rawMatched = options.rawMatched;
    this.cause = options.cause;
    this.commits = options.commits;
    this.branch = options.branch;
    this.preservedWorktreePath = options.preservedWorktreePath;
    this.sessionId = options.sessionId;
    this.sessionFilePath = options.sessionFilePath;
  }
};

// src/extractStructuredOutput.ts
var extractStructuredOutput = async (stdout, definition, context) => {
  if (definition._tag === "object") {
    return extractObject(stdout, definition, context);
  }
  return extractString(stdout, definition, context);
};
var extractObject = async (stdout, definition, context) => {
  const raw = findLastTagContent(stdout, definition.tag);
  if (raw === void 0) {
    throw new StructuredOutputError(
      `Structured output tag <${definition.tag}> not found in agent output`,
      { tag: definition.tag, rawMatched: void 0, ...context }
    );
  }
  const unwrapped = unwrapFences(raw.trim());
  let parsed;
  try {
    parsed = JSON.parse(unwrapped);
  } catch (error) {
    throw new StructuredOutputError(
      `Structured output tag <${definition.tag}> contains invalid JSON`,
      { tag: definition.tag, rawMatched: raw, cause: error, ...context }
    );
  }
  const result2 = await definition.schema["~standard"].validate(parsed);
  if (result2.issues) {
    throw new StructuredOutputError(
      `Structured output tag <${definition.tag}> failed schema validation`,
      {
        tag: definition.tag,
        rawMatched: raw,
        cause: result2.issues,
        ...context
      }
    );
  }
  return result2.value;
};
var extractString = (stdout, definition, context) => {
  const raw = findLastTagContent(stdout, definition.tag);
  if (raw === void 0) {
    throw new StructuredOutputError(
      `Structured output tag <${definition.tag}> not found in agent output`,
      { tag: definition.tag, rawMatched: void 0, ...context }
    );
  }
  return raw.trim();
};
var findLastTagContent = (text2, tag) => {
  const openTag = `<${tag}>`;
  const closeTag = `</${tag}>`;
  let lastContent;
  let searchFrom = 0;
  while (true) {
    const openIdx = text2.indexOf(openTag, searchFrom);
    if (openIdx === -1) {
      break;
    }
    const contentStart = openIdx + openTag.length;
    const closeIdx = text2.indexOf(closeTag, contentStart);
    if (closeIdx === -1) {
      break;
    }
    lastContent = text2.slice(contentStart, closeIdx);
    searchFrom = closeIdx + closeTag.length;
  }
  return lastContent;
};
var unwrapFences = (text2) => {
  const fenced = /^```(?:json)?\s*\n(?<body>[\s\S]*?)\n\s*```\s*$/u.exec(text2)?.groups?.body;
  if (fenced !== void 0) {
    return fenced.trim();
  }
  return text2;
};

// src/validateTimeouts.ts
import { inspect } from "node:util";
var TIMEOUTS_KEYS = [
  "copyToWorktreeMs",
  "gitSetupMs",
  "commitCollectionMs",
  "mergeToHostMs"
];
var assertPositive = (name, unit, value) => {
  if (value === void 0) {
    return;
  }
  if (typeof value !== "number" || !(value > 0)) {
    throw new Error(
      `${name} must be a positive number of ${unit}. Received: ${inspect(value)}`
    );
  }
};
var validateTimeoutOptions = (options) => {
  assertPositive("idleTimeoutSeconds", "seconds", options.idleTimeoutSeconds);
  assertPositive(
    "completionTimeoutSeconds",
    "seconds",
    options.completionTimeoutSeconds
  );
  for (const key of TIMEOUTS_KEYS) {
    assertPositive(`timeouts.${key}`, "milliseconds", options.timeouts?.[key]);
  }
};

// src/JjSandboxFactory.ts
import { Effect as Effect40, Exit as Exit2, Layer as Layer5 } from "effect";

// src/jjMetadataMounts.ts
import { mkdir as mkdir5, mkdtemp as mkdtemp3, rm as rm4, stat as stat3, writeFile as writeFile3 } from "node:fs/promises";
import { tmpdir as tmpdir3 } from "node:os";
import { join as join14 } from "node:path";
import { Effect as Effect39, Option as Option8 } from "effect";
var fsEffect = (operation) => Effect39.tryPromise({
  try: operation,
  catch: (error) => new WorktreeError({
    message: `Cannot hide jj metadata: ${String(error)}`
  })
});
var metadataOverlays = (workspacePath) => Effect39.gen(function* () {
  const dir = yield* fsEffect(
    () => mkdtemp3(join14(tmpdir3(), "sandcastle-jj-hidden-"))
  );
  const jj = join14(dir, "jj");
  yield* fsEffect(() => mkdir5(jj));
  const mounts = [
    { hostPath: jj, sandboxPath: `${SANDBOX_REPO_DIR}/.jj`, readonly: true }
  ];
  const gitPath = join14(workspacePath, ".git");
  const gitStat = yield* fsEffect(() => stat3(gitPath)).pipe(Effect39.option);
  if (Option8.isSome(gitStat)) {
    const git = join14(dir, "git");
    yield* gitStat.value.isDirectory() ? fsEffect(() => mkdir5(git)) : fsEffect(() => writeFile3(git, ""));
    mounts.push({
      hostPath: git,
      sandboxPath: `${SANDBOX_REPO_DIR}/.git`,
      readonly: true
    });
  }
  return { mounts, dir };
});
var removeMetadataOverlays = (dir) => Effect39.promise(() => rm4(dir, { recursive: true, force: true }));

// src/JjSandboxFactory.ts
var acquireWorkspace = (config) => {
  if (config.branchStrategy.type === "head") {
    return Effect40.succeed({
      path: config.hostRepoDir,
      name: "default",
      baseRev: "@"
    });
  }
  return Effect40.gen(function* () {
    const manager = yield* JjWorkspaceManager;
    return yield* manager.createWorkspace(config.hostRepoDir, {
      name: config.name,
      baseRev: config.branchStrategy.type === "branch" ? config.branchStrategy.baseBranch : void 0
    });
  }).pipe(
    Effect40.provideService(
      JjWorkspaceManager,
      jjWorkspaceManagerService(config.jjCommandRunner)
    ),
    Effect40.tap(
      (workspace) => Effect40.sync(() => {
        try {
          config.onWorkspaceCreated?.(workspace.name);
        } catch {
        }
      })
    ),
    Effect40.mapError((error) => new WorktreeError({ message: error.message }))
  );
};
var prepareWorkspace = (config, workspace) => Effect40.gen(function* () {
  if (config.branchStrategy.type !== "head" && (config.copyToWorktree?.length ?? 0) > 0) {
    yield* copyToWorktree(
      config.copyToWorktree ?? [],
      config.hostRepoDir,
      workspace.path,
      config.timeouts?.copyToWorktreeMs
    );
  }
  const hooks = config.hooks?.host?.onWorktreeReady ?? [];
  if (hooks.length > 0) {
    yield* runHostHooks(hooks, workspace.path, config.signal);
  }
});
var startMountedJj = (config, workspace, request) => startBindMountSandbox({
  provider: request.provider,
  hostRepoDir: config.hostRepoDir,
  env: config.env,
  worktreeOrRepoPath: workspace.path,
  gitMounts: request.hidden?.mounts ?? [],
  protectGit: false,
  repoDir: SANDBOX_REPO_DIR
}).pipe(
  Effect40.map(({ handle, sandbox, worktreePath }) => ({
    info: {
      hostWorktreePath: workspace.path,
      sandboxRepoPath: worktreePath,
      bindMountHandle: handle
    },
    sandbox,
    close: () => handle.close()
  }))
);
var startJjSandbox = (config, workspace, hidden) => {
  const provider = config.sandboxProvider;
  if (provider.tag === "isolated") {
    return Effect40.fail(
      new WorktreeError({
        message: "jj workspaces require a bind-mount or no-sandbox provider; isolated providers still use Git bundle transfer"
      })
    );
  }
  if (provider.tag === "bind-mount") {
    return startMountedJj(config, workspace, { provider, hidden });
  }
  return startSandbox({
    provider,
    hostRepoDir: config.hostRepoDir,
    env: config.env,
    worktreeOrRepoPath: workspace.path
  }).pipe(
    Effect40.map(({ handle, sandbox, worktreePath }) => ({
      info: { hostWorktreePath: workspace.path, sandboxRepoPath: worktreePath },
      sandbox,
      close: () => handle.close()
    }))
  );
};
var useWorkspace = (config, workspace, makeEffect) => Effect40.gen(function* () {
  yield* prepareWorkspace(config, workspace);
  return yield* Effect40.acquireUseRelease(
    config.sandboxProvider.tag === "bind-mount" ? metadataOverlays(workspace.path) : Effect40.as(Effect40.void, void 0),
    (hidden) => Effect40.acquireUseRelease(
      startJjSandbox(config, workspace, hidden),
      ({ info, sandbox }) => makeEffect(info, sandbox).pipe(
        Effect40.map((value) => ({
          value,
          preservedWorktreePath: void 0
        }))
      ),
      ({ close }) => Effect40.promise(close)
    ),
    (hidden) => hidden === void 0 ? Effect40.void : removeMetadataOverlays(hidden.dir)
  );
});
var preserveOnFailure = (config, workspace, exit) => config.branchStrategy.type !== "head" && Exit2.isFailure(exit) ? Effect40.sync(() => {
  process.stderr.write(`jj workspace preserved at ${workspace.path}
`);
}) : Effect40.void;
var withJjSandbox = (config, makeEffect) => Effect40.acquireUseRelease(
  acquireWorkspace(config),
  (workspace) => useWorkspace(config, workspace, makeEffect),
  (workspace, exit) => preserveOnFailure(config, workspace, exit)
);
var JjSandboxFactory = {
  layer: Layer5.effect(
    SandboxFactory,
    SandboxConfig.pipe(
      Effect40.map((config) => ({
        withSandbox: (makeEffect) => withJjSandbox(config, makeEffect)
      }))
    )
  )
};

// src/run.ts
var describeParserCause = (cause) => {
  if (cause === void 0) {
    return "(no parser detail)";
  }
  if (typeof cause === "string") {
    return cause;
  }
  return JSON.stringify(cause, null, 2);
};
var buildStructuredOutputRetryFeedback = (error, retriesRemaining) => {
  const raw = error.rawMatched ?? "(no matching tag was emitted)";
  const cause = describeParserCause(error.cause);
  return `Your previous response did not produce valid structured output.

Retries remaining after this attempt: ${retriesRemaining}.

Problem:
${error.message}

Parser detail:
${cause}

Previous matched output:
${raw}

Emit only a corrected <${error.tag}> block. Do not change files or run commands.`;
};
var DEFAULT_MAX_ITERATIONS = 1;
var sanitizeBranchForFilename = (branch) => branch.replaceAll(/[/\\:*?"<>|]/gu, "-");
var printFileDisplayStartup = (options) => {
  const name = options.agentName ?? "Agent";
  const label = styleText2("bold", `[${name}]`);
  const branchPart = options.branch !== void 0 && options.branch !== "" ? ` on branch ${options.branch}` : "";
  const hostRepoDir = options.hostRepoDir ?? process.cwd();
  const displayLogPath = hostRepoDir === process.cwd() ? path.relative(process.cwd(), options.logPath) : options.logPath;
  console.log(`${label} Started${branchPart}`);
  console.log(styleText2("dim", `  tail -f ${displayLogPath}`));
};
var buildLogFilename = (resolvedBranch, targetBranch, name) => {
  const sanitized = sanitizeBranchForFilename(resolvedBranch);
  const nameSuffix = name !== void 0 && name !== "" ? `-${name.toLowerCase().replaceAll(/[^a-z0-9_.-]/gu, (char) => "-".repeat(char.length))}` : "";
  if (targetBranch !== void 0 && targetBranch !== "") {
    return `${sanitizeBranchForFilename(targetBranch)}-${sanitized}${nameSuffix}.log`;
  }
  return `${sanitized}${nameSuffix}.log`;
};
var buildRunSummaryRows = (options) => ({
  Agent: options.name ?? options.agentName,
  Sandbox: options.sandboxName,
  "Max iterations": String(options.maxIterations),
  Branch: options.branch
});
var buildCompletionMessage = (completionSignal, iterationsRun) => {
  if (completionSignal !== void 0) {
    return {
      message: `Run complete: agent finished after ${iterationsRun} iteration(s).`,
      severity: "success"
    };
  }
  return {
    message: `Run complete: reached ${iterationsRun} iteration(s) without completion signal.`,
    severity: "warn"
  };
};
var buildAgentStreamHandler = (logging) => {
  const userHandler = logging.type === "file" ? logging.onAgentStreamEvent : void 0;
  const verboseSink = logging.verbose === true ? buildVerboseRawLineSink(logging) : void 0;
  if (!userHandler && !verboseSink) {
    return void 0;
  }
  return (event) => {
    if (userHandler) {
      try {
        userHandler(event);
      } catch {
      }
    }
    if (verboseSink && event.type === "raw") {
      verboseSink(event.line);
    }
  };
};
var fileEndsMidLine = (filePath) => {
  let fd;
  try {
    fd = openSync(filePath, "r");
    const { size } = fstatSync(fd);
    if (size === 0) {
      return false;
    }
    const lastByte = Buffer.alloc(1);
    readSync(fd, lastByte, 0, 1, size - 1);
    return lastByte[0] !== 10;
  } catch {
    return false;
  } finally {
    if (fd !== void 0) {
      closeSync(fd);
    }
  }
};
var buildVerboseRawLineSink = (logging) => {
  if (logging.type === "file") {
    const logPath = logging.path;
    try {
      mkdirSync(path.dirname(logPath), { recursive: true });
    } catch {
    }
    return (line) => {
      try {
        const prefix = fileEndsMidLine(logPath) ? "\n" : "";
        appendFileSync(logPath, `${prefix + line}
`);
      } catch {
      }
    };
  }
  return (line) => {
    process.stdout.write(`${line}
`);
  };
};
var validateBranchOptions = (options, branchType) => {
  if (branchType === "head" && options.sandbox.tag === "isolated") {
    throw new Error(
      "head branch strategy is not supported with isolated providers"
    );
  }
  if (branchType === "head" && options.copyToWorktree && options.copyToWorktree.length > 0) {
    throw new Error(
      "copyToWorktree is not supported with head branch strategy. In head mode the host working directory is bind-mounted directly."
    );
  }
};
var validateSessionOptions = (options, maxIterations) => {
  const isResuming = options.resumeSession !== void 0 && options.resumeSession !== "";
  if (isResuming && maxIterations > 1) {
    throw new Error(
      "resumeSession cannot be combined with maxIterations > 1. Resume applies to iteration 1 only; multi-iteration resume semantics are not supported."
    );
  }
  if (options.forkSession === true && !isResuming) {
    throw new Error(
      "forkSession requires resumeSession. Use RunResult.fork(prompt) to fork the last captured session."
    );
  }
  if (options.forkSession === true) {
    assertForkSupported(options.agent);
  }
  return isResuming;
};
var validateOutputOptions = (options, maxIterations) => {
  if (options.output && maxIterations !== 1) {
    throw new Error(
      "output requires maxIterations to be 1. Structured output is only supported for single-iteration runs."
    );
  }
  const outputMaxRetries = options.output?.maxRetries ?? 0;
  if (outputMaxRetries < 0 || !Number.isInteger(outputMaxRetries)) {
    throw new Error(
      `output.maxRetries must be a non-negative integer. Received: ${outputMaxRetries}`
    );
  }
  if (outputMaxRetries > 0 && !options.agent.sessionStorage) {
    throw new Error(
      `output.maxRetries requires an agent provider that supports session resumption. The "${options.agent.name}" provider does not. Use an agent provider that supports resume, or set maxRetries to 0.`
    );
  }
  return outputMaxRetries;
};
var buildAgentPrompt = (input) => Effect41.gen(function* () {
  if (input.isInlinePrompt) {
    yield* validateNoArgsWithInlinePrompt(input.userArgs);
    return input.rawPrompt;
  }
  yield* validateNoBuiltInArgOverride(input.userArgs);
  const effectiveArgs = {
    SOURCE_BRANCH: input.sourceBranch,
    TARGET_BRANCH: input.targetBranch,
    ...input.userArgs
  };
  const builtInArgKeysSet = new Set(BUILT_IN_PROMPT_ARG_KEYS);
  return yield* substitutePromptArgs(
    input.rawPrompt,
    effectiveArgs,
    builtInArgKeysSet
  );
});
var reportRunEnd = (result2) => Effect41.gen(function* () {
  const d = yield* Display;
  const completion = buildCompletionMessage(
    result2.completionSignal,
    result2.iterations.length
  );
  yield* d.status(completion.message, completion.severity);
  for (const line of buildContextWindowLines(result2.iterations)) {
    yield* d.text(line);
  }
});
var followUpRun = (options, result2, kind) => async (followUpPrompt, followUpOptions) => {
  const lastIteration = result2.iterations.at(-1);
  if (lastIteration?.sessionId === void 0 || lastIteration.sessionId === "") {
    throw new Error(`Cannot ${kind}: no sessionId was captured`);
  }
  return run({
    ...options,
    // The follow-up prompt is inline: drop the template's arguments.
    promptArgs: void 0,
    // The follow-up prompt is new: structured output is opt-in per call.
    output: void 0,
    ...followUpOptions,
    prompt: followUpPrompt,
    promptFile: void 0,
    maxIterations: 1,
    resumeSession: lastIteration.sessionId,
    ...kind === "fork" ? { forkSession: true } : {}
  });
};
var resolveRunHostRepoDir = async (options, isResuming) => {
  const hostRepoDir = await Effect41.runPromise(
    resolveCwd(options.cwd).pipe(Effect41.provide(NodeContext.layer))
  );
  if (isResuming && options.resumeSession !== void 0) {
    await assertResumeSessionExists({
      provider: options.agent,
      sandboxTag: options.sandbox.tag,
      hostRepoDir,
      resumeSession: options.resumeSession
    });
  }
  return hostRepoDir;
};
var resolveBranchStrategy = (options) => options.branchStrategy ?? (options.sandbox.tag === "isolated" ? { type: "merge-to-head" } : { type: "head" });
var resolveRunPrompt = async (options) => {
  const resolved = await Effect41.runPromise(
    resolvePrompt({
      prompt: options.prompt,
      promptFile: options.promptFile
    }).pipe(Effect41.provide(NodeContext.layer))
  );
  if (options.output && !resolved.text.includes(`<${options.output.tag}>`)) {
    throw new Error(
      `output tag <${options.output.tag}> not found in the resolved prompt. The caller must instruct the agent to emit the configured tag.`
    );
  }
  return {
    rawPrompt: resolved.text,
    isInlinePrompt: resolved.source === "inline"
  };
};
var resolveRunBranches = async ({
  options,
  branchStrategy,
  hostRepoDir,
  vcs
}) => {
  const branch = branchStrategy.type === "branch" ? branchStrategy.branch : void 0;
  const currentHostBranch = vcs === "jj" ? "@" : await Effect41.runPromise(getCurrentBranch(hostRepoDir));
  return {
    currentHostBranch,
    // When in merge-to-head mode, generate a temporary branch name.
    // In head mode, use the host's current branch directly (no worktree).
    resolvedBranch: branchStrategy.type === "head" ? currentHostBranch : branch ?? generateTempBranchName(options.name),
    // When using a temp branch, prefix the log filename with the target branch
    // (the host's current branch) so developers can tell which branch was targeted.
    targetBranch: branchStrategy.type === "merge-to-head" ? currentHostBranch : void 0,
    // In head mode, pass the host branch so SandboxLifecycle skips the merge step.
    // In merge-to-head mode, branch is undefined (triggers merge). In branch mode, it's the explicit branch.
    orchestrateBranch: branchStrategy.type === "head" ? currentHostBranch : branch
  };
};
var resolveRunEnv = async (options, hostRepoDir) => mergeProviderEnv({
  resolvedEnv: await Effect41.runPromise(
    resolveEnv(hostRepoDir).pipe(Effect41.provide(NodeContext.layer))
  ),
  agentProviderEnv: options.agent.env,
  sandboxProviderEnv: options.sandbox.env
});
var resolveRunLogging = (options, hostRepoDir, { resolvedBranch, targetBranch }) => options.logging ?? {
  type: "file",
  path: join15(
    hostRepoDir,
    ".sandcastle",
    "logs",
    buildLogFilename(resolvedBranch, targetBranch, options.name)
  )
};
var buildDisplayLayer = ({
  options,
  hostRepoDir,
  branches,
  logging
}) => {
  if (logging.type !== "file") {
    return ClackDisplay.layer;
  }
  printFileDisplayStartup({
    logPath: logging.path,
    agentName: options.name,
    branch: branches.resolvedBranch,
    hostRepoDir
  });
  return Layer6.provide(FileDisplay.layer(logging.path), NodeFileSystem.layer);
};
var buildRunLayer = (setup) => {
  const { options, hostRepoDir, branchStrategy, branches, env } = setup;
  const displayLayer = buildDisplayLayer(setup);
  const factoryLayer = Layer6.provide(
    setup.vcs === "jj" ? JjSandboxFactory.layer : WorktreeDockerSandboxFactory.layer,
    Layer6.mergeAll(
      Layer6.succeed(SandboxConfig, {
        env,
        hostRepoDir,
        copyToWorktree: options.copyToWorktree,
        name: options.name,
        // Create the worktree on the temp branch already shown to the user,
        // rather than letting WorktreeManager generate a second name.
        tempBranch: branchStrategy.type === "merge-to-head" ? branches.resolvedBranch : void 0,
        sandboxProvider: options.sandbox,
        branchStrategy,
        vcs: setup.vcs === "jj" ? "jj" : void 0,
        jjCommandRunner: options.jjCommandRunner,
        onWorkspaceCreated: options.onWorkspaceCreated,
        hooks: options.hooks,
        signal: options.signal,
        timeouts: options.timeouts
      }),
      NodeFileSystem.layer,
      displayLayer
    )
  );
  return Layer6.mergeAll(
    factoryLayer,
    displayLayer,
    agentStreamEmitterLayer(buildAgentStreamHandler(setup.logging))
  );
};
var orchestrateOptions = (setup, resolvedPrompt) => ({
  hostRepoDir: setup.hostRepoDir,
  iterations: setup.maxIterations,
  hooks: setup.options.hooks,
  prompt: setup.vcs === "jj" ? `${resolvedPrompt}

Sandcastle manages Jujutsu workspaces on the host. Edit files in this workspace; do not run git or jj commands.` : resolvedPrompt,
  branch: setup.branches.orchestrateBranch,
  provider: setup.options.agent,
  completionSignal: setup.options.completionSignal,
  idleTimeoutSeconds: setup.options.idleTimeoutSeconds,
  completionTimeoutSeconds: setup.options.completionTimeoutSeconds,
  name: setup.options.name,
  resumeSession: setup.options.resumeSession,
  forkSession: setup.options.forkSession,
  signal: setup.options.signal,
  skipPromptExpansion: setup.isInlinePrompt,
  timeouts: setup.options.timeouts,
  vcs: setup.vcs === "jj" ? "jj" : void 0,
  branchStrategy: setup.branchStrategy,
  jjStrategy: setup.options.jjStrategy,
  jjCommandRunner: setup.options.jjCommandRunner,
  onIterationEvent: setup.options.onIterationEvent
});
var runIterations = (setup) => Effect41.gen(function* () {
  const { options, maxIterations, branches, rawPrompt, isInlinePrompt } = setup;
  const d = yield* Display;
  yield* d.intro(options.name ?? "sandcastle");
  const rows = buildRunSummaryRows({
    name: options.name,
    agentName: options.agent.name,
    sandboxName: options.sandbox.name,
    maxIterations,
    branch: branches.resolvedBranch
  });
  yield* d.summary("Sandcastle Run", rows);
  const resolvedPrompt = yield* buildAgentPrompt({
    rawPrompt,
    isInlinePrompt,
    userArgs: options.promptArgs ?? {},
    sourceBranch: branches.resolvedBranch,
    targetBranch: branches.currentHostBranch
  });
  const orchestrateResult = yield* orchestrate(
    orchestrateOptions(setup, resolvedPrompt)
  );
  yield* reportRunEnd(orchestrateResult);
  return orchestrateResult;
});
var executeRun = async (setup) => {
  const baseEffect = runIterations(setup);
  const withErrorLog = setup.logging.type === "file" ? baseEffect.pipe(
    Effect41.tapError(
      (error) => Effect41.gen(function* () {
        const d = yield* Display;
        yield* d.status(formatErrorMessage(error), "error");
      })
    )
  ) : baseEffect;
  const runLayer = buildRunLayer(setup);
  try {
    return await Effect41.runPromise(withErrorLog.pipe(Effect41.provide(runLayer)));
  } catch (error) {
    setup.options.signal?.throwIfAborted();
    throw error;
  }
};
var withStructuredOutput = async (options, baseResult, outputMaxRetries) => {
  const lastIteration = baseResult.iterations.at(-1);
  try {
    const output = await extractStructuredOutput(
      baseResult.stdout,
      options.output,
      {
        commits: baseResult.commits,
        branch: baseResult.branch,
        preservedWorktreePath: baseResult.preservedWorktreePath,
        sessionId: lastIteration?.sessionId,
        sessionFilePath: lastIteration?.sessionFilePath
      }
    );
    return { ...baseResult, output };
  } catch (error) {
    if (error instanceof StructuredOutputError && outputMaxRetries > 0 && error.sessionId !== void 0) {
      const retriesRemainingAfter = outputMaxRetries - 1;
      const retryOutput = {
        ...options.output,
        maxRetries: retriesRemainingAfter
      };
      return run({
        ...options,
        prompt: buildStructuredOutputRetryFeedback(
          error,
          retriesRemainingAfter
        ),
        promptFile: void 0,
        promptArgs: void 0,
        resumeSession: error.sessionId,
        forkSession: false,
        output: retryOutput
      });
    }
    throw error;
  }
};
var finishRun = async ({
  options,
  result: result2,
  logging,
  outputMaxRetries
}) => {
  const baseResult = {
    ...result2,
    logFilePath: logging.type === "file" ? logging.path : void 0,
    resume: followUpRun(options, result2, "resume"),
    fork: followUpRun(options, result2, "fork")
  };
  const { output } = options;
  if (!output) {
    return baseResult;
  }
  return withStructuredOutput(
    { ...options, output },
    baseResult,
    outputMaxRetries
  );
};
var validateJjRepo = async (vcs, hostRepoDir, runner) => {
  if (vcs !== "jj") {
    return;
  }
  await Effect41.runPromise(
    Effect41.gen(function* () {
      const jj = yield* JjWorkspaceManager;
      yield* jj.validate(hostRepoDir);
    }).pipe(Effect41.provide(jjWorkspaceManagerLayer(runner)))
  );
};
async function run(options) {
  options.signal?.throwIfAborted();
  const { maxIterations = DEFAULT_MAX_ITERATIONS } = options;
  const branchStrategy = resolveBranchStrategy(options);
  validateTimeoutOptions(options);
  validateBranchOptions(options, branchStrategy.type);
  const isResuming = validateSessionOptions(options, maxIterations);
  const outputMaxRetries = validateOutputOptions(options, maxIterations);
  const hostRepoDir = await resolveRunHostRepoDir(options, isResuming);
  const vcs = options.vcs ?? "git";
  await validateJjRepo(vcs, hostRepoDir, options.jjCommandRunner);
  const { rawPrompt, isInlinePrompt } = await resolveRunPrompt(options);
  const env = await resolveRunEnv(options, hostRepoDir);
  const branches = await resolveRunBranches({
    options,
    branchStrategy,
    hostRepoDir,
    vcs
  });
  const logging = resolveRunLogging(options, hostRepoDir, branches);
  const result2 = await executeRun({
    options,
    branchStrategy,
    hostRepoDir,
    vcs,
    maxIterations,
    branches,
    logging,
    env,
    rawPrompt,
    isInlinePrompt
  });
  return finishRun({ options, result: result2, logging, outputMaxRetries });
}

// src/interactive.ts
import { NodeContext as NodeContext2, NodeFileSystem as NodeFileSystem2 } from "@effect/platform-node";

// src/nativeSandboxProvider.ts
var nativeProviders = /* @__PURE__ */ new WeakSet();
var markNativeSandboxProvider = (provider) => {
  nativeProviders.add(provider);
  return provider;
};

// src/interactive.ts
import * as clack2 from "@clack/prompts";
import { Effect as Effect43, Layer as Layer7 } from "effect";

// src/boundedTail.ts
var MAX_TAIL_CHARS = 64 * 1024;
var BoundedTail = class {
  items = [];
  totalChars = 0;
  maxChars;
  separator;
  /**
   * @param maxChars Maximum length of the joined tail. Defaults to {@link MAX_TAIL_CHARS}.
   * @param separator String placed between items by {@link toString}. Must match
   *   how the caller would otherwise have joined the accumulated chunks (e.g.
   *   `"\n"` for line streams, `""` for raw chunk streams).
   */
  constructor(maxChars = MAX_TAIL_CHARS, separator = "") {
    this.maxChars = maxChars;
    this.separator = separator;
  }
  /** Append one item to the tail, evicting oldest items to stay within budget. */
  push(item) {
    const bounded = item.length > this.maxChars ? item.slice(item.length - this.maxChars) : item;
    this.totalChars += bounded.length + (this.items.length > 0 ? this.separator.length : 0);
    this.items.push(bounded);
    while (this.totalChars > this.maxChars && this.items.length > 1) {
      const dropped = this.items.shift();
      if (dropped === void 0) {
        break;
      }
      this.totalChars -= dropped.length + this.separator.length;
    }
  }
  /** Join the retained tail into a single string (length ≤ `maxChars`). */
  toString() {
    return this.items.join(this.separator);
  }
};

// src/raceAbortSignal.ts
import { Deferred as Deferred3, Effect as Effect42, Runtime as Runtime4 } from "effect";

// src/createSandbox.ts
import { NodeContext as NodeContext3, NodeFileSystem as NodeFileSystem3 } from "@effect/platform-node";
import { Effect as Effect45, Layer as Layer8, Ref as Ref2 } from "effect";

// src/AgentProvider.ts
import { dirname as dirname9, join as join17, posix as posix6, relative as relative5 } from "node:path";

// src/SessionStore.ts
import { access as access2, mkdir as mkdir6, readFile as readFile5, readdir as readdir2, writeFile as writeFile4 } from "node:fs/promises";
import { dirname as dirname8, join as join16, posix as posix5 } from "node:path";
var homeDir = () => process.env.HOME ?? "~";
var firstExistingPath = async (paths) => {
  const [head, ...rest] = paths;
  if (head === void 0) {
    return void 0;
  }
  return await pathExists(head) ? head : firstExistingPath(rest);
};
var pathExists = async (path2) => {
  try {
    await access2(path2);
    return true;
  } catch {
    return false;
  }
};
var DEFAULT_SANDBOX_DIRS = { home: "/home/agent", tmp: "/tmp" };
var sandboxDirsOf = (handle) => ({
  home: handle.sandboxHomedir ?? DEFAULT_SANDBOX_DIRS.home,
  tmp: handle.sandboxTmpdir ?? DEFAULT_SANDBOX_DIRS.tmp
});
var opencodeHostSessionsDir = () => join16(homeDir(), ".local", "share", "opencode", "sandcastle-sessions");
var opencodeHostDatabase = () => join16(homeDir(), ".local", "share", "opencode", "opencode.db");
var sandboxCommandError = (command, result2) => new Error(
  `\`${command}\` exited with code ${result2.exitCode}: ${result2.stderr.trim()}`
);
var captureSessionFile = (layout) => async (transfer) => {
  const { hostCwd, sandboxCwd, sessionId, handle } = transfer;
  const source = layout.sandboxPath(
    sandboxCwd,
    sessionId,
    sandboxDirsOf(handle)
  );
  if (layout.sandboxExport !== void 0) {
    const command = layout.sandboxExport(sessionId, source);
    const result2 = await handle.exec(command, { cwd: sandboxCwd });
    if (result2.exitCode !== 0) {
      throw sandboxCommandError(command, result2);
    }
  }
  const target = layout.hostPath(hostCwd, sessionId);
  await mkdir6(dirname8(target), { recursive: true });
  await handle.copyFileOut(source, target);
  if (layout.rewrite !== void 0) {
    const content = await readFile5(target, "utf8");
    await writeFile4(target, layout.rewrite(content, sandboxCwd, hostCwd));
  }
};
var resumeSessionFile = (layout) => async (transfer) => {
  const { hostCwd, sandboxCwd, sessionId, handle } = transfer;
  const source = layout.hostPath(hostCwd, sessionId);
  const target = layout.sandboxPath(
    sandboxCwd,
    sessionId,
    sandboxDirsOf(handle)
  );
  const dir = JSON.stringify(posix5.dirname(target));
  if (layout.rewrite === void 0) {
    await handle.exec(`mkdir -p ${dir}`);
    await handle.copyFileIn(source, target);
    if (layout.sandboxImport !== void 0) {
      const command = layout.sandboxImport(sessionId, target);
      const result3 = await handle.exec(command, { cwd: sandboxCwd });
      if (result3.exitCode !== 0) {
        throw sandboxCommandError(command, result3);
      }
    }
    return;
  }
  const content = await readFile5(source, "utf8");
  const result2 = await handle.exec(
    `mkdir -p ${dir} && cat > ${JSON.stringify(target)}`,
    { stdin: layout.rewrite(content, hostCwd, sandboxCwd) }
  );
  if (result2.exitCode !== 0) {
    throw new Error(`writing ${target} failed: ${result2.stderr}`);
  }
};
var makeSessionFileStorage = (layout) => ({
  hostSessionFilePath: (cwd2, id) => layout.hostPath(cwd2, id),
  existsOnHost: async (cwd2, id) => pathExists(layout.hostPath(cwd2, id)),
  readHostSession: async (cwd2, id) => {
    const path2 = layout.hostPath(cwd2, id);
    return await pathExists(path2) ? readFile5(path2, "utf8") : void 0;
  },
  findByIdOnHost: async (id) => {
    let subdirs = [];
    try {
      subdirs = await readdir2(layout.hostRoot);
    } catch {
    }
    return {
      path: await firstExistingPath(layout.hostPathsById(id, subdirs)),
      searchedRoot: layout.hostRoot
    };
  },
  captureToHost: captureSessionFile(layout),
  resumeIntoSandbox: resumeSessionFile(layout)
});

// src/AgentProvider.ts
var shellEscape = (s) => `'${s.replaceAll("'", String.raw`'\''`)}'`;
var contextWindowEvent = (input, ...cacheBuckets) => {
  if (typeof input !== "number") return [];
  let tokens = input;
  for (const n of cacheBuckets) if (typeof n === "number") tokens += n;
  return tokens > 0 ? [{ type: "context_window", contextWindow: { tokens } }] : [];
};
var messageField = (value) => typeof value === "object" && value !== null && "message" in value && typeof value.message === "string" ? value.message : void 0;
var extractErrorMessage = (obj) => {
  if (typeof obj !== "object" || obj === null) {
    return void 0;
  }
  const err = "error" in obj ? obj.error : void 0;
  if (typeof err === "string") {
    return err;
  }
  if (typeof err === "object" && err !== null) {
    const nested = messageField(err) ?? ("data" in err ? messageField(err.data) : void 0);
    if (nested !== void 0) {
      return nested;
    }
  }
  return messageField(obj);
};
var CURSOR_PRINT_PROMPT_MAX_BYTES = 120 * 1024;
var OPENCODE_TOOL_ARG_FIELDS = {
  bash: "command",
  webfetch: "url",
  task: "description"
};
var parseOpenCodeStreamLine = (line) => {
  if (!line.startsWith("{")) return [];
  try {
    const obj = JSON.parse(line);
    const { part } = obj;
    if (obj.type === "step_start" && typeof obj.sessionID === "string") {
      return [{ type: "session_id", sessionId: obj.sessionID }];
    }
    if (obj.type === "step_finish" && part?.tokens) {
      const t = part.tokens;
      return contextWindowEvent(t.input, t.cache?.read, t.cache?.write);
    }
    if (obj.type === "text" && part?.type === "text" && typeof part.text === "string") {
      return [
        { type: "text", text: part.text },
        { type: "result", result: part.text }
      ];
    }
    if (obj.type === "tool_use" && part?.type === "tool") {
      if (typeof part.tool !== "string") return [];
      const state = part.state;
      if (state?.status !== "completed") return [];
      const { input } = state;
      if (!input) return [];
      const argField = OPENCODE_TOOL_ARG_FIELDS[part.tool];
      const argValue = argField === void 0 ? void 0 : input[argField];
      const args = typeof argValue === "string" ? argValue : JSON.stringify(input);
      return [{ type: "tool_call", name: part.tool, args }];
    }
    if (obj.type === "error") {
      const msg = extractErrorMessage(obj);
      return msg ? [{ type: "error", message: msg }] : [];
    }
  } catch {
  }
  return [];
};
var makeOpenCodeSessionStorage = (options) => {
  const hostDir = options?.sessionStorage?.hostSessionsDir ?? opencodeHostSessionsDir();
  const exportDirOverride = options?.sessionStorage?.sandboxExportDir;
  const hostPath = (id) => join17(hostDir, `${id}.json`);
  return makeSessionFileStorage({
    hostRoot: hostDir,
    hostPath: (_cwd, id) => hostPath(id),
    // A no-sandbox run resumes from OpenCode's own database, which can't be
    // queried by id from here; OpenCode reports an unknown id itself.
    hostPathsById: (id) => [hostPath(id), opencodeHostDatabase()],
    sandboxPath: (_cwd, id, dirs) => posix6.join(exportDirOverride ?? dirs.tmp, `${id}.json`),
    sandboxExport: (id, path2) => `opencode export ${shellEscape(id)} > ${shellEscape(path2)}`,
    sandboxImport: (_id, path2) => `opencode import ${shellEscape(path2)}`
  });
};
var opencode = (model, options) => ({
  name: "opencode",
  env: options?.env ?? {},
  captureSessions: options?.captureSessions ?? true,
  sessionStorage: makeOpenCodeSessionStorage(options),
  buildPrintCommand({
    prompt,
    dangerouslySkipPermissions,
    resumeSession,
    forkSession
  }) {
    const variantFlag = options?.variant ? ` --variant ${shellEscape(options.variant)}` : "";
    const agentFlag = options?.agent ? ` --agent ${shellEscape(options.agent)}` : "";
    const permissionsFlag = dangerouslySkipPermissions ? " --dangerously-skip-permissions" : "";
    const sessionFlags = resumeSession === void 0 ? "" : ` --session ${shellEscape(resumeSession)}${forkSession === true ? " --fork" : ""}`;
    return {
      command: `opencode run --format json --model ${shellEscape(model)}${variantFlag}${agentFlag}${permissionsFlag}${sessionFlags} ${shellEscape(prompt)}`
    };
  },
  buildInteractiveArgs({ prompt }) {
    const args = ["opencode", "--model", model];
    if (options?.agent) args.push("--agent", options.agent);
    if (prompt) args.push("--prompt", prompt);
    return args;
  },
  parseStreamLine(line) {
    return parseOpenCodeStreamLine(line);
  }
});
var COPILOT_PRINT_PROMPT_MAX_BYTES = 120 * 1024;

// src/resolveSandboxPrompt.ts
import { Effect as Effect44 } from "effect";

// src/createWorktree.ts
import { NodeContext as NodeContext4, NodeFileSystem as NodeFileSystem4 } from "@effect/platform-node";
import { Effect as Effect46, Layer as Layer9 } from "effect";

// src/NativeSandboxUnavailableError.ts
var NativeSandboxUnavailableError2 = NativeSandboxUnavailableError;

// src/SandboxProvider.ts
var createBindMountSandboxProvider = (config) => ({
  tag: "bind-mount",
  name: config.name,
  env: config.env ?? {},
  sandboxHomedir: config.sandboxHomedir,
  create: config.create
});

// src/sandboxes/bwrap.ts
import { spawn as spawn2 } from "node:child_process";
import { once } from "node:events";
import { NodeFileSystem as NodeFileSystem5 } from "@effect/platform-node";
import { Effect as Effect50 } from "effect";

// src/bwrapSandbox.ts
import { join as join18, posix as posix8 } from "node:path";
import { FileSystem as FileSystem9 } from "@effect/platform";
import { Effect as Effect49, Option as Option10 } from "effect";

// src/hostPathToolchain.ts
import { homedir as homedir2 } from "node:os";
import { posix as posix7 } from "node:path";
import { FileSystem as FileSystem7 } from "@effect/platform";
import { Config, Effect as Effect47, Option as Option9 } from "effect";
var isWithin2 = (path2, root) => root === "/" || path2 === root || path2.startsWith(`${root}/`);
var isWithinAny = (path2, roots) => roots.some((root) => isWithin2(path2, root));
var isHomeOrAncestor = (path2, home) => isWithin2(home, path2);
var normalizeEntry = (entry) => {
  const normalized = posix7.normalize(entry);
  return normalized.length > 1 && normalized.endsWith("/") ? normalized.slice(0, -1) : normalized;
};
var realPathOf2 = (fs, path2) => Effect47.option(fs.realPath(path2));
var isInNodeModules = (dir) => dir.split("/").includes("node_modules");
var installRootOf = (fs, file, home) => Effect47.gen(function* () {
  const fileDir = posix7.dirname(file);
  let dir = fileDir;
  while (isInNodeModules(dir) && !isHomeOrAncestor(dir, home)) {
    const hasPackageJson = yield* fs.exists(posix7.join(dir, "package.json")).pipe(Effect47.orElseSucceed(() => false));
    if (hasPackageJson) {
      return dir;
    }
    dir = posix7.dirname(dir);
  }
  return fileDir;
});
var isRepoRoot = (fs, dir) => fs.exists(posix7.join(dir, ".git")).pipe(Effect47.orElseSucceed(() => false));
var symlinkTargetsIn = (fs, dir) => Effect47.gen(function* () {
  const names = yield* fs.readDirectory(dir).pipe(Effect47.orElseSucceed(() => []));
  const targets = yield* Effect47.forEach(
    names,
    (name) => Effect47.gen(function* () {
      const entry = posix7.join(dir, name);
      const link = yield* Effect47.option(fs.readLink(entry));
      return Option9.isSome(link) ? yield* realPathOf2(fs, entry) : Option9.none();
    }),
    { concurrency: 32 }
  );
  return targets.flatMap((t) => Option9.isSome(t) ? [t.value] : []);
});
var isRefused = (path2, rules) => isHomeOrAncestor(path2, rules.home) || isWithinAny(path2, rules.deniedRoots);
var acceptEntry = (fs, entry, rules) => isRefused(entry, rules) ? Effect47.succeed(Option9.none()) : realPathOf2(fs, entry).pipe(
  Effect47.map(Option9.filter((real) => !isRefused(real, rules))),
  Effect47.map(Option9.map((real) => ({ entry, real })))
);
var installRootsIn = (fs, dir, rules) => Effect47.gen(function* () {
  const targets = (yield* symlinkTargetsIn(fs, dir)).filter(
    (target) => !isWithin2(target, dir) && !isWithinAny(target, rules.coveredRoots)
  );
  const roots = yield* Effect47.all(
    targets.map((target) => installRootOf(fs, target, rules.home))
  );
  return yield* Effect47.filter(
    roots.filter((root) => !isRefused(root, rules)),
    (root) => Effect47.map(isRepoRoot(fs, root), (isRepo) => !isRepo)
  );
});
var outermost = (dirs) => {
  const unique = [...new Set(dirs)];
  return unique.filter(
    (dir) => !unique.some((other) => other !== dir && isWithin2(dir, other))
  );
};
var resolveHostPathToolchain = (input) => Effect47.gen(function* () {
  const fs = yield* FileSystem7.FileSystem;
  const rules = { ...input, home: normalizeEntry(input.home) };
  const entries = [
    ...new Set(
      input.path.split(":").filter((entry) => entry.startsWith("/")).map((entry) => normalizeEntry(entry))
    )
  ];
  const accepted = (yield* Effect47.all(
    entries.map((entry) => acceptEntry(fs, entry, rules))
  )).flatMap((a) => Option9.isSome(a) ? [a.value] : []);
  const uncovered = accepted.filter(
    (a) => !isWithinAny(a.real, rules.coveredRoots)
  );
  const installRoots = yield* Effect47.all(
    [...new Set(accepted.map((a) => a.real))].map(
      (dir) => installRootsIn(fs, dir, rules)
    )
  );
  return {
    pathEntries: accepted.map((a) => a.entry),
    readableDirs: outermost([
      ...uncovered.map((a) => a.real),
      ...installRoots.flat()
    ]),
    symlinks: uncovered.filter(
      (a) => a.real !== a.entry && !isWithinAny(a.entry, rules.coveredRoots)
    ).map((a) => ({ path: a.entry, target: a.real }))
  };
});
var hostPathToolchainFromEnv = (roots) => Effect47.gen(function* () {
  const path2 = yield* Config.string("PATH").pipe(Config.withDefault(""));
  return yield* resolveHostPathToolchain({ path: path2, home: homedir2(), ...roots });
}).pipe(Effect47.orDie);

// src/identityMounts.ts
var resolveIdentityMounts = (provider, mounts, sandboxHomedir) => resolveUserMounts(mounts, sandboxHomedir).map((resolved, i) => {
  if (resolved.sandboxPath !== resolved.hostPath) {
    const given = mounts[i];
    throw new Error(
      `${provider}() mounts appear at their host path, so sandboxPath must equal hostPath: got hostPath ${given?.hostPath ?? resolved.hostPath} (resolved to ${resolved.hostPath}) and sandboxPath ${given?.sandboxPath ?? resolved.sandboxPath} (resolved to ${resolved.sandboxPath}).`
    );
  }
  return {
    hostPath: resolved.hostPath,
    readonly: resolved.readonly === true
  };
});

// src/bwrapPreflight.ts
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
var INSTALL_COMMANDS = [
  { ids: ["debian", "ubuntu"], command: "sudo apt install bubblewrap" },
  {
    ids: ["fedora", "rhel", "centos", "rocky", "almalinux", "amzn"],
    command: "sudo dnf install bubblewrap"
  },
  {
    ids: ["arch", "manjaro", "endeavouros"],
    command: "sudo pacman -S bubblewrap"
  },
  { ids: ["alpine"], command: "sudo apk add bubblewrap" },
  {
    ids: ["opensuse", "suse", "sles", "opensuse-leap", "opensuse-tumbleweed"],
    command: "sudo zypper install bubblewrap"
  }
];
var distroIds = (osRelease) => {
  const field = (name) => {
    const match = new RegExp(`^${name}=(.*)$`, "mu").exec(osRelease);
    return (match?.[1] ?? "").replaceAll(/["']/gu, "").trim();
  };
  return [field("ID"), ...field("ID_LIKE").split(/\s+/u)].map((id) => id.toLowerCase()).filter((id) => id !== "");
};
var readOsRelease = () => {
  for (const file of ["/etc/os-release", "/usr/lib/os-release"]) {
    try {
      return readFileSync(file, "utf8");
    } catch {
    }
  }
  return "";
};
var installCommand = (osRelease) => {
  for (const id of distroIds(osRelease)) {
    const known = INSTALL_COMMANDS.find((entry) => entry.ids.includes(id));
    if (known !== void 0) {
      return known.command;
    }
  }
  return void 0;
};
var notInstalled = () => {
  const command = installCommand(readOsRelease());
  if (command !== void 0) {
    return {
      message: `bwrap() needs Bubblewrap, and \`bwrap\` isn't on PATH. Install it with: ${command}`,
      fixCommand: command
    };
  }
  const list = INSTALL_COMMANDS.map((entry) => `  ${entry.command}`).join("\n");
  return {
    message: `bwrap() needs Bubblewrap, and \`bwrap\` isn't on PATH. Install the \`bubblewrap\` package with your distro's package manager:
${list}`
  };
};
var userNamespacesBlocked = (stderr) => {
  const profile = [
    "abi <abi/4.0>,",
    "include <tunables/global>",
    "profile bwrap %s flags=(unconfined) {",
    "  userns,",
    "}"
  ].join(String.raw`\n`);
  const fixCommand = `printf '${profile}\\n' "$(command -v bwrap)" | sudo tee /etc/apparmor.d/bwrap >/dev/null && sudo apparmor_parser -r /etc/apparmor.d/bwrap`;
  return {
    message: `bwrap() can't start a sandbox: this kernel blocks unprivileged user namespaces (Ubuntu 24.04+ restricts them with AppArmor). Bubblewrap said: ${stderr.trim()}
Fix it by giving bwrap an AppArmor profile that allows user namespaces:
  ${fixCommand}
Or, more bluntly, allow them for every program: sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0`,
    fixCommand
  };
};
var probe = () => {
  const result2 = spawnSync("bwrap", ["--ro-bind", "/", "/", "true"], {
    stdio: ["ignore", "ignore", "pipe"],
    encoding: "utf8",
    timeout: 3e4
  });
  const spawnError = result2.error;
  if (spawnError?.code === "ENOENT") {
    return notInstalled();
  }
  if (result2.status === 0) {
    return void 0;
  }
  const stderr = result2.stderr ?? "";
  if (/namespace|uid map/iu.test(stderr)) {
    return userNamespacesBlocked(stderr);
  }
  const reason = stderr.trim() === "" ? result2.error?.message ?? `exit code ${String(result2.status)}` : stderr.trim();
  return {
    message: `bwrap() can't start a sandbox: \`bwrap --ro-bind / / true\` failed: ${reason}`
  };
};
var check = () => process.platform === "linux" ? probe() : { message: "bwrap() needs Linux or WSL2; on macOS use seatbelt()" };
var outcome;
var assertBwrapUsable = () => {
  outcome ??= { unavailable: check() };
  if (outcome.unavailable !== void 0) {
    throw new NativeSandboxUnavailableError2(outcome.unavailable);
  }
};

// src/bwrapProcess.ts
var INFO_FD = 3;
var WATCH_FD = 4;
var watchedCommand = (command) => [
  "sh",
  "-c",
  `{ read -r _ || :; kill -9 -1; } <&${WATCH_FD} >/dev/null 2>&1 &
exec ${WATCH_FD}<&-
exec sh -c "$1"`,
  "sh",
  command
];
var CHILD_PID = /"child-pid"\s*:\s*(?<pid>\d+)/u;
var parseChildPid = (info) => {
  const pid = CHILD_PID.exec(info)?.groups?.["pid"];
  return pid === void 0 ? void 0 : Number(pid);
};
var killSandboxProcess = (sandbox) => {
  if (sandbox.sandboxPid !== void 0) {
    try {
      process.kill(sandbox.sandboxPid, "SIGKILL");
    } catch {
    }
  }
  sandbox.proc.kill("SIGKILL");
};

// src/nativeSandboxIo.ts
import { dirname as dirname10 } from "node:path";
import { createInterface } from "node:readline";
import { FileSystem as FileSystem8 } from "@effect/platform";
import { Effect as Effect48 } from "effect";
var collectOutput2 = (proc, onLine, maxTailChars) => {
  const streaming = onLine !== void 0;
  const stdout = streaming ? new BoundedTail(maxTailChars, "\n") : new BoundedTail(Infinity);
  const stderr = new BoundedTail(streaming ? maxTailChars : Infinity);
  if (onLine === void 0) {
    proc.stdout.on("data", (chunk) => {
      stdout.push(chunk.toString());
    });
  } else {
    createInterface({ input: proc.stdout }).on("line", (line) => {
      stdout.push(line);
      onLine(line);
    });
  }
  proc.stderr.on("data", (chunk) => {
    stderr.push(chunk.toString());
  });
  return () => ({ stdout: stdout.toString(), stderr: stderr.toString() });
};
var copyCreatingParents = (from, to) => Effect48.gen(function* () {
  const fs = yield* FileSystem8.FileSystem;
  yield* fs.makeDirectory(dirname10(to), { recursive: true });
  yield* fs.copyFile(from, to);
}).pipe(
  Effect48.mapError(
    (e) => new CopyError({
      message: `Couldn't copy ${from} to ${to}: ${e.message}`
    })
  )
);

// src/bwrapSandbox.ts
var SANDBOX_HOME = "/home/agent";
var SANDBOX_TMP = "/tmp";
var SYSTEM_DIRS = [
  "/usr",
  "/etc",
  "/bin",
  "/sbin",
  "/lib",
  "/lib32",
  "/lib64",
  "/libx32",
  "/opt"
];
var DENIED_ROOTS = ["/mnt", "/run/WSL"];
var FALLBACK_PATH = "/usr/local/bin:/usr/bin:/bin";
var isWithin3 = (path2, root) => path2 === root || path2.startsWith(`${root}/`);
var systemDirArgs = Effect49.gen(function* () {
  const fs = yield* FileSystem9.FileSystem;
  const args = yield* Effect49.all(
    SYSTEM_DIRS.map(
      (dir) => Effect49.gen(function* () {
        const link = yield* Effect49.option(fs.readLink(dir));
        if (Option10.isSome(link)) {
          return ["--symlink", link.value, dir];
        }
        const exists = yield* fs.exists(dir).pipe(Effect49.orElseSucceed(() => false));
        return exists ? ["--ro-bind", dir, dir] : [];
      })
    )
  );
  return args.flat();
});
var resolvConfArgs = Effect49.gen(function* () {
  const fs = yield* FileSystem9.FileSystem;
  const target = yield* Effect49.option(fs.realPath("/etc/resolv.conf"));
  return Option10.isNone(target) || SYSTEM_DIRS.some((d) => isWithin3(target.value, d)) ? [] : ["--ro-bind", target.value, target.value];
});
var mountArgs = (mounts) => mounts.flatMap((m) => [
  m.readonly === true ? "--ro-bind" : "--bind",
  m.hostPath,
  m.hostPath
]);
var anchorArgs = (mounts) => {
  const writable = mounts.filter((m) => m.readonly !== true);
  const anchors = /* @__PURE__ */ new Set();
  for (const overlay of mounts.filter((m) => m.readonly === true)) {
    const roots = writable.filter(
      (m) => isWithin3(overlay.hostPath, m.hostPath)
    );
    const chain = [];
    let dir = posix8.dirname(overlay.hostPath);
    while (roots.some((m) => dir !== m.hostPath && isWithin3(dir, m.hostPath))) {
      chain.unshift(dir);
      dir = posix8.dirname(dir);
    }
    for (const anchor of chain) {
      anchors.add(anchor);
    }
  }
  return [...anchors].flatMap((anchor) => ["--bind", anchor, anchor]);
};
var bwrapMounts = (mounts) => resolveIdentityMounts("bwrap", mounts, SANDBOX_HOME);
var toolchainArgs = (toolchain) => [
  ...toolchain.readableDirs.flatMap((dir) => ["--ro-bind", dir, dir]),
  ...toolchain.symlinks.flatMap((link) => [
    "--symlink",
    link.target,
    link.path
  ])
];
var envArgs = (env) => Object.entries(env).flatMap(([key, value]) => ["--setenv", key, value]);
var makePrivateDirs = Effect49.gen(function* () {
  const fs = yield* FileSystem9.FileSystem;
  const root = yield* fs.makeTempDirectory({ prefix: "sandcastle-bwrap-" });
  const dirs = { root, home: join18(root, "home"), tmp: join18(root, "tmp") };
  yield* fs.makeDirectory(dirs.home);
  yield* fs.makeDirectory(dirs.tmp);
  return dirs;
}).pipe(
  Effect49.mapError(
    (e) => new BwrapError({
      message: `Couldn't create the bwrap() sandbox's private dirs: ${e.message}`
    })
  )
);
var removePrivateDirs = (dirs) => Effect49.gen(function* () {
  const fs = yield* FileSystem9.FileSystem;
  yield* fs.remove(dirs.root, { recursive: true }).pipe(Effect49.orElse(() => Effect49.void));
});
var sandboxArgs = (options, dirs, userMounts) => Effect49.gen(function* () {
  const toolchain = yield* hostPathToolchainFromEnv({
    coveredRoots: SYSTEM_DIRS,
    deniedRoots: DENIED_ROOTS
  });
  return [
    ...yield* systemDirArgs,
    ...yield* resolvConfArgs,
    "--proc",
    "/proc",
    "--dev",
    "/dev",
    "--tmpfs",
    "/home",
    "--bind",
    dirs.home,
    SANDBOX_HOME,
    "--bind",
    dirs.tmp,
    SANDBOX_TMP,
    ...toolchainArgs(toolchain),
    ...mountArgs(options.mounts),
    ...mountArgs(userMounts),
    ...anchorArgs(options.mounts),
    // The read-only core mounts (the #1261 overlays) again, so no user
    // mount can uncover them.
    ...mountArgs(options.mounts.filter((m) => m.readonly === true)),
    "--clearenv",
    ...envArgs({
      ...options.env,
      PATH: toolchain.pathEntries.length > 0 ? toolchain.pathEntries.join(":") : FALLBACK_PATH,
      HOME: SANDBOX_HOME,
      TMPDIR: SANDBOX_TMP
    }),
    "--unshare-all",
    "--share-net",
    "--die-with-parent",
    "--new-session"
  ];
});
var toHostPath = (path2, dirs, mounts) => {
  const p = posix8.normalize(path2);
  if (mounts.some((m) => isWithin3(p, m.hostPath))) {
    return p;
  }
  if (isWithin3(p, SANDBOX_HOME)) {
    return join18(dirs.home, posix8.relative(SANDBOX_HOME, p));
  }
  if (isWithin3(p, SANDBOX_TMP)) {
    return join18(dirs.tmp, posix8.relative(SANDBOX_TMP, p));
  }
  return p;
};

// src/nativeSandboxShutdown.ts
import { rmSync } from "node:fs";
var registerNativeSandboxShutdown = (killAll, dirs) => registerShutdown(() => {
  killAll();
  try {
    rmSync(dirs.root, { recursive: true, force: true });
  } catch {
  }
});

// src/sandboxes/bwrap.ts
var trackSandboxProcess = (proc) => {
  const info = proc.stdio[INFO_FD];
  const tracked = { proc, sandboxPid: void 0, reported: Promise.resolve() };
  if (info !== null && info !== void 0) {
    let text2 = "";
    info.on("data", (chunk) => {
      text2 += chunk.toString();
    });
    const record = async () => {
      await once(info, "close").catch(() => void 0);
      tracked.sandboxPid = parseChildPid(text2);
    };
    tracked.reported = record();
  }
  return tracked;
};
var runInBwrap = async (args, opts, sandbox) => {
  const { live, maxTailChars } = sandbox;
  const proc = spawn2("bwrap", ["--info-fd", String(INFO_FD), ...args], {
    // fd 3 is INFO_FD; fd 4 is the watcher's WATCH_FD, which is never
    // written and ends only when this process does.
    stdio: ["pipe", "pipe", "pipe", "pipe", "pipe"]
  });
  const tracked = trackSandboxProcess(proc);
  live.add(tracked);
  const output = collectOutput2(proc, opts?.onLine, maxTailChars);
  proc.stdin.on("error", () => void 0);
  proc.stdin.end(opts?.stdin ?? "");
  try {
    await once(proc, "close");
    return { ...output(), exitCode: proc.exitCode ?? 1 };
  } finally {
    live.delete(tracked);
  }
};
var runOnHost = async (effect) => effect.pipe(Effect50.provide(NodeFileSystem5.layer), Effect50.runPromise);
var prepare = async (options, userMounts) => Effect50.gen(function* () {
  const dirs = yield* makePrivateDirs;
  const baseArgs = yield* sandboxArgs(options, dirs, userMounts);
  return { dirs, baseArgs };
}).pipe(runOnHost);
var createHandle = async (options, config) => {
  const { maxTailChars, userMounts } = config;
  const { dirs, baseArgs } = await prepare(options, userMounts);
  const live = /* @__PURE__ */ new Set();
  const killAll = () => {
    for (const sandbox of live) {
      killSandboxProcess(sandbox);
    }
  };
  const unregisterShutdown = registerNativeSandboxShutdown(killAll, dirs);
  let closed = false;
  const hostPathOf = (p) => toHostPath(p, dirs, options.mounts);
  return {
    worktreePath: options.worktreePath,
    exec: async (command, opts) => {
      if (opts?.sudo === true) {
        throw new Error(
          "bwrap() has no root: exec with sudo: true isn't supported in a native sandbox. Use docker() for setup that needs root."
        );
      }
      if (closed) {
        throw new Error("bwrap() sandbox is closed");
      }
      const cwd2 = opts?.cwd ?? options.worktreePath;
      const args = [...baseArgs, "--chdir", cwd2, ...watchedCommand(command)];
      return runInBwrap(args, opts, { live, maxTailChars });
    },
    copyFileIn: async (hostPath, sandboxFile) => copyCreatingParents(hostPath, hostPathOf(sandboxFile)).pipe(runOnHost),
    copyFileOut: async (sandboxFile, hostPath) => copyCreatingParents(hostPathOf(sandboxFile), hostPath).pipe(runOnHost),
    close: async () => {
      closed = true;
      const running = [...live];
      const exits = running.map(async ({ proc }) => once(proc, "close"));
      await Promise.all(running.map(async ({ reported }) => reported));
      killAll();
      await Promise.allSettled(exits);
      unregisterShutdown();
      await removePrivateDirs(dirs).pipe(runOnHost);
    }
  };
};
var bwrap = (options) => {
  const userMounts = bwrapMounts(options?.mounts ?? []);
  assertBwrapUsable();
  const maxTailChars = options?.maxOutputTailChars ?? MAX_TAIL_CHARS;
  return markNativeSandboxProvider(
    createBindMountSandboxProvider({
      name: "bwrap",
      env: options?.env ?? {},
      sandboxHomedir: SANDBOX_HOME,
      create: async (createOptions) => createHandle(createOptions, { maxTailChars, userMounts })
    })
  );
};

// .sandcastle/dashboard-implement-run.ts
var cwd = process.cwd();
var result = await run({
  cwd,
  vcs: "jj",
  branchStrategy: { type: "merge-to-head" },
  name: "Dashboard replacement",
  issueRef: "mattpocock/sandcastle#11",
  agent: opencode("opencode-go/beam-free", {
    env: { OPENCODE_API_KEY: process.env.OPENCODE_API_KEY ?? "" }
  }),
  sandbox: bwrap(),
  copyToWorktree: ["node_modules"],
  promptFile: "./.sandcastle/dashboard-implement-prompt.md",
  maxIterations: 6
});
console.log(JSON.stringify({ status: "completed", commits: result.commits.length }));
