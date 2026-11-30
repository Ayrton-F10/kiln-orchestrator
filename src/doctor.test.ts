import { NodeFileSystem } from "@effect/platform-node";
import { Effect } from "effect";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  findCatalogProvider,
  formatDoctorCheck,
  formatDoctorSummary,
  hostChecks,
  parsePiAuthStatus,
  requiredCredential,
  resolveDoctorContext,
  resolveDoctorSetup,
  summarizeChecks,
} from "./doctor.js";
import type { DoctorCheck } from "./doctor.js";
import { getAgent } from "./InitService.js";
import type { PiCatalog } from "./piConfig.js";
import { parsePiCatalog } from "./piConfig.js";

const CATALOG: PiCatalog = parsePiCatalog("/tmp/models.json", {
  providers: {
    tokenharbor: {
      baseUrl: "https://tokenharbor.example/v1",
      apiKey: "$TOKENHARBOR_API_KEY",
      api: "openai-completions",
      models: [{ id: "deepseek-v4.1-flash", name: "deepseek-v4.1-flash" }],
    },
  },
});

const piAgent = getAgent("pi");
const claudeAgent = getAgent("claude-code");
if (piAgent === undefined || claudeAgent === undefined) {
  throw new Error("the agent registry is missing pi or claude-code");
}

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

/** A project directory with a `.sandcastle/` and the given files. */
const project = async (files: {
  readonly config?: string;
  readonly env?: string;
}): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), "doctor-"));
  tempDirs.push(dir);
  await mkdir(join(dir, ".sandcastle"), { recursive: true });
  if (files.config !== undefined) {
    await writeFile(join(dir, ".sandcastle", "config.json"), files.config);
  }
  if (files.env !== undefined) {
    await writeFile(join(dir, ".sandcastle", ".env"), files.env);
  }
  return dir;
};

const check = (
  checks: readonly DoctorCheck[],
  title: string,
): DoctorCheck | undefined => checks.find((entry) => entry.title === title);

// ---------------------------------------------------------------------------
// The setup
// ---------------------------------------------------------------------------

describe("the doctor's setup", () => {
  it("comes from .sandcastle/config.json", async () => {
    const dir = await project({
      config: JSON.stringify({
        agent: "pi",
        model: "tokenharbor/deepseek-v4.1-flash",
        sandboxProvider: "bwrap",
      }),
    });

    const setup = await Effect.runPromise(
      resolveDoctorSetup({
        cwd: dir,
        config: {
          agent: "pi",
          model: "tokenharbor/deepseek-v4.1-flash",
          sandboxProvider: "bwrap",
        },
        overrides: {},
      }).pipe(Effect.provide(NodeFileSystem.layer)),
    );

    expect(setup.agent.name).toBe("pi");
    expect(setup.model).toBe("tokenharbor/deepseek-v4.1-flash");
    expect(setup.sandbox).toBe("bwrap");
  });

  it("lets the command line win over the config", async () => {
    const setup = await Effect.runPromise(
      resolveDoctorSetup({
        cwd: "/tmp",
        config: { agent: "pi", model: "pi-model", sandboxProvider: "bwrap" },
        overrides: { agent: "codex", model: "codex-model", sandbox: "docker" },
      }).pipe(Effect.provide(NodeFileSystem.layer)),
    );

    expect(setup.agent.name).toBe("codex");
    expect(setup.model).toBe("codex-model");
    expect(setup.sandbox).toBe("docker");
  });

  it("keeps an unknown agent as a name, so the doctor can report it", async () => {
    const setup = await Effect.runPromise(
      resolveDoctorSetup({
        cwd: "/tmp",
        config: undefined,
        overrides: { agent: "nonexistent" },
      }).pipe(Effect.provide(NodeFileSystem.layer)),
    );

    expect(setup.agent.name).toBe("nonexistent");
    expect(setup.model).toBe("");
  });
});

// ---------------------------------------------------------------------------
// The catalog
// ---------------------------------------------------------------------------

describe("the model's catalog provider", () => {
  it("is the provider that serves the model", () => {
    const found = findCatalogProvider(
      CATALOG,
      "tokenharbor/deepseek-v4.1-flash",
    );

    expect(found.provider?.name).toBe("tokenharbor");
    expect(found.missing).toBeUndefined();
  });

  it("ignores pi's thinking-level suffix on the model id", () => {
    const found = findCatalogProvider(
      CATALOG,
      "tokenharbor/deepseek-v4.1-flash:high",
    );

    expect(found.provider?.name).toBe("tokenharbor");
  });

  it("reports a provider the catalog doesn't have", () => {
    const found = findCatalogProvider(CATALOG, "other/model");

    expect(found.provider).toBeUndefined();
    expect(found.missing).toBe("provider");
  });

  it("reports a model the provider doesn't have", () => {
    const found = findCatalogProvider(CATALOG, "tokenharbor/other-model");

    expect(found.provider?.name).toBe("tokenharbor");
    expect(found.missing).toBe("model");
  });
});

describe("the credential the agent needs", () => {
  it("is the env var the catalog's provider names", () => {
    const credential = requiredCredential({
      agent: piAgent,
      model: "tokenharbor/deepseek-v4.1-flash",
      catalog: CATALOG,
    });

    expect(credential.vars).toStrictEqual(["TOKENHARBOR_API_KEY"]);
  });

  it("falls back to pi's usual key when there's no custom provider", () => {
    const credential = requiredCredential({
      agent: piAgent,
      model: "anthropic/claude-haiku-5-5",
      catalog: undefined,
    });

    expect(credential.vars).toStrictEqual(["ANTHROPIC_API_KEY"]);
  });

  it("is the registry's vars for every other agent", () => {
    const credential = requiredCredential({
      agent: claudeAgent,
      model: "claude-opus-4-8",
      catalog: undefined,
    });

    expect(credential.vars).toStrictEqual([
      "CLAUDE_CODE_OAUTH_TOKEN",
      "ANTHROPIC_API_KEY",
    ]);
  });
});

