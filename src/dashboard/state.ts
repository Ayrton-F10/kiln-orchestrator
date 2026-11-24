/* oxlint-disable eslint/max-lines-per-function */
import { Service } from "@deepseek-ai/cordis";
import type { Context } from "@deepseek-ai/cordis";
import { Effect, Runtime } from "effect";
import type { ServerResponse } from "node:http";
import { jjWorkspaceManagerService } from "../JjWorkspaceManager.js";
import type { RunOptions, RunResult } from "../run.js";
import { registerShutdown } from "../shutdownRegistry.js";
import { orchestrationDisplayKey, runDisplayKey } from "./display-ids.js";
import { createDashboardJj } from "./jj.js";
import type { DashboardOwner } from "./orchestration-recovery.js";
import { createRegistry } from "./registry.js";
import type { DashboardRegistry } from "./registry.js";
import { createTracker } from "./tracker.js";
import type {
  DashboardRun,
  DashboardStartOptions,
  OrchestrationHistoryEdit,
  SandcastleDashboard,
} from "./types.js";

/** A tracked repository workspace. */
export interface DashboardWorkspace {
  readonly cwd: string;
  readonly label: string;
  readonly registry: DashboardRegistry;
  readonly vcs: "git" | "jj";
  readonly jj: ReturnType<typeof createDashboardJj>;
  readonly trackRun: (
    options: RunOptions,
    label?: string,
  ) => Promise<RunResult>;
}

const makeWorkspace = (
  options: DashboardStartOptions,
  runTask: (options: RunOptions) => Promise<RunResult>,
  workspace: { cwd: string; owner: DashboardOwner },
): Effect.Effect<DashboardWorkspace> =>
  Effect.gen(function* () {
    const { cwd, owner } = workspace;
    const { jjCommandRunner } = options;
    const registry = yield* Effect.promise(() => createRegistry(cwd, owner));
    const detectedVcs =
      options.vcs === "git"
        ? "git"
        : options.vcs === "jj"
          ? "jj"
          : yield* jjWorkspaceManagerService(jjCommandRunner)
              .validate(cwd)
              .pipe(
                Effect.map(() => "jj" as const),
                Effect.orElseSucceed(() => "git" as const),
              );
    const jj = createDashboardJj(registry, jjCommandRunner, detectedVcs);
    yield* jj.graph;
    const runtime = yield* Effect.runtime();
    const runPromise = Runtime.runPromise(runtime);
    const trackRun = createTracker({
      registry,
      runTask,
      updateJj: (entry) => runPromise(jj.update(entry)),
      forkJjUpdate: (entry) => {
        Runtime.runFork(runtime)(jj.update(entry));
      },
      refreshGraph: () => runPromise(jj.graph).then(() => undefined),
      defaultJjCommandRunner: jjCommandRunner,
    });
    return {
      cwd,
      label: cwd.split("/").filter(Boolean).pop() ?? cwd,
      registry,
      vcs: detectedVcs,
      jj,
      trackRun,
    };
  });

export const canRerun = (
  registry: DashboardRegistry,
  run: Pick<DashboardRun, "status" | "meta" | "checkpoint">,
): boolean => {
  const meta = run.meta;
  if (
    run.status !== "failed" ||
    meta === undefined ||
    !registry.launches.has(meta.orchestrationId)
  )
    return false;
  if (meta.phase === "planner")
    return !registry.plans.has(meta.orchestrationId);
  const plan = registry.plans.get(meta.orchestrationId);
  if (plan?.outcome?.status !== "failed") return false;
  if (meta.phase === "merger") return true;
  return (
    run.checkpoint !== undefined &&
    plan.tasks.some(
      (task) => task.key === meta.taskKey && task.outcome?.status === "failed",
    )
  );
};

declare module "@deepseek-ai/cordis" {
  interface Context {
    kilnDashboard: DashboardState;
  }
}

export class DashboardState extends Service {
  private readonly workspaces = new Map<string, DashboardWorkspace>();
  private readonly knownWorkspaces = new Map<string, DashboardWorkspace>();
  private readonly opening = new Map<string, Promise<DashboardWorkspace>>();
  private closing: Promise<void> | undefined;
  readonly defaultWorkspace: DashboardWorkspace;
  private readonly open: (cwd: string) => Promise<DashboardWorkspace>;

  private constructor(
    ctx: Context,
    defaultWorkspace: DashboardWorkspace,
    open: (cwd: string) => Promise<DashboardWorkspace>,
  ) {
    super(ctx, "kilnDashboard");
    this.defaultWorkspace = defaultWorkspace;
    this.open = open;
    this.workspaces.set(defaultWorkspace.cwd, defaultWorkspace);
    this.knownWorkspaces.set(defaultWorkspace.cwd, defaultWorkspace);
    const unregister = registerShutdown(() => this.stopWorkspaces());
    ctx.effect(() => async () => {
      try {
        await this.close();
      } finally {
        unregister();
      }
    });
  }

  static plugin(
    options: DashboardStartOptions,
    runTask: (options: RunOptions) => Promise<RunResult>,
    owner: DashboardOwner,
  ) {
    return async (ctx: Context): Promise<void> => {
      const open = (cwd: string) =>
        Effect.runPromise(makeWorkspace(options, runTask, { cwd, owner }));
      const defaultWorkspace = await open(options.cwd);
      new DashboardState(ctx, defaultWorkspace, open);
    };
  }

  getWorkspace(
    cwd = this.defaultWorkspace.cwd,
  ): DashboardWorkspace | undefined {
    return this.workspaces.get(cwd);
  }

