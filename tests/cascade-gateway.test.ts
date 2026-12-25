import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, test } from "vitest";
import type { CascadeConfig } from "@f10-io/kiln-orchestrator";

const ROOT = path.resolve(import.meta.dirname, "..");
const MAIN = path.join(ROOT, "src", "main.ts");
const TSX = pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href;
const PROVISIONING_KEY = "test-cascade-provisioning-key-6f71a9";
const UPSTREAM_SECRETS = [
  "upstream-secret-should-not-reach",
  "openai-secret-should-not-reach",
  "tokenharbor-secret-should-not-reach",
  "declared-provisioning-secret-should-not-reach",
  "admin-secret-should-not-reach",
];

const tempDirs: string[] = [];
const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  const pending = cleanups.splice(0).toReversed();
  await Promise.all(
    pending.map(async (cleanup) => {
      try {
        await cleanup();
      } catch {
        // The test already reported its own failure.
      }
    }),
  );
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const tempDir = (prefix: string): string => {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

const role = (profile: string) => ({
  profile,
  capabilities: {
    contextWindow: 1_000_000,
    maxOutputTokens: 8192,
    tools: true,
    vision: false,
  },
});

const cascadeConfig: CascadeConfig = {
  roles: {
    plan: role("kiln-plan"),
    implement: role("kiln-code"),
    review: role("kiln-review"),
    fix: role("kiln-code"),
    supervisor: role("kiln-plan"),
  },
};

interface MintedKey {
  readonly id: string;
  readonly secret: string;
  readonly profile: string;
  readonly sessionId: string;
  readonly ttlSeconds: number;
  readonly limits: {
    readonly rpm: number;
    readonly tpm: number;
    readonly daily: number;
  };
  readonly label: string;
  revoked: boolean;
}

interface AgentRequest {
  readonly keyId: string;
  readonly pathname: string;
}

interface MintError {
  readonly status: number;
  readonly body: unknown;
}

interface FakeCascadeState {
  mintError: MintError | undefined;
  agentError: MintError | undefined;
}

interface FakeCascade {
  readonly controlUrl: string;
  readonly agentUrl: string;
  readonly provisioningKey: string;
  readonly mints: MintedKey[];
  readonly agentRequests: AgentRequest[];
  readonly state: FakeCascadeState;
  readonly close: () => Promise<void>;
}

interface FakeContext {
  readonly mints: MintedKey[];
  readonly agentRequests: AgentRequest[];
  readonly state: FakeCascadeState;
  readonly nextId: () => number;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const stringField = (
  record: Record<string, unknown> | undefined,
  name: string,
): string => {
  const value = record?.[name];
  return typeof value === "string" ? value : "";
};

const numberField = (
  record: Record<string, unknown> | undefined,
  name: string,
): number => {
  const value = record?.[name];
  return typeof value === "number" ? value : 0;
};

const readBody = async (request: IncomingMessage): Promise<string> =>
  new Promise((resolve, reject) => {
    let data = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      data += chunk;
    });
    request.on("end", () => {
      resolve(data);
    });
    request.on("error", reject);
  });

const sendJson = (
  response: ServerResponse,
  status: number,
  body: unknown,
): void => {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
};

const bearerToken = (request: IncomingMessage): string => {
  const { authorization } = request.headers;
  if (typeof authorization !== "string") {
    return "";
  }
  return authorization.startsWith("Bearer ")
    ? authorization.slice("Bearer ".length)
    : "";
};

const sendControlError = (
  response: ServerResponse,
  status: number,
  code: string,
): void => {
  sendJson(response, status, { error: { code } });
};

const cascadeWireError = (
  status: number,
  code: string,
  message: string,
): MintError => ({
  status,
  body: { error: { code, message } },
});

const handleMint = async (
  request: IncomingMessage,
  response: ServerResponse,
  context: FakeContext,
): Promise<void> => {
  const { state, mints } = context;
  if (state.mintError !== undefined) {
    sendJson(response, state.mintError.status, state.mintError.body);
    return;
  }
  const parsed: unknown = JSON.parse(await readBody(request));
  if (!isRecord(parsed)) {
    sendJson(response, 422, {
      error: {
        code: "invalid_request",
        message: "invalid run-key request body",
      },
    });
    return;
  }
  const limits = isRecord(parsed.limits) ? parsed.limits : {};
  const id = context.nextId();
  const minted: MintedKey = {
    id: `key-${id}`,
    secret: `sk-test-run-${id}-secret`,
    profile: stringField(parsed, "profile"),
    sessionId: stringField(parsed, "session_id"),
    ttlSeconds: numberField(parsed, "ttl_seconds"),
    limits: {
      rpm: numberField(limits, "rpm"),
      tpm: numberField(limits, "tpm"),
      daily: numberField(limits, "daily"),
    },
    label: stringField(parsed, "label"),
    revoked: false,
  };
  mints.push(minted);
  sendJson(response, 201, {
    id: minted.id,
    secret: minted.secret,
    profile: minted.profile,
    session_id: minted.sessionId,
    expires_at: new Date(Date.now() + minted.ttlSeconds * 1000).toISOString(),
    limits: minted.limits,
  });
};

const handleRevoke = (
  id: string,
  response: ServerResponse,
  mints: readonly MintedKey[],
): void => {
  const minted = mints.find((item) => item.id === id);
  if (minted === undefined) {
    sendControlError(response, 404, "key_not_found");
    return;
  }
  minted.revoked = true;
  sendJson(response, 200, { id: minted.id });
};

const handleConversation = async (
  request: IncomingMessage,
  response: ServerResponse,
  context: FakeContext,
): Promise<void> => {
  const token = bearerToken(request);
  const active = context.mints.find(
    (item) => item.secret === token && !item.revoked,
  );
  if (active === undefined) {
    sendControlError(response, 401, "unauthorized");
    return;
  }
  const parsed: unknown = JSON.parse(await readBody(request));
  if (!isRecord(parsed)) {
    sendControlError(response, 400, "invalid_request");
    return;
  }
  if (parsed.model !== active.profile) {
    sendControlError(response, 403, "profile_mismatch");
    return;
  }
  context.agentRequests.push({
    keyId: active.id,
    pathname: "/v1/chat/completions",
  });
  sendJson(response, 200, {
    id: "chatcmpl-test",
    choices: [{ message: { role: "assistant", content: "ok" } }],
  });
};

const handleModels = (
  response: ServerResponse,
  token: string,
  context: FakeContext,
): void => {
  const active = context.mints.find(
    (item) => item.secret === token && !item.revoked,
  );
  if (active === undefined) {
    sendControlError(response, 401, "unauthorized");
    return;
  }
  context.agentRequests.push({ keyId: active.id, pathname: "/v1/models" });
  if (context.state.agentError !== undefined) {
    sendJson(
      response,
      context.state.agentError.status,
      context.state.agentError.body,
    );
    return;
  }
  sendJson(response, 200, {
    object: "list",
    data: [{ id: active.profile, object: "model" }],
  });
};

