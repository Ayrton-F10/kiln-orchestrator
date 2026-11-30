import { Effect, Runtime } from "effect";
import { orchestrationDisplayKey, runDisplayKey } from "./display-ids.js";
import type { DashboardOwner } from "./orchestration-recovery.js";
import type { DashboardRegistry } from "./registry-types.js";
import type { DashboardEvent } from "./types.js";

interface PublisherInput {
  readonly runs: DashboardRegistry["runs"];
  readonly history: DashboardRegistry["history"];
  readonly clients: DashboardRegistry["clients"];
  readonly activeOrchestrations: DashboardRegistry["activeOrchestrations"];
  readonly displayIds: DashboardRegistry["displayIds"];
  readonly owner: DashboardOwner;
  readonly save: () => boolean;
  readonly aborted: () => boolean;
}

const observeEvent = (
  event: DashboardEvent,
  input: PublisherInput,
): boolean => {
  let persistNow = false;
  let orchestrationId: string | undefined;
  if (event.type === "run_started") {
    const run = input.runs.get(event.runId);
    if (run !== undefined) {
      input.displayIds.add(runDisplayKey(run));
    }
    orchestrationId = run?.meta?.orchestrationId;
  } else if (event.type === "plan_declared") {
    input.displayIds.add(orchestrationDisplayKey(event.runId));
    orchestrationId = event.runId;
    persistNow = true;
  } else if (event.type === "orchestration_started") {
    orchestrationId = event.runId;
  } else if (event.type === "orchestration_finished") {
    persistNow = input.activeOrchestrations.delete(event.runId);
  }
  if (
    orchestrationId !== undefined &&
    !input.activeOrchestrations.has(orchestrationId)
  ) {
    input.activeOrchestrations.set(orchestrationId, input.owner);
    persistNow = true;
  }
  return persistNow;
};

const runFork = Runtime.runFork(Runtime.defaultRuntime);

const makeSaver = (input: PublisherInput) => {
  let dirty = false;
  let generation = 0;
  let saveFiber: ReturnType<typeof runFork> | undefined;
  const flush = (force = false): boolean => {
    generation++;
    saveFiber = undefined;
    if (input.aborted()) {
      return false;
    }
    if (!force && !dirty) {
      return true;
    }
    dirty = !input.save();
    return !dirty;
  };
  const scheduleSave = (): void => {
    dirty = true;
    if (saveFiber !== undefined) {
      return;
    }
    const token = ++generation;
    saveFiber = runFork(
      Effect.sleep("1 second").pipe(
        Effect.zipRight(
          Effect.sync(() => {
            if (token === generation) {
              saveFiber = undefined;
              flush();
            }
          }),
        ),
      ),
    );
  };
  return { flush, scheduleSave };
};

/** Build the registry's event publisher and its debounced state writer. */
export const makePublisher = (input: PublisherInput) => {
  const { flush, scheduleSave } = makeSaver(input);
  const publish = (event: DashboardEvent): void => {
    if (input.aborted()) {
      return;
    }
    const persistNow = observeEvent(event, input);
    input.history.push(event);
    if (input.history.length > 2000) {
      input.history.shift();
    }
    const payload = `data: ${JSON.stringify(event)}\n\n`;
    for (const client of input.clients) {
      client.write(payload);
    }
    scheduleSave();
    if (persistNow) {
      flush();
    }
  };
  return { flush, publish };
};