  listWorkspaces(): Map<
    string,
    { readonly cwd: string; readonly label: string }
  > {
    return new Map(
      [...this.workspaces].map(([cwd, ws]) => [cwd, { cwd, label: ws.label }]),
    );
  }

  addWorkspace(cwd: string): Promise<DashboardWorkspace> {
    if (this.closing !== undefined) {
      return Promise.reject(new Error("Dashboard is closing"));
    }
    const existing = this.knownWorkspaces.get(cwd);
    if (existing !== undefined) {
      this.workspaces.set(cwd, existing);
      return Promise.resolve(existing);
    }
    const pending = this.opening.get(cwd);
    if (pending !== undefined) return pending;
    const workspace = this.open(cwd)
      .then((ws) => {
        this.knownWorkspaces.set(cwd, ws);
        this.workspaces.set(cwd, ws);
        return ws;
      })
      .finally(() => this.opening.delete(cwd));
    this.opening.set(cwd, workspace);
    return workspace;
  }

  async removeWorkspace(cwd: string): Promise<boolean> {
    if (cwd === this.defaultWorkspace.cwd) return false;
    const workspace = this.workspaces.get(cwd);
    if (workspace === undefined) return false;
    workspace.registry.flush();
    this.workspaces.delete(cwd);
    await workspace.registry.displayIds.ready();
    return true;
  }

  async trackRun(options: RunOptions, label?: string): Promise<RunResult> {
    const cwd = options.cwd ?? this.defaultWorkspace.cwd;
    const workspace = this.getWorkspace(cwd) ?? (await this.addWorkspace(cwd));
    if (
      this.closing !== undefined ||
      workspace.registry.shutdownSignal.aborted
    ) {
      throw new Error("Dashboard is closing");
    }
    return workspace.trackRun(options, label);
  }

  async snapshot(workspace: DashboardWorkspace) {
    const { registry } = workspace;
    await registry.displayIds.ready();
    return {
      cwd: registry.cwd,
      runs: [...registry.runs.values()].map((run) => {
        const {
          abortController: _abort,
          checkpoint: _checkpoint,
          ...entry
        } = run;
        const displayId = registry.displayIds.get(runDisplayKey(run));
        return {
          ...entry,
          ...(entry.meta === undefined
            ? { displayId }
            : { orchestrationDisplayId: displayId }),
          canRerun: canRerun(registry, run),
        };
      }),
      plans: [...registry.plans.values()].map((plan) => ({
        ...plan,
        displayId: registry.displayIds.get(
          orchestrationDisplayKey(plan.orchestrationId),
        ),
      })),
      orchestrationHistory: [...registry.orchestrationHistory.values()],
      graph: registry.graph,
      history: registry.history.slice(-200),
    };
  }

  editHistory(
    workspace: DashboardWorkspace,
    id: string,
    edit: OrchestrationHistoryEdit,
  ) {
    const { registry } = workspace;
    if (
      !registry.plans.has(id) &&
      ![...registry.runs.values()].some(
        (run) => run.meta?.orchestrationId === id,
      )
    ) {
      return { status: 404, body: { error: "Orchestration not found" } };
    }
    const previous = registry.orchestrationHistory.get(id);
    const current = previous ?? {
      orchestrationId: id,
      tags: [],
      archived: false,
    };
    const tags = [...current.tags];
    let archived = current.archived;
    if (edit.action === "set-archived") {
      archived = edit.archived;
    } else {
      const index = tags.findIndex(
        (tag) => tag.toLowerCase() === edit.tag.toLowerCase(),
      );
      if (edit.action === "add-tag" && index === -1) tags.push(edit.tag);
      if (edit.action === "remove-tag" && index !== -1) tags.splice(index, 1);
    }
    const updated = { orchestrationId: id, tags, archived };
    registry.orchestrationHistory.set(id, updated);
    if (!registry.flush(true)) {
      if (previous === undefined) registry.orchestrationHistory.delete(id);
      else registry.orchestrationHistory.set(id, previous);
      return {
        status: 500,
        body: { error: "Could not save orchestration history." },
      };
    }
    registry.publish({
      type: "orchestration_history_updated",
      runId: id,
      timestamp: new Date(),
    });
    return { status: 200, body: updated };
  }

  subscribe(workspace: DashboardWorkspace, response: ServerResponse): void {
    const { clients } = workspace.registry;
    clients.add(response);
    response.once("close", () => clients.delete(response));
  }

  private stopWorkspaces(): void {
    for (const ws of this.knownWorkspaces.values()) ws.registry.shutdown();
  }

  close(): Promise<void> {
    if (this.closing !== undefined) return this.closing;
    this.stopWorkspaces();
    this.closing = Promise.allSettled(this.opening.values()).then(async () => {
      this.stopWorkspaces();
      for (const ws of this.knownWorkspaces.values()) {
        for (const client of ws.registry.clients) client.end();
      }
      await Promise.all(
        [...this.knownWorkspaces.values()].map((ws) =>
          ws.registry.displayIds.ready(),
        ),
      );
    });
    return this.closing;
  }

  dashboard(url: string, close: () => Promise<void>): SandcastleDashboard {
    const { registry } = this.defaultWorkspace;
    return {
      url,
      runs: registry.runs,
      plans: registry.plans,
      workspaces: this.listWorkspaces(),
      createLoggingBridge: registry.createLoggingBridge,
      createStandaloneBridge: registry.createStandaloneBridge,
      declarePlan: registry.declarePlan,
      blockTask: registry.blockTask,
      trackRun: (options, label) => this.trackRun(options, label),
      publish: registry.publish,
      addWorkspace: (cwd) => this.addWorkspace(cwd).then(() => undefined),
      removeWorkspace: (cwd) => this.removeWorkspace(cwd),
      close,
    };
  }
}