const startFakeCascade = async (): Promise<FakeCascade> => {
  const mints: MintedKey[] = [];
  const agentRequests: AgentRequest[] = [];
  const state: FakeCascadeState = {
    mintError: undefined,
    agentError: undefined,
  };
  let next = 0;
  const context: FakeContext = {
    mints,
    agentRequests,
    state,
    nextId: () => {
      next += 1;
      return next;
    },
  };
  const handle = async (
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const token = bearerToken(request);
    const isControlAuth = token === PROVISIONING_KEY;
    if (request.method === "POST" && url.pathname === "/gateway/run-keys") {
      if (!isControlAuth) {
        sendControlError(response, 401, "unauthorized");
        return;
      }
      await handleMint(request, response, context);
      return;
    }
    const revokeMatch = /^\/gateway\/run-keys\/(?<id>[^/]+)\/revoke$/u.exec(
      url.pathname,
    );
    if (request.method === "POST" && revokeMatch !== null) {
      if (!isControlAuth) {
        sendControlError(response, 401, "unauthorized");
        return;
      }
      handleRevoke(
        decodeURIComponent(revokeMatch.groups?.id ?? ""),
        response,
        mints,
      );
      return;
    }
    if (request.method === "GET" && url.pathname === "/v1/models") {
      handleModels(response, token, context);
      return;
    }
    if (request.method === "POST" && url.pathname === "/v1/chat/completions") {
      await handleConversation(request, response, context);
      return;
    }
    sendControlError(response, 404, "not_found");
  };
  const server = createServer((request, response) => {
    void handle(request, response).catch(() => {
      if (!response.headersSent) {
        sendControlError(response, 500, "test_server_error");
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      resolve();
    });
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("Fake Cascade server has no TCP address.");
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const close = async (): Promise<void> => {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => {
      server.close((error) => {
        if (error === undefined) {
          resolve();
        } else {
          reject(error);
        }
      });
    });
  };
  cleanups.push(close);
  return {
    controlUrl: baseUrl,
    agentUrl: `${baseUrl}/v1`,
    provisioningKey: PROVISIONING_KEY,
    mints,
    agentRequests,
    state,
    close,
  };
};

const unusedLocalUrl = async (): Promise<string> => {
  const server = createServer();
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve();
    });
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("Temporary server has no TCP address.");
  }
  const url = `http://127.0.0.1:${address.port}`;
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error === undefined) {
        resolve();
      } else {
        reject(error);
      }
    });
  });
  return url;
};

interface CliResult {
  readonly exitCode: number;
  readonly output: string;
}

interface CliInput {
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly interruptOn?: string;
  readonly timeoutMs?: number;
}

const runCli = async (input: CliInput): Promise<CliResult> =>
  new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ["--import", TSX, MAIN, ...input.args],
      {
        cwd: input.cwd,
        env: input.env,
      },
    );
    let output = "";
    let interrupted = false;
    const timeoutMs = input.timeoutMs ?? 45_000;
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`CLI timed out after ${timeoutMs}ms:\n${output}`));
    }, timeoutMs);
    const onData = (chunk: string) => {
      output += chunk;
      if (
        input.interruptOn !== undefined &&
        !interrupted &&
        output.includes(input.interruptOn)
      ) {
        interrupted = true;
        child.kill("SIGINT");
      }
    };
    child.stdout?.setEncoding("utf8").on("data", onData);
    child.stderr?.setEncoding("utf8").on("data", onData);
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ exitCode: code ?? -1, output });
    });
  });

const gitRepo = (config: unknown): string => {
  const dir = tempDir("kiln-cascade-repo-");
  writeFileSync(path.join(dir, "README.md"), "# repo\n");
  const gitconfig = path.join(dir, ".gitconfig");
  writeFileSync(
    gitconfig,
    "[user]\n\tname = Kiln Test\n\temail = kiln@example.test\n",
  );
  const git = (args: readonly string[]) => {
    const result = spawnSync("git", args, {
      cwd: dir,
      env: { ...process.env, GIT_CONFIG_GLOBAL: gitconfig },
      encoding: "utf8",
    });
    if (result.status !== 0) {
      throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
    }
  };
  git(["init", "-b", "main"]);
  git(["add", "README.md"]);
  git(["commit", "-m", "baseline"]);
  rmSync(gitconfig);
  mkdirSync(path.join(dir, ".sandcastle"), { recursive: true });
  writeFileSync(
    path.join(dir, ".sandcastle", "config.json"),
    JSON.stringify(config, null, 2),
  );
  return dir;
};

interface FakeOpenCode {
  readonly binDir: string;
  readonly dumpDir: string;
  readonly env: (
    cascade: FakeCascade,
    extra?: NodeJS.ProcessEnv,
  ) => NodeJS.ProcessEnv;
}

const fakeOpenCode = (): FakeOpenCode => {
  const binDir = tempDir("kiln-fake-bin-");
  const dumpDir = tempDir("kiln-fake-dump-");
  const scriptPath = path.join(binDir, "fake-opencode.mjs");
  const script = `
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const argv = process.argv.slice(2);
const modelIndex = argv.indexOf("--model");
const model = modelIndex === -1 ? "" : argv[modelIndex + 1] ?? "";
const separator = argv.indexOf("--");
const prompt =
  separator === -1 ? (argv.at(-1) ?? "") : argv.slice(separator + 1).join(" ");
if (process.env.FAKE_OPENCODE_FAIL === "1") {
  console.error("fake opencode failed");
  process.exit(1);
}
const configPath = process.env.OPENCODE_CONFIG ?? "";
let configText = "";
try { configText = readFileSync(configPath, "utf8"); } catch {}
const config = configText ? JSON.parse(configText) : null;
const baseURL = config?.provider?.cascade?.options?.baseURL;
const runKey = process.env.KILN_CASCADE_RUN_KEY;
if (typeof baseURL === "string" && typeof runKey === "string") {
  const models = await fetch(baseURL + "/models", {
    headers: { Authorization: "Bearer " + runKey },
  });
  if (!models.ok) {
    console.error("fake opencode model list failed: " + models.status);
    process.exit(1);
  }
  await models.text();
  const configuredProfile = Object.keys(config?.provider?.cascade?.models ?? {})[0] ?? "";
  const profile = model.startsWith("cascade/")
    ? model.slice("cascade/".length)
    : configuredProfile;
  const chat = await fetch(baseURL + "/chat/completions", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + runKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: profile,
      messages: [{ role: "user", content: "ping" }],
    }),
  });
  if (!chat.ok) {
    console.error("fake opencode chat failed: " + chat.status);
    process.exit(1);
  }
  await chat.text();
}
const dumpDir = process.env.FAKE_OPENCODE_DUMP_DIR;
if (dumpDir) {
  mkdirSync(dumpDir, { recursive: true });
  const env = {};
  for (const name of [
    "OPENCODE_API_KEY",
    "OPENAI_API_KEY",
    "TOKENHARBOR_API_KEY",
    "KILN_CASCADE_PROVISIONING_KEY",
    "KILN_CASCADE_CONTROL_URL",
    "KILN_CASCADE_AGENT_URL",
    "CASCADE_ADMIN_TOKEN",
    "KILN_CASCADE_RUN_KEY",
    "GH_TOKEN",
    "OPENCODE_CONFIG_DIR",
    "OPENCODE_CONFIG",
    "OPENCODE_CONFIG_CONTENT",
    "OPENCODE_DISABLE_PROJECT_CONFIG",
  ]) {
    env[name] = process.env[name] ?? null;
  }
  const name = "run-" + Date.now() + "-" + Math.random().toString(16).slice(2) + ".json";
  writeFileSync(join(dumpDir, name), JSON.stringify({
    argv,
    model,
    prompt,
    config: configText,
    env,
  }));
}
let text = '<review>{"approved":true,"comments":""}</review>\\n<promise>COMPLETE</promise>';
if (prompt.includes("# TASK DOCUMENT")) {
  const plan = {
    tasks: [
      {
        key: "demo",
        title: "Demo task",
        body: "Make changes and report completion.",
        acceptance: ["The task completes."],
        dependsOn: [],
        branch: "sandcastle/task-demo",
      },
    ],
  };
  text = "<plan>" + JSON.stringify(plan) + "</plan>";
} else if (prompt.includes("You are the supervisor")) {
  text = "<supervision>" + JSON.stringify({
    class: "deliverable",
    confidence: "high",
    diagnosis: "The deliverable did not meet the review criteria.",
    evidence: ["Add the missing change."],
    recommendation: "stand-down",
  }) + "</supervision>";
} else if (prompt.includes("# REVIEW")) {
  const rejections = Number(process.env.FAKE_OPENCODE_REVIEW_REJECTIONS ?? "0");
  const reviewFile = process.env.FAKE_OPENCODE_REVIEW_FILE;
  let seen = 0;
  if (reviewFile) {
    try { seen = Number(readFileSync(reviewFile, "utf8")) || 0; } catch {}
    writeFileSync(reviewFile, String(seen + 1));
  }
  const approved = seen >= rejections;
  text =
    "<review>" +
    JSON.stringify({
      approved,
      comments: approved ? "" : "Add the missing change.",
    }) +
    "</review>\\n<promise>COMPLETE</promise>";
} else if (prompt.includes("# DELIVERABLE")) {
  if (process.env.FAKE_OPENCODE_WRITE_FILE === "1") {
    writeFileSync(
      "fake-change.txt",
      Date.now() + "-" + Math.random().toString(16).slice(2) + "\\n",
    );
    execFileSync("git", ["add", "fake-change.txt"], { stdio: "ignore" });
    execFileSync(
      "git",
      [
        "-c",
        "user.name=Kiln Test",
        "-c",
        "user.email=kiln@example.test",
        "commit",
        "-m",
        "Fake change",
      ],
      { stdio: "ignore" },
    );
  }
  text = "<promise>COMPLETE</promise>";
} else if (prompt.includes("# INTEGRATION")) {
  text = "<promise>COMPLETE</promise>";
}
process.stdout.write(JSON.stringify({ type: "step_start", sessionID: "fake-" + Date.now() }) + "\\n");
process.stdout.write(JSON.stringify({
  type: "text",
  part: { type: "text", text },
}) + "\\n");
`;
  writeFileSync(scriptPath, script);
  const wrapperPath = path.join(binDir, "opencode");
  writeFileSync(
    wrapperPath,
    `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(scriptPath)} "$@"\n`,
  );
  chmodSync(wrapperPath, 0o755);
  // `--local` opens the dashboard in the host browser. Shadow the launchers on
  // PATH so the tests never open browser tabs.
  for (const launcher of ["xdg-open", "open"]) {
    const launcherPath = path.join(binDir, launcher);
    writeFileSync(launcherPath, "#!/bin/sh\nexit 0\n");
    chmodSync(launcherPath, 0o755);
  }
  const env = (
    cascade: FakeCascade,
    extra: NodeJS.ProcessEnv = {},
  ): NodeJS.ProcessEnv => ({
    ...process.env,
    PATH: `${binDir}:${process.env.PATH ?? ""}`,
    NO_COLOR: "1",
    KILN_CASCADE_CONTROL_URL: cascade.controlUrl,
    KILN_CASCADE_AGENT_URL: cascade.agentUrl,
    KILN_CASCADE_PROVISIONING_KEY: cascade.provisioningKey,
    ...extra,
  });
  return { binDir, dumpDir, env };
};

