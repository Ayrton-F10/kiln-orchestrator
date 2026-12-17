import { Service } from "@deepseek-ai/cordis";
import type { Context } from "@deepseek-ai/cordis";

import type { Effect } from "effect";
import type { ServerResponse } from "node:http";
import { registerShutdown } from "../kiln/adapters/lifecycle.js";

import type { DashboardRuntime } from "./runtime.js";
import { now } from "./run-factory.js";
import { nextHistory, summarizePlan, summarizeRun } from "./state-helpers.js";
import type { DashboardStatePersistence } from "./state-persistence.js";
import type {
  DashboardStartOptions,
  OrchestrationHistoryEdit,
  SandcastleDashboard,
} from "./types.js";
import { makeWorkspace } from "./workspace.js";
import type { DashboardWorkspace, WorkspaceTarget } from "./workspace.js";

declare module "@deepseek-ai/cordis" {
  interface Context {
    kilnDashboard: DashboardState;
  }
}

interface DashboardStateInput {
  readonly ctx: Context;
  readonly defaultWorkspace: DashboardWorkspace;
  readonly open: (cwd: string) => Effect.Effect<DashboardWorkspace>;
  readonly runtime: DashboardRuntime;
  readonly persistence: DashboardStatePersistence;
}

interface DashboardPluginInput {
  readonly options: DashboardStartOptions;
  readonly runTask: (
    options: Parameters<DashboardWorkspace["trackRun"]>[0],
  ) => ReturnType<DashboardWorkspace["trackRun"]>;
  readonly owner: WorkspaceTarget["owner"];
  readonly runtime: DashboardRuntime;
  readonly persistence: DashboardStatePersistence;
}

export class DashboardState extends Service {
  private readonly workspaces = new Map<string, DashboardWorkspace>();
  private readonly knownWorkspaces = new Map<string, DashboardWorkspace>();
  private readonly opening = new Map<string, Promise<DashboardWorkspace>>();
  private closing: Promise<void> | undefined;
  readonly defaultWorkspace: DashboardWorkspace;
  private readonly open: (cwd: string) => Effect.Effect<DashboardWorkspace>;
  private readonly runtime: DashboardRuntime;
  private readonly persistence: DashboardStatePersistence;

  private constructor(input: DashboardStateInput) {
    super(input.ctx, "kilnDashboard");
    this.defaultWorkspace = input.defaultWorkspace;
    this.open = input.open;
    this.runtime = input.runtime;
    this.persistence = input.persistence;
    this.workspaces.set(input.defaultWorkspace.cwd, input.defaultWorkspace);
    this.knownWorkspaces.set(
      input.defaultWorkspace.cwd,
      input.defaultWorkspace,
    );
    const unregister = registerShutdown(() => {
      this.stopWorkspaces();
    });
    input.ctx.effect(
      () => () =>
        this.close().finally(() => {
          unregister();
        }),
    );
  }

  static plugin(input: DashboardPluginInput) {
    const open = (cwd: string) =>
      makeWorkspace(input.options, input.runTask, {
        cwd,
        owner: input.owner,
        persistence: input.persistence,
      });
    return (ctx: Context): Promise<void> =>
      input.runtime
        .runPromise(open(input.options.cwd))
        .then((defaultWorkspace) => {
          const state = new DashboardState({
            ctx,
            defaultWorkspace,
            open,
            runtime: input.runtime,
            persistence: input.persistence,
          });
          void state;
          return undefined;
        });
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
      [...this.workspaces].map(([cwd, workspace]) => [
        cwd,
        { cwd, label: workspace.label },
      ]),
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
    if (pending !== undefined) {
      return pending;
    }
    const workspace = this.runtime
      .runPromise(this.open(cwd))
      .then((opened) => {
        this.knownWorkspaces.set(cwd, opened);
        this.workspaces.set(cwd, opened);
        return opened;
      })
      .finally(() => {
        this.opening.delete(cwd);
      });
    this.opening.set(cwd, workspace);
    return workspace;
  }

  removeWorkspace(cwd: string): Promise<boolean> {
    if (cwd === this.defaultWorkspace.cwd) {
      return Promise.resolve(false);
    }
    const workspace = this.workspaces.get(cwd);
    if (workspace === undefined) {
      return Promise.resolve(false);
    }
    workspace.registry.flush();
    this.workspaces.delete(cwd);
    return workspace.registry.displayIds.ready().then(() => true);
  }

  trackRun(
    options: Parameters<DashboardWorkspace["trackRun"]>[0],
    label?: string,
  ): ReturnType<DashboardWorkspace["trackRun"]> {
    const cwd = options.cwd ?? this.defaultWorkspace.cwd;
    const found = this.getWorkspace(cwd);
    return Promise.resolve(found ?? this.addWorkspace(cwd)).then(
      (workspace) => {
        if (
          this.closing !== undefined ||
          workspace.registry.shutdownSignal.aborted
        ) {
          throw new Error("Dashboard is closing");
        }
        return workspace.trackRun(options, label);
      },
    );
  }

  snapshot(workspace: DashboardWorkspace) {
    const { registry } = workspace;
    return registry.displayIds.ready().then(() => ({
      cwd: registry.cwd,
      runs: [...registry.runs.values()].map((run) =>
        summarizeRun(registry, run),
      ),
      plans: [...registry.plans.values()].map((plan) =>
        summarizePlan(registry, plan),
      ),
      orchestrationHistory: [...registry.orchestrationHistory.values()],
      graph: registry.graph,
      history: registry.history.slice(-200),
      ...(registry.stateError === undefined
        ? {}
        : { stateError: registry.stateError }),
    }));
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
    const updated = { orchestrationId: id, ...nextHistory(current, edit) };
    registry.orchestrationHistory.set(id, updated);
    if (!registry.flush(true)) {
      if (previous === undefined) {
        registry.orchestrationHistory.delete(id);
      } else {
        registry.orchestrationHistory.set(id, previous);
      }
      return {
        status: 500,
        body: { error: "Could not save orchestration history." },
      };
    }
    registry.publish({
      type: "orchestration_history_updated",
      runId: id,
      timestamp: now(),
    });
    return { status: 200, body: updated };
  }

  subscribe(workspace: DashboardWorkspace, response: ServerResponse): void {
    const { clients } = workspace.registry;
    clients.add(response);
    response.once("close", () => {
      clients.delete(response);
    });
  }

  private stopWorkspaces(): void {
    for (const workspace of this.knownWorkspaces.values()) {
      workspace.registry.shutdown();
    }
  }

  close(): Promise<void> {
    if (this.closing !== undefined) {
      return this.closing;
    }
    this.stopWorkspaces();
    this.closing = Promise.allSettled(this.opening.values())
      .then(() => {
        this.stopWorkspaces();
        for (const workspace of this.knownWorkspaces.values()) {
          for (const client of workspace.registry.clients) {
            client.end();
          }
        }
        return Promise.all(
          [...this.knownWorkspaces.values()].map((workspace) =>
            workspace.registry.displayIds.ready(),
          ),
        );
      })
      .then(() => this.persistence.close?.())
      .then(() => undefined);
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