// ---------------------------------------------------------------------------
// Pi's own answers
// ---------------------------------------------------------------------------

describe("pi's credential check", () => {
  it("reads a ready answer", () => {
    const parsed = parsePiAuthStatus(
      '{"status":"ready","provider":"tokenharbor","authType":"api_key"}',
    );

    expect(parsed).toStrictEqual({
      status: "ready",
      provider: "tokenharbor",
      authType: "api_key",
    });
  });

  it("reads a missing credential", () => {
    const parsed = parsePiAuthStatus(
      '{"status":"not_ready","provider":"tokenharbor","reason":"credentials_not_configured"}',
    );

    expect(parsed?.status).toBe("not_ready");
    expect(parsed?.reason).toBe("credentials_not_configured");
  });

  it("reads an unknown model", () => {
    const parsed = parsePiAuthStatus(
      '{"status":"invalid","provider":"tokenharbor/model","reason":"invalid_state"}',
    );

    expect(parsed?.status).toBe("invalid");
  });

  it("is nothing when the output isn't pi's", () => {
    expect(parsePiAuthStatus("command not found")).toBeUndefined();
    expect(parsePiAuthStatus("")).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// The host checks
// ---------------------------------------------------------------------------

describe("the doctor's host checks", () => {
  it("fails a directory with no .sandcastle/", async () => {
    const dir = await mkdtemp(join(tmpdir(), "doctor-"));
    tempDirs.push(dir);

    const checks = await Effect.runPromise(
      hostChecks(
        await Effect.runPromise(
          resolveDoctorContext({
            cwd: dir,
            config: undefined,
            overrides: {},
          }).pipe(Effect.provide(NodeFileSystem.layer)),
        ),
      ).pipe(Effect.provide(NodeFileSystem.layer)),
    );

    expect(check(checks, "project")?.status).toBe("fail");
  });

  it("fails when the project declares no env vars", async () => {
    const dir = await project({ config: JSON.stringify({ agent: "pi" }) });

    const checks = await Effect.runPromise(
      hostChecks(
        await Effect.runPromise(
          resolveDoctorContext({
            cwd: dir,
            config: { agent: "pi" },
            overrides: {},
          }).pipe(Effect.provide(NodeFileSystem.layer)),
        ),
      ).pipe(Effect.provide(NodeFileSystem.layer)),
    );

    expect(check(checks, "declared env vars")?.status).toBe("fail");
  });

  it("fails when the agent's credential is not declared", async () => {
    const dir = await project({
      config: JSON.stringify({ agent: "codex" }),
      env: "SOMETHING_ELSE=1\n",
    });

    const checks = await Effect.runPromise(
      hostChecks(
        await Effect.runPromise(
          resolveDoctorContext({
            cwd: dir,
            config: { agent: "codex" },
            overrides: {},
          }).pipe(Effect.provide(NodeFileSystem.layer)),
        ),
      ).pipe(Effect.provide(NodeFileSystem.layer)),
    );

    const credential = check(checks, "agent credential");
    expect(credential?.status).toBe("fail");
    expect(credential?.detail).toContain("CODEX_API_KEY");
  });

  it("warns about a declared var that carries no value", async () => {
    const dir = await project({
      config: JSON.stringify({ agent: "codex" }),
      env: "CODEX_API_KEY=\n",
    });

    const checks = await Effect.runPromise(
      hostChecks(
        await Effect.runPromise(
          resolveDoctorContext({
            cwd: dir,
            config: { agent: "codex" },
            overrides: {},
          }).pipe(Effect.provide(NodeFileSystem.layer)),
        ),
      ).pipe(Effect.provide(NodeFileSystem.layer)),
    );

    expect(check(checks, "declared env vars")?.status).toBe("warn");
    expect(check(checks, "agent credential")?.status).toBe("fail");
  });
});

// ---------------------------------------------------------------------------
// The report
// ---------------------------------------------------------------------------

describe("the doctor's report", () => {
  const ok: DoctorCheck = { title: "a", status: "ok", detail: "fine" };
  const warn: DoctorCheck = { title: "b", status: "warn", detail: "hmm" };
  const fail: DoctorCheck = {
    title: "c",
    status: "fail",
    detail: "broken",
    hint: "fix it",
  };
  const skipped: DoctorCheck = { title: "d", status: "skip", detail: "n/a" };
  const checks: readonly DoctorCheck[] = [ok, warn, fail, skipped];

  it("counts the failures and warnings", () => {
    const report = summarizeChecks(checks);

    expect(report.failures).toBe(1);
    expect(report.warnings).toBe(1);
  });

  it("prints a check with its hint", () => {
    expect(formatDoctorCheck(fail)).toBe("c — broken\n→ fix it");
    expect(formatDoctorCheck(ok)).toBe("a — fine");
  });

  it("says what the checks add up to", () => {
    expect(formatDoctorSummary(summarizeChecks(checks))).toBe(
      "1 check failed.",
    );
    expect(formatDoctorSummary(summarizeChecks([ok, warn]))).toBe(
      "Nothing failed, but 1 warning.",
    );
    expect(formatDoctorSummary(summarizeChecks([ok]))).toBe("Nothing to fix.");
  });
});