interface FakeNodeDump {
  readonly binDir: string;
  readonly dumpDir: string;
}

/** A fake `node` that records the env of a plain command and exits cleanly. */
const fakeNodeDump = (): FakeNodeDump => {
  const binDir = tempDir("kiln-fake-node-bin-");
  const dumpDir = tempDir("kiln-fake-node-dump-");
  const scriptPath = path.join(binDir, "fake-node.mjs");
  writeFileSync(
    scriptPath,
    `import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const names = [
  "KILN_CASCADE_PROVISIONING_KEY",
  "KILN_CASCADE_CONTROL_URL",
  "KILN_CASCADE_AGENT_URL",
  "KILN_CASCADE_RUN_KEY",
  "CASCADE_ADMIN_TOKEN",
  "OPENAI_API_KEY",
  "OPENAI__KEY",
  "OPENAI_BASE_URL",
  "OPENAI_API_BASE",
  "OPENAI__API_BASE",
  "OPENCODE_API_KEY",
  "TOKENHARBOR_API_KEY",
  "ANTHROPIC_API_KEY",
  "GH_TOKEN",
  "KILN_UNRELATED_HOST_VALUE",
];
const env = {};
for (const name of names) {
  env[name] = process.env[name] ?? null;
}
const dumpDir = ${JSON.stringify(dumpDir)};
mkdirSync(dumpDir, { recursive: true });
writeFileSync(
  join(dumpDir, "node-" + Date.now() + "-" + Math.random().toString(16).slice(2) + ".json"),
  JSON.stringify(env),
);
`,
  );
  const wrapperPath = path.join(binDir, "node");
  writeFileSync(
    wrapperPath,
    `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(scriptPath)} "$@"\n`,
  );
  chmodSync(wrapperPath, 0o755);
  return { binDir, dumpDir };
};

const prependPath = (
  dir: string,
  env: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv => ({
  ...env,
  PATH: `${dir}${path.delimiter}${env.PATH ?? ""}`,
});

const directEnv = (
  fake: FakeOpenCode,
  cascade: FakeCascade,
  includeCascadeEnv: boolean,
): NodeJS.ProcessEnv => {
  const env = fake.env(cascade, { GH_TOKEN: "keep-gh-token" });
  if (!includeCascadeEnv) {
    delete env.KILN_CASCADE_CONTROL_URL;
    delete env.KILN_CASCADE_AGENT_URL;
    delete env.KILN_CASCADE_PROVISIONING_KEY;
  }
  return env;
};

interface FakePrAgent {
  readonly binPath: string;
  readonly dumpDir: string;
}

const fakePrAgent = (): FakePrAgent => {
  const binDir = tempDir("kiln-fake-pr-agent-bin-");
  const dumpDir = tempDir("kiln-fake-pr-agent-dump-");
  const scriptPath = path.join(binDir, "fake-pr-agent.mjs");
  const script = `
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const argv = process.argv.slice(2);
const jsonIndex = argv.indexOf("--json-output");
const jsonPath = jsonIndex === -1 ? "" : argv[jsonIndex + 1] ?? "";
const reportIndex = argv.indexOf("--output");
const reportPath = reportIndex === -1 ? "" : argv[reportIndex + 1] ?? "";
const apiBase = process.env.OPENAI__API_BASE ?? process.env.OPENAI_BASE_URL ?? "";
const apiKey = process.env.OPENAI__KEY ?? process.env.OPENAI_API_KEY ?? "";
const model = (process.env.CONFIG__MODEL ?? "").replace(/^openai\\//u, "");
const dumpDir = process.env.FAKE_PR_AGENT_DUMP_DIR;
if (dumpDir) {
  mkdirSync(dumpDir, { recursive: true });
  const env = {};
  for (const name of [
    "OPENAI__KEY",
    "OPENAI_API_KEY",
    "OPENAI__API_BASE",
    "OPENAI_BASE_URL",
    "OPENAI_API_BASE",
    "CONFIG__MODEL",
    "CONFIG__CUSTOM_MODEL_MAX_TOKENS",
    "KILN_CASCADE_PROVISIONING_KEY",
    "KILN_CASCADE_CONTROL_URL",
    "KILN_CASCADE_AGENT_URL",
    "KILN_CASCADE_RUN_KEY",
    "CASCADE_ADMIN_TOKEN",
    "OPENCODE_API_KEY",
    "TOKENHARBOR_API_KEY",
    "GH_TOKEN",
  ]) {
    env[name] = process.env[name] ?? null;
  }
  const name =
    "pr-agent-" + Date.now() + "-" + Math.random().toString(16).slice(2) + ".json";
  writeFileSync(join(dumpDir, name), JSON.stringify({ argv, env }));
}
if (process.env.FAKE_PR_AGENT_FAIL === "1") {
  console.error("fake pr-agent failed");
  process.exit(1);
}
if (
  process.env.FAKE_PR_AGENT_CALL_CASCADE === "1" &&
  apiBase !== "" &&
  apiKey !== "" &&
  model !== ""
) {
  const response = await fetch(apiBase.replace(/\\/+$/u, "") + "/chat/completions", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      messages: [{ role: "user", content: "review" }],
    }),
  });
  if (!response.ok) {
    console.error("fake pr-agent chat failed: " + response.status);
    process.exit(1);
  }
  await response.text();
}
const report = {
  key_issues_to_review: [],
  security_concerns: "No",
  score: 9,
  risk_level: "low",
  relevant_tests: "pass",
};
if (jsonPath !== "") {
  mkdirSync(dirname(jsonPath), { recursive: true });
  writeFileSync(jsonPath, JSON.stringify(report));
}
if (reportPath !== "") {
  writeFileSync(reportPath, "# Review\\n");
}
`;
  writeFileSync(scriptPath, script);
  const binPath = path.join(binDir, "pr-agent");
  writeFileSync(
    binPath,
    `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(scriptPath)} "$@"\n`,
  );
  chmodSync(binPath, 0o755);
  return { binPath, dumpDir };
};

const projectWithCascade = (params: {
  readonly cascade: CascadeConfig;
  readonly envLines?: readonly string[];
  readonly reviewAgent?: "builtin" | "pr-agent";
  readonly supervisor?: boolean;
}): string => {
  const repo = gitRepo({
    agent: "opencode",
    model: "opencode/big-pickle",
    sandboxProvider: "no-sandbox",
    vcs: "git",
    reviewAgent: params.reviewAgent ?? "builtin",
    supervisor: params.supervisor ?? false,
    cascade: params.cascade,
  });
  if (params.envLines !== undefined) {
    writeFileSync(
      path.join(repo, ".sandcastle", ".env"),
      `${params.envLines.join("\n")}\n`,
    );
  }
  return repo;
};

const projectWithoutCascade = (envLines?: readonly string[]): string => {
  const repo = gitRepo({
    agent: "opencode",
    model: "opencode/big-pickle",
    sandboxProvider: "no-sandbox",
    vcs: "git",
    reviewAgent: "builtin",
    supervisor: false,
  });
  if (envLines !== undefined) {
    writeFileSync(
      path.join(repo, ".sandcastle", ".env"),
      `${envLines.join("\n")}\n`,
    );
  }
  return repo;
};

const taskFile = (): string => {
  const dir = tempDir("kiln-cascade-task-");
  const file = path.join(dir, "task.json");
  writeFileSync(
    file,
    JSON.stringify({
      key: "demo",
      title: "Demo task",
      body: "Make no changes and report completion.",
      acceptance: ["The task completes."],
    }),
  );
  return file;
};

const filesContaining = (
  root: string,
  needles: readonly string[],
): string[] => {
  const found: string[] = [];
  const visit = (entry: string) => {
    const entryStat = statSync(entry);
    if (entryStat.isDirectory()) {
      for (const child of readdirSync(entry)) {
        visit(path.join(entry, child));
      }
      return;
    }
    if (!entryStat.isFile() || entryStat.size > 2_000_000) {
      return;
    }
    const content = readFileSync(entry, "utf8");
    if (needles.some((needle) => content.includes(needle))) {
      found.push(entry);
    }
  };
  visit(root);
  return found;
};

const dumpsIn = (dir: string): Record<string, unknown>[] =>
  readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .map((name) => {
      const parsed: unknown = JSON.parse(
        readFileSync(path.join(dir, name), "utf8"),
      );
      if (!isRecord(parsed)) {
        throw new Error(`Invalid dump ${name}`);
      }
      return parsed;
    });

const roleMint = (
  runMints: readonly MintedKey[],
  roleName: string,
): MintedKey => {
  const found = runMints.find((item) => item.label.endsWith(`:${roleName}`));
  if (found === undefined) {
    throw new Error(`The run did not mint a ${roleName} key.`);
  }
  return found;
};

const singleDump = (dir: string): Record<string, unknown> => {
  const dumps = dumpsIn(dir);
  expect(dumps).toHaveLength(1);
  const [dump] = dumps;
  if (dump === undefined) {
    throw new Error("The directory has no dump.");
  }
  return dump;
};

const recordAt = (value: unknown, name: string): Record<string, unknown> => {
  const child = isRecord(value) ? value[name] : undefined;
  if (!isRecord(child)) {
    throw new Error(`Missing object at ${name}`);
  }
  return child;
};

const assertRunKeyLifecycle = (cascade: FakeCascade): MintedKey[] => {
  const preflightMints = cascade.mints.filter((item) =>
    item.label.startsWith("kiln:preflight:"),
  );
  const runMints = cascade.mints.filter(
    (item) => !item.label.startsWith("kiln:preflight:"),
  );
  expect(preflightMints).toHaveLength(5);
  expect(runMints.map((item) => item.profile)).toStrictEqual([
    "kiln-code",
    "kiln-review",
    "kiln-code",
  ]);
  expect(runMints.every((item) => item.revoked)).toBe(true);
  expect(
    preflightMints.every((item) => item.revoked && item.ttlSeconds === 30),
  ).toBe(true);
  expect(new Set(runMints.map((item) => item.sessionId)).size).toBe(3);
  expect(runMints.every((item) => item.ttlSeconds === 1800)).toBe(true);
  expect(
    runMints.every(
      (item) =>
        item.limits.rpm === 60 &&
        item.limits.tpm === 120_000 &&
        item.limits.daily === 5_000_000,
    ),
  ).toBe(true);
  return runMints;
};

interface ExpectedRoleMint {
  readonly role: string;
  readonly profile: string;
}

const assertRoleMints = (
  cascade: FakeCascade,
  expected: readonly ExpectedRoleMint[],
): MintedKey[] => {
  const preflightMints = cascade.mints.filter((item) =>
    item.label.startsWith("kiln:preflight:"),
  );
  const runMints = cascade.mints.filter(
    (item) => !item.label.startsWith("kiln:preflight:"),
  );
  expect(preflightMints).toHaveLength(5);
  expect(
    preflightMints.every((item) => item.revoked && item.ttlSeconds === 30),
  ).toBe(true);
  expect(
    runMints.map((item) => ({
      role: item.label.split(":").at(-1),
      profile: item.profile,
    })),
  ).toStrictEqual(expected);
  expect(runMints.every((item) => item.revoked)).toBe(true);
  expect(new Set(runMints.map((item) => item.sessionId)).size).toBe(
    expected.length,
  );
  expect(runMints.every((item) => item.ttlSeconds === 1800)).toBe(true);
  expect(
    runMints.every(
      (item) =>
        item.limits.rpm === 60 &&
        item.limits.tpm === 120_000 &&
        item.limits.daily === 5_000_000,
    ),
  ).toBe(true);
  return runMints;
};

const assertDump = (params: {
  readonly dump: Record<string, unknown>;
  readonly runMints: readonly MintedKey[];
  readonly agentUrl: string;
}): void => {
  const { dump, runMints, agentUrl } = params;
  const dumpEnv = recordAt(dump, "env");
  expect(dumpEnv.OPENCODE_API_KEY).toBeNull();
  expect(dumpEnv.OPENAI_API_KEY).toBeNull();
  expect(dumpEnv.TOKENHARBOR_API_KEY).toBeNull();
  expect(dumpEnv.KILN_CASCADE_PROVISIONING_KEY).toBeNull();
  expect(dumpEnv.KILN_CASCADE_CONTROL_URL).toBeNull();
  expect(dumpEnv.KILN_CASCADE_AGENT_URL).toBeNull();
  expect(dumpEnv.CASCADE_ADMIN_TOKEN).toBeNull();
  expect(dumpEnv.OPENCODE_CONFIG_CONTENT).toBeNull();
  expect(dumpEnv.GH_TOKEN).toBe("keep-gh-token");
  expect(dumpEnv.OPENCODE_DISABLE_PROJECT_CONFIG).toBe("1");
  const runKey = dumpEnv.KILN_CASCADE_RUN_KEY;
  expect(runKey).toBeTypeOf("string");
  const minted = runMints.find((item) => item.secret === runKey);
  if (minted === undefined) {
    throw new Error("The OpenCode dump has no matching run key.");
  }
  const configPath = dumpEnv.OPENCODE_CONFIG;
  expect(configPath).toBeTypeOf("string");
  if (typeof configPath === "string") {
    expect(existsSync(configPath)).toBe(false);
  }
  const parsed: unknown = JSON.parse(String(dump.config));
  if (!isRecord(parsed)) {
    throw new Error("The OpenCode config is not an object.");
  }
  const provider = recordAt(parsed, "provider");
  expect(Object.keys(provider)).toStrictEqual(["cascade"]);
  const cascadeProvider = recordAt(provider, "cascade");
  expect(cascadeProvider.npm).toBe("@ai-sdk/openai-compatible");
  const options = recordAt(cascadeProvider, "options");
  expect(options.baseURL).toBe(agentUrl);
  expect(options.apiKey).toBe("{env:KILN_CASCADE_RUN_KEY}");
  const models = recordAt(cascadeProvider, "models");
  expect(Object.keys(models)).toStrictEqual([minted.profile]);
  expect(dump.model).toBe(`cascade/${minted.profile}`);
  const model = recordAt(models, minted.profile);
  expect(model.tool_call).toBe(true);
  expect(model.attachment).toBe(false);
  expect(model.limit).toStrictEqual({ context: 1_000_000, output: 8192 });
  expect(String(dump.config)).not.toContain(minted.secret);
};

const assertNoSecrets = (params: {
  readonly output: string;
  readonly repo: string;
  readonly inputEnv: string;
  readonly secrets: readonly string[];
}): void => {
  const { output, repo, inputEnv, secrets } = params;
  for (const secret of secrets) {
    expect(output).not.toContain(secret);
  }
  expect(
    filesContaining(repo, secrets).filter((file) => file !== inputEnv),
  ).toStrictEqual([]);
};

const doctorFailureCases = [
  {
    name: "authentication",
    error: cascadeWireError(
      401,
      "unauthorized",
      "invalid or missing lifecycle credential",
    ),
    expected: "Cascade rejected the host provisioning key",
  },
  {
    name: "inactive parent",
    error: cascadeWireError(
      403,
      "inactive_parent",
      "parent key is revoked or expired",
    ),
    expected: "provisioning key is revoked or expired",
  },
  {
    name: "capability",
    error: cascadeWireError(
      403,
      "unauthorized",
      "key lacks the mint capability",
    ),
    expected: "lacks the required capability",
  },
  {
    name: "scope",
    error: cascadeWireError(
      403,
      "invalid_scope",
      "requested profile or provider is out of scope",
    ),
    expected: "outside the provisioning key scope",
  },
  {
    name: "missing profile",
    error: cascadeWireError(
      404,
      "profile_not_found",
      "unknown model or profile `kiln-plan`",
    ),
    expected: "Cascade did not find profile",
  },
  {
    name: "TTL",
    error: cascadeWireError(
      422,
      "ttl_exceeded",
      "requested TTL exceeds the configured ceiling",
    ),
    expected: "requested TTL exceeds Cascade's limit",
  },
  {
    name: "limits",
    error: cascadeWireError(
      422,
      "limits_exceeded",
      "requested limits exceed the configured ceilings",
    ),
    expected: "requested limits exceed Cascade's ceilings",
  },
  {
    name: "invalid request",
    error: cascadeWireError(422, "invalid_request", "invalid run-key request"),
    expected: "request is invalid",
  },
  {
    name: "active child limit",
    error: cascadeWireError(
      429,
      "too_many_active_children",
      "too many active child run keys",
    ),
    expected: "maximum number of active run keys",
  },
  {
    name: "rate limit",
    error: cascadeWireError(429, "rate_limited", "too many mint requests"),
    expected: "Cascade rate-limited the run-key mint",
  },
  {
    name: "storage",
    error: cascadeWireError(
      500,
      "storage_error",
      "run-key storage operation failed",
    ),
    expected: "could not access run-key storage",
  },
];

const agentListenerFailureCases = [
  {
    name: "authentication",
    error: cascadeWireError(
      401,
      "invalid_api_key",
      "unknown, revoked or expired run key",
    ),
    expected: "rejected a minted run key",
  },
  {
    name: "scope",
    error: cascadeWireError(
      403,
      "unauthorized_scope",
      "key lacks the inference capability",
    ),
    expected: "lacks the inference capability",
  },
  {
    name: "agent profile",
    error: cascadeWireError(
      404,
      "profile_not_found",
      "unknown model or profile `kiln-plan`",
    ),
    expected: "did not find the run key's pinned profile",
  },
  {
    name: "rate limit",
    error: cascadeWireError(
      429,
      "invalid_api_key",
      "too many failed authentication attempts",
    ),
    expected: "rate-limited requests for the run key",
  },
];

// These tests use POSIX shell wrappers for fake agents and `SIGINT` to close
// the local dashboard. Windows no-sandbox behavior has its own test file.
const describeGateway = process.platform === "win32" ? describe.skip : describe;

describeGateway("Cascade gateway integration", () => {
  test("mints and revokes one run key per invocation and keeps provider secrets out of the agent", async () => {
    const cascade = await startFakeCascade();
    const fake = fakeOpenCode();
    const repo = projectWithCascade({
      cascade: cascadeConfig,
      envLines: [
        `FAKE_OPENCODE_DUMP_DIR=${fake.dumpDir}`,
        "OPENCODE_API_KEY=upstream-secret-should-not-reach",
        "OPENAI_API_KEY=openai-secret-should-not-reach",
        "TOKENHARBOR_API_KEY=tokenharbor-secret-should-not-reach",
        "KILN_CASCADE_PROVISIONING_KEY=declared-provisioning-secret-should-not-reach",
        "CASCADE_ADMIN_TOKEN=admin-secret-should-not-reach",
        `OPENCODE_CONFIG_CONTENT='{"provider":{"direct":{"options":{"apiKey":"openai-secret-should-not-reach"}}}}'`,
        "GH_TOKEN=keep-gh-token",
      ],
    });
    const env = fake.env(cascade, {
      OPENCODE_API_KEY: "host-upstream-secret-should-not-reach",
    });
    const result = await runCli({
      args: [
        "orchestrate",
        taskFile(),
        "--local",
        "--direct",
        "--vcs",
        "git",
        "--sandbox",
        "no-sandbox",
        "--agent",
        "opencode",
        "--review-agent",
        "builtin",
        "--max-iterations",
        "1",
        "--no-supervisor",
      ],
      cwd: repo,
      env,
      interruptOn: "Press Ctrl+C",
    });

    expect(result.exitCode).toBe(0);
    const runMints = assertRunKeyLifecycle(cascade);
    const dumps = dumpsIn(fake.dumpDir);
    expect(dumps).toHaveLength(3);
    for (const dump of dumps) {
      assertDump({ dump, runMints, agentUrl: cascade.agentUrl });
    }
    assertNoSecrets({
      output: result.output,
      repo,
      inputEnv: path.join(repo, ".sandcastle", ".env"),
      secrets: [
        cascade.provisioningKey,
        ...UPSTREAM_SECRETS,
        ...cascade.mints.map((item) => item.secret),
      ],
    });
  }, 45_000);

  test("revokes the run key when the agent fails", async () => {
    const cascade = await startFakeCascade();
    const fake = fakeOpenCode();
    const repo = projectWithCascade({ cascade: cascadeConfig });
    const result = await runCli({
      args: [
        "orchestrate",
        taskFile(),
        "--local",
        "--direct",
        "--vcs",
        "git",
        "--sandbox",
        "no-sandbox",
        "--agent",
        "opencode",
        "--review-agent",
        "builtin",
        "--max-iterations",
        "1",
        "--no-supervisor",
      ],
      cwd: repo,
      env: fake.env(cascade, { FAKE_OPENCODE_FAIL: "1" }),
      interruptOn: "Press Ctrl+C",
    });

    expect(result.exitCode).toBe(0);
    const runMints = cascade.mints.filter(
      (item) => !item.label.startsWith("kiln:preflight:"),
    );
    expect(runMints).toHaveLength(1);
    expect(runMints[0]?.profile).toBe("kiln-code");
    expect(runMints[0]?.revoked).toBe(true);
    assertNoSecrets({
      output: result.output,
      repo,
      inputEnv: path.join(repo, ".sandcastle", ".env"),
      secrets: [
        cascade.provisioningKey,
        ...cascade.mints.map((item) => item.secret),
      ],
    });
  }, 45_000);

  test("removes blocked host credentials from plain gateway no-sandbox commands and keeps unrelated host variables", async () => {
    const cascade = await startFakeCascade();
    const fake = fakeOpenCode();
    const nodeDump = fakeNodeDump();
    const repo = projectWithCascade({ cascade: cascadeConfig });
    const baseEnv = fake.env(cascade, {
      CASCADE_ADMIN_TOKEN: "host-admin-secret-should-not-reach",
      OPENAI_API_KEY: "host-openai-secret-should-not-reach",
      OPENAI__KEY: "host-openai-key-should-not-reach",
      OPENAI_BASE_URL: "http://127.0.0.1:9/host-openai",
      OPENAI_API_BASE: "http://127.0.0.1:9/host-openai",
      OPENAI__API_BASE: "http://127.0.0.1:9/host-openai",
      OPENCODE_API_KEY: "host-opencode-secret-should-not-reach",
      TOKENHARBOR_API_KEY: "host-tokenharbor-secret-should-not-reach",
      ANTHROPIC_API_KEY: "host-anthropic-secret-should-not-reach",
      GH_TOKEN: "keep-gh-token",
      KILN_UNRELATED_HOST_VALUE: "keep-unrelated-host-value",
    });
    const env = prependPath(nodeDump.binDir, baseEnv);
    const result = await runCli({
      args: ["doctor"],
      cwd: repo,
      env,
    });

    expect(result.exitCode).toBe(0);
    const dump = singleDump(nodeDump.dumpDir);
    expect(dump.KILN_CASCADE_PROVISIONING_KEY).toBeNull();
    expect(dump.KILN_CASCADE_CONTROL_URL).toBeNull();
    expect(dump.KILN_CASCADE_AGENT_URL).toBeNull();
    expect(dump.CASCADE_ADMIN_TOKEN).toBeNull();
    expect(dump.OPENAI_API_KEY).toBeNull();
    expect(dump.OPENAI__KEY).toBeNull();
    expect(dump.OPENAI_BASE_URL).toBeNull();
    expect(dump.OPENAI_API_BASE).toBeNull();
    expect(dump.OPENAI__API_BASE).toBeNull();
    expect(dump.OPENCODE_API_KEY).toBeNull();
    expect(dump.TOKENHARBOR_API_KEY).toBeNull();
    expect(dump.ANTHROPIC_API_KEY).toBeNull();
    expect(dump.KILN_CASCADE_RUN_KEY).toBeTypeOf("string");
    expect(dump.GH_TOKEN).toBe("keep-gh-token");
    expect(dump.KILN_UNRELATED_HOST_VALUE).toBe("keep-unrelated-host-value");
  }, 45_000);

  test("checks control authentication and the agent listener from the sandbox in kiln doctor", async () => {
    const cascade = await startFakeCascade();
    const fake = fakeOpenCode();
    const repo = projectWithCascade({ cascade: cascadeConfig });
    const result = await runCli({
      args: ["doctor"],
      cwd: repo,
      env: fake.env(cascade),
    });

    expect(result.exitCode).toBe(0);
    expect(result.output).toContain("Cascade gateway");
    expect(result.output).toContain(
      "The host provisioning key minted and revoked a test key for every role.",
    );
    expect(result.output).toContain("Cascade agent listener in the sandbox");
    expect(result.output).toContain(
      "A test run key reached /v1/models from inside the sandbox.",
    );
    expect(cascade.mints).toHaveLength(6);
    expect(cascade.mints.every((item) => item.revoked)).toBe(true);
    expect(cascade.mints.every((item) => item.ttlSeconds === 30)).toBe(true);
    expect(cascade.agentRequests).toHaveLength(1);
    expect(cascade.agentRequests[0]?.pathname).toBe("/v1/models");
    assertNoSecrets({
      output: result.output,
      repo,
      inputEnv: path.join(repo, ".sandcastle", ".env"),
      secrets: [
        cascade.provisioningKey,
        ...cascade.mints.map((item) => item.secret),
      ],
    });
  }, 45_000);

  test.each(doctorFailureCases)(
    "reports the $name error with its own message",
    async ({ error, expected }) => {
      const cascade = await startFakeCascade();
      const fake = fakeOpenCode();
      const repo = projectWithCascade({ cascade: cascadeConfig });
      cascade.state.mintError = error;
      const result = await runCli({
        args: ["doctor", "--host-only"],
        cwd: repo,
        env: fake.env(cascade),
      });
      expect(result.exitCode).toBe(1);
      expect(result.output).toContain(expected);
      assertNoSecrets({
        output: result.output,
        repo,
        inputEnv: path.join(repo, ".sandcastle", ".env"),
        secrets: [cascade.provisioningKey],
      });
    },
    15_000,
  );

  test.each(agentListenerFailureCases)(
    "reports the agent listener $name error before a run starts",
    async ({ error, expected }) => {
      const cascade = await startFakeCascade();
      const fake = fakeOpenCode();
      const repo = projectWithCascade({
        cascade: cascadeConfig,
        envLines: [`FAKE_OPENCODE_DUMP_DIR=${fake.dumpDir}`],
      });
      cascade.state.agentError = error;
      const result = await runCli({
        args: [
          "orchestrate",
          taskFile(),
          "--local",
          "--direct",
          "--vcs",
          "git",
          "--sandbox",
          "no-sandbox",
          "--agent",
          "opencode",
          "--review-agent",
          "builtin",
          "--no-supervisor",
        ],
        cwd: repo,
        env: fake.env(cascade),
      });
      expect(result.exitCode).not.toBe(0);
      expect(result.output).toContain(expected);
      expect(cascade.mints.every((item) => item.revoked)).toBe(true);
      expect(cascade.agentRequests[0]?.pathname).toBe("/v1/models");
      expect(dumpsIn(fake.dumpDir)).toHaveLength(0);
    },
    45_000,
  );

  test("rejects KILN_CASCADE_AGENT_URL without the /v1 path before the run starts", async () => {
    const cascade = await startFakeCascade();
    const fake = fakeOpenCode();
    const repo = projectWithCascade({ cascade: cascadeConfig });
    const result = await runCli({
      args: ["doctor", "--host-only"],
      cwd: repo,
      env: fake.env(cascade, { KILN_CASCADE_AGENT_URL: cascade.controlUrl }),
    });
    expect(result.exitCode).toBe(1);
    expect(result.output).toContain(
      "KILN_CASCADE_AGENT_URL must include the /v1 path",
    );
    expect(cascade.mints).toHaveLength(0);
  }, 45_000);

  test("stops before sandbox creation when the control listener or the agent listener fails", async () => {
    const cascade = await startFakeCascade();
    const fake = fakeOpenCode();
    const repo = projectWithCascade({
      cascade: cascadeConfig,
      envLines: [`FAKE_OPENCODE_DUMP_DIR=${fake.dumpDir}`],
    });
    const common = [
      "orchestrate",
      taskFile(),
      "--local",
      "--direct",
      "--vcs",
      "git",
      "--sandbox",
      "no-sandbox",
      "--agent",
      "opencode",
      "--review-agent",
      "builtin",
      "--no-supervisor",
    ];

    cascade.state.agentError = cascadeWireError(
      404,
      "profile_not_found",
      "unknown model or profile `kiln-plan`",
    );
    const listenerFailure = await runCli({
      args: common,
      cwd: repo,
      env: fake.env(cascade),
    });
    expect(listenerFailure.exitCode).not.toBe(0);
    expect(listenerFailure.output).toContain(
      "did not find the run key's pinned profile",
    );
    expect(cascade.mints.every((item) => item.revoked)).toBe(true);
    expect(dumpsIn(fake.dumpDir)).toHaveLength(0);
    cascade.state.agentError = undefined;

    const closedUrl = await unusedLocalUrl();
    const refused = await runCli({
      args: common,
      cwd: repo,
      env: fake.env(cascade, { KILN_CASCADE_CONTROL_URL: closedUrl }),
    });
    expect(refused.exitCode).not.toBe(0);
    expect(refused.output).toContain(
      "Cannot reach the Cascade control listener.",
    );
    expect(dumpsIn(fake.dumpDir)).toHaveLength(0);

    const missingKeyEnv = fake.env(cascade);
    delete missingKeyEnv.KILN_CASCADE_PROVISIONING_KEY;
    const missing = await runCli({
      args: common,
      cwd: repo,
      env: missingKeyEnv,
    });
    expect(missing.exitCode).not.toBe(0);
    expect(missing.output).toContain("KILN_CASCADE_PROVISIONING_KEY");
    expect(dumpsIn(fake.dumpDir)).toHaveLength(0);
  }, 45_000);

  test("rejects unsupported agents and sandboxes before the run starts", async () => {
    const cascade = await startFakeCascade();
    const fake = fakeOpenCode();
    const repo = projectWithCascade({ cascade: cascadeConfig });
    const base = [
      "orchestrate",
      taskFile(),
      "--local",
      "--direct",
      "--vcs",
      "git",
      "--review-agent",
      "builtin",
      "--no-supervisor",
    ];
    const sandbox = await runCli({
      args: [...base, "--sandbox", "docker", "--agent", "opencode"],
      cwd: repo,
      env: fake.env(cascade),
    });
    expect(sandbox.exitCode).not.toBe(0);
    expect(sandbox.output).toContain(
      "Cascade gateway mode currently supports only native sandboxes",
    );
    const agent = await runCli({
      args: [...base, "--sandbox", "no-sandbox", "--agent", "codex"],
      cwd: repo,
      env: fake.env(cascade),
    });
    expect(agent.exitCode).not.toBe(0);
    expect(agent.output).toContain(
      "Cascade gateway mode currently supports only the opencode agent",
    );
    expect(cascade.mints).toHaveLength(0);
  }, 45_000);

  test.each([
    { label: "with host Cascade variables", cascadeEnv: true },
    { label: "without host Cascade variables", cascadeEnv: false },
  ])(
    "runs the direct path $label and makes no Cascade calls",
    async ({ cascadeEnv }) => {
      const cascade = await startFakeCascade();
      const fake = fakeOpenCode();
      const repo = projectWithoutCascade([
        `FAKE_OPENCODE_DUMP_DIR=${fake.dumpDir}`,
      ]);
      const env = {
        ...directEnv(fake, cascade, cascadeEnv),
        OPENAI_API_KEY: "host-direct-openai-key",
      };
      const result = await runCli({
        args: [
          "orchestrate",
          taskFile(),
          "--local",
          "--direct",
          "--vcs",
          "git",
          "--sandbox",
          "no-sandbox",
          "--agent",
          "opencode",
          "--review-agent",
          "builtin",
          "--max-iterations",
          "1",
          "--no-supervisor",
        ],
        cwd: repo,
        env,
        interruptOn: "Press Ctrl+C",
      });

      expect(result.exitCode).toBe(0);
      expect(cascade.mints).toStrictEqual([]);
      expect(cascade.agentRequests).toStrictEqual([]);
      const dumps = dumpsIn(fake.dumpDir);
      expect(dumps).toHaveLength(3);
      for (const dump of dumps) {
        const dumpEnv = recordAt(dump, "env");
        expect(dumpEnv.KILN_CASCADE_RUN_KEY).toBeNull();
        expect(dumpEnv.OPENCODE_CONFIG).toBeNull();
        expect(dumpEnv.OPENAI_API_KEY).toBe("host-direct-openai-key");
        expect(String(dump.config)).toBe("");
      }
    },
    45_000,
  );

  test("uses host Cascade settings when .sandcastle/.env declares false values", async () => {
    const cascade = await startFakeCascade();
    const fake = fakeOpenCode();
    const falseControlUrl = "http://127.0.0.1:9/false-control";
    const falseAgentUrl = "http://127.0.0.1:9/false-agent/v1";
    const falseProvisioningKey = "false-provisioning-key-should-not-reach";
    const repo = projectWithCascade({
      cascade: cascadeConfig,
      envLines: [
        `FAKE_OPENCODE_DUMP_DIR=${fake.dumpDir}`,
        `KILN_CASCADE_CONTROL_URL=${falseControlUrl}`,
        `KILN_CASCADE_AGENT_URL=${falseAgentUrl}`,
        `KILN_CASCADE_PROVISIONING_KEY=${falseProvisioningKey}`,
        "OPENCODE_API_KEY=upstream-secret-should-not-reach",
        "OPENAI_API_KEY=openai-secret-should-not-reach",
        "TOKENHARBOR_API_KEY=tokenharbor-secret-should-not-reach",
        "CASCADE_ADMIN_TOKEN=admin-secret-should-not-reach",
        "GH_TOKEN=keep-gh-token",
      ],
    });
    const result = await runCli({
      args: [
        "orchestrate",
        taskFile(),
        "--local",
        "--direct",
        "--vcs",
        "git",
        "--sandbox",
        "no-sandbox",
        "--agent",
        "opencode",
        "--review-agent",
        "builtin",
        "--max-iterations",
        "1",
        "--no-supervisor",
      ],
      cwd: repo,
      env: fake.env(cascade),
      interruptOn: "Press Ctrl+C",
    });

    expect(result.exitCode).toBe(0);
    const runMints = assertRoleMints(cascade, [
      { role: "implement", profile: "kiln-code" },
      { role: "review", profile: "kiln-review" },
      { role: "implement", profile: "kiln-code" },
    ]);
    const dumps = dumpsIn(fake.dumpDir);
    expect(dumps).toHaveLength(3);
    for (const dump of dumps) {
      assertDump({ dump, runMints, agentUrl: cascade.agentUrl });
    }
    assertNoSecrets({
      output: result.output,
      repo,
      inputEnv: path.join(repo, ".sandcastle", ".env"),
      secrets: [
        cascade.provisioningKey,
        falseProvisioningKey,
        falseControlUrl,
        falseAgentUrl,
        ...UPSTREAM_SECRETS,
        ...cascade.mints.map((item) => item.secret),
      ],
    });
  }, 45_000);

  test("mints a plan key for the planner and a merger key for integration", async () => {
    const cascade = await startFakeCascade();
    const fake = fakeOpenCode();
    const repo = projectWithCascade({
      cascade: cascadeConfig,
      envLines: [
        `FAKE_OPENCODE_DUMP_DIR=${fake.dumpDir}`,
        "GH_TOKEN=keep-gh-token",
      ],
    });
    const result = await runCli({
      args: [
        "orchestrate",
        taskFile(),
        "--local",
        "--vcs",
        "git",
        "--sandbox",
        "no-sandbox",
        "--agent",
        "opencode",
        "--review-agent",
        "builtin",
        "--max-iterations",
        "1",
        "--no-supervisor",
      ],
      cwd: repo,
      env: fake.env(cascade),
      interruptOn: "Press Ctrl+C",
    });

    expect(result.exitCode).toBe(0);
    const runMints = assertRoleMints(cascade, [
      { role: "plan", profile: "kiln-plan" },
      { role: "implement", profile: "kiln-code" },
      { role: "review", profile: "kiln-review" },
      { role: "implement", profile: "kiln-code" },
    ]);
    const dumps = dumpsIn(fake.dumpDir);
    expect(dumps).toHaveLength(4);
    for (const dump of dumps) {
      assertDump({ dump, runMints, agentUrl: cascade.agentUrl });
    }
    assertNoSecrets({
      output: result.output,
      repo,
      inputEnv: path.join(repo, ".sandcastle", ".env"),
      secrets: [
        cascade.provisioningKey,
        ...UPSTREAM_SECRETS,
        ...cascade.mints.map((item) => item.secret),
      ],
    });
  }, 45_000);

  test("mints fix and supervisor keys and revokes them on a failed review", async () => {
    const cascade = await startFakeCascade();
    const fake = fakeOpenCode();
    const reviewDir = tempDir("kiln-cascade-review-");
    const reviewFile = path.join(reviewDir, "count");
    const repo = projectWithCascade({
      cascade: cascadeConfig,
      supervisor: true,
      envLines: [
        `FAKE_OPENCODE_DUMP_DIR=${fake.dumpDir}`,
        "FAKE_OPENCODE_REVIEW_REJECTIONS=2",
        `FAKE_OPENCODE_REVIEW_FILE=${reviewFile}`,
        "GH_TOKEN=keep-gh-token",
      ],
    });
    const result = await runCli({
      args: [
        "orchestrate",
        taskFile(),
        "--local",
        "--direct",
        "--vcs",
        "git",
        "--sandbox",
        "no-sandbox",
        "--agent",
        "opencode",
        "--review-agent",
        "builtin",
        "--max-iterations",
        "1",
      ],
      cwd: repo,
      env: fake.env(cascade),
      interruptOn: "Press Ctrl+C",
    });

    expect(result.exitCode).toBe(0);
    const runMints = assertRoleMints(cascade, [
      { role: "implement", profile: "kiln-code" },
      { role: "review", profile: "kiln-review" },
      { role: "fix", profile: "kiln-code" },
      { role: "review", profile: "kiln-review" },
      { role: "supervisor", profile: "kiln-plan" },
    ]);
    const dumps = dumpsIn(fake.dumpDir);
    expect(dumps).toHaveLength(5);
    for (const dump of dumps) {
      assertDump({ dump, runMints, agentUrl: cascade.agentUrl });
    }
    assertNoSecrets({
      output: result.output,
      repo,
      inputEnv: path.join(repo, ".sandcastle", ".env"),
      secrets: [
        cascade.provisioningKey,
        ...UPSTREAM_SECRETS,
        ...cascade.mints.map((item) => item.secret),
      ],
    });
  }, 45_000);

  test("mints a review key for PR-Agent and strips host Cascade and provider credentials", async () => {
    const cascade = await startFakeCascade();
    const fake = fakeOpenCode();
    const prAgent = fakePrAgent();
    const repo = projectWithCascade({
      cascade: cascadeConfig,
      reviewAgent: "pr-agent",
      envLines: [
        `FAKE_OPENCODE_DUMP_DIR=${fake.dumpDir}`,
        "OPENCODE_API_KEY=upstream-secret-should-not-reach",
        "OPENAI_API_KEY=openai-secret-should-not-reach",
        "TOKENHARBOR_API_KEY=tokenharbor-secret-should-not-reach",
        "KILN_CASCADE_PROVISIONING_KEY=declared-provisioning-secret-should-not-reach",
        "CASCADE_ADMIN_TOKEN=admin-secret-should-not-reach",
        "GH_TOKEN=keep-gh-token",
      ],
    });
    const env = fake.env(cascade, {
      PR_AGENT_BIN: prAgent.binPath,
      FAKE_PR_AGENT_DUMP_DIR: prAgent.dumpDir,
      FAKE_PR_AGENT_CALL_CASCADE: "1",
      FAKE_OPENCODE_WRITE_FILE: "1",
      OPENCODE_API_KEY: "host-upstream-secret-should-not-reach",
      OPENAI_API_KEY: "host-openai-secret-should-not-reach",
      TOKENHARBOR_API_KEY: "host-tokenharbor-secret-should-not-reach",
    });
    const result = await runCli({
      args: [
        "orchestrate",
        taskFile(),
        "--local",
        "--direct",
        "--vcs",
        "git",
        "--sandbox",
        "no-sandbox",
        "--agent",
        "opencode",
        "--review-agent",
        "pr-agent",
        "--max-iterations",
        "1",
        "--no-supervisor",
      ],
      cwd: repo,
      env,
      interruptOn: "Press Ctrl+C",
    });

    expect(result.exitCode).toBe(0);
    const runMints = assertRoleMints(cascade, [
      { role: "implement", profile: "kiln-code" },
      { role: "review", profile: "kiln-review" },
      { role: "implement", profile: "kiln-code" },
    ]);
    const reviewMint = roleMint(runMints, "review");
    const prEnv = recordAt(singleDump(prAgent.dumpDir), "env");
    expect(prEnv.OPENAI__KEY).toBe(reviewMint.secret);
    expect(prEnv.OPENAI_API_KEY).toBe(reviewMint.secret);
    expect(prEnv.OPENAI__API_BASE).toBe(cascade.agentUrl);
    expect(prEnv.OPENAI_BASE_URL).toBe(cascade.agentUrl);
    expect(prEnv.OPENAI_API_BASE).toBe(cascade.agentUrl);
    expect(prEnv.CONFIG__MODEL).toBe(`openai/${reviewMint.profile}`);
    expect(prEnv.CONFIG__CUSTOM_MODEL_MAX_TOKENS).toBe("8192");
    expect(prEnv.KILN_CASCADE_PROVISIONING_KEY).toBeNull();
    expect(prEnv.KILN_CASCADE_CONTROL_URL).toBeNull();
    expect(prEnv.KILN_CASCADE_AGENT_URL).toBeNull();
    expect(prEnv.KILN_CASCADE_RUN_KEY).toBeNull();
    expect(prEnv.CASCADE_ADMIN_TOKEN).toBeNull();
    expect(prEnv.OPENCODE_API_KEY).toBeNull();
    expect(prEnv.TOKENHARBOR_API_KEY).toBeNull();
    expect(cascade.agentRequests).toContainEqual({
      keyId: reviewMint.id,
      pathname: "/v1/chat/completions",
    });
    const openCodeDumps = dumpsIn(fake.dumpDir);
    expect(openCodeDumps).toHaveLength(2);
    for (const dump of openCodeDumps) {
      assertDump({ dump, runMints, agentUrl: cascade.agentUrl });
    }
    assertNoSecrets({
      output: result.output,
      repo,
      inputEnv: path.join(repo, ".sandcastle", ".env"),
      secrets: [
        cascade.provisioningKey,
        ...UPSTREAM_SECRETS,
        ...cascade.mints.map((item) => item.secret),
      ],
    });
  }, 45_000);

  test("revokes the PR-Agent review key when PR-Agent fails", async () => {
    const cascade = await startFakeCascade();
    const fake = fakeOpenCode();
    const prAgent = fakePrAgent();
    const repo = projectWithCascade({
      cascade: cascadeConfig,
      reviewAgent: "pr-agent",
    });
    const result = await runCli({
      args: [
        "orchestrate",
        taskFile(),
        "--local",
        "--direct",
        "--vcs",
        "git",
        "--sandbox",
        "no-sandbox",
        "--agent",
        "opencode",
        "--review-agent",
        "pr-agent",
        "--max-iterations",
        "1",
        "--no-supervisor",
      ],
      cwd: repo,
      env: fake.env(cascade, {
        FAKE_OPENCODE_DUMP_DIR: fake.dumpDir,
        FAKE_OPENCODE_WRITE_FILE: "1",
        PR_AGENT_BIN: prAgent.binPath,
        FAKE_PR_AGENT_DUMP_DIR: prAgent.dumpDir,
        FAKE_PR_AGENT_FAIL: "1",
      }),
      interruptOn: "Press Ctrl+C",
    });

    expect(result.exitCode).toBe(0);
    assertRoleMints(cascade, [
      { role: "implement", profile: "kiln-code" },
      { role: "review", profile: "kiln-review" },
    ]);
    assertNoSecrets({
      output: result.output,
      repo,
      inputEnv: path.join(repo, ".sandcastle", ".env"),
      secrets: [
        cascade.provisioningKey,
        ...UPSTREAM_SECRETS,
        ...cascade.mints.map((item) => item.secret),
      ],
    });
  }, 45_000);
});
