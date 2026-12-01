import { afterEach, expect, test, vi } from "vitest";
import type { DashboardState } from "../types.js";
import { launch, runAction, watchState } from "./api.js";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("launches with project defaults and sends run actions to the selected project", async () => {
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({ ok: true }));
  vi.stubGlobal("fetch", fetcher);
  await launch("/my workspace", "# Task", "Example");
  await runAction("/my workspace", "run:step/one", "abort");
  await runAction("/my workspace", "run:step/one", "rerun");
  expect(fetcher.mock.calls).toStrictEqual([
    [
      "/kiln/api/orchestrate?cwd=%2Fmy+workspace",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          cwd: "/my workspace",
          prompt: "# Task",
          name: "Example",
        }),
      },
    ],
    [
      "/kiln/api/runs/run%3Astep%2Fone/abort?cwd=%2Fmy+workspace",
      { method: "POST" },
    ],
    [
      "/kiln/api/runs/run%3Astep%2Fone/rerun?cwd=%2Fmy+workspace",
      { method: "POST" },
    ],
  ]);
});

test("reloads run state when the event stream reconnects and closes it when leaving the panel", async () => {
  vi.useFakeTimers();
  const connections: EventStream[] = [];
  class EventStream extends EventTarget {
    static readonly CLOSED = 2;
    readyState = 1;
    readonly url: string;

    constructor(url: string) {
      super();
      this.url = url;
      connections.push(this);
    }

    close() {
      this.readyState = EventStream.CLOSED;
    }
  }
  vi.stubGlobal("EventSource", EventStream);
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({ runs: [] }));
  vi.stubGlobal("fetch", fetcher);
  const onState = vi.fn<(state: DashboardState) => void>();
  const onError = vi.fn<(error: Error) => void>();

  const watcher = watchState("/project", onState, onError);
  expect(connections[0]?.url).toBe("/kiln/api/events?cwd=%2Fproject");
  await vi.advanceTimersByTimeAsync(0);
  expect(onState).toHaveBeenCalledExactlyOnceWith({ runs: [] });

  connections[0]?.close();
  connections[0]?.dispatchEvent(new Event("error"));
  expect(onError).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(2000);
  expect(connections).toHaveLength(2);
  connections[1]?.dispatchEvent(new Event("open"));
  await vi.advanceTimersByTimeAsync(0);
  expect(onState).toHaveBeenCalledTimes(2);

  watcher.close();
  expect(connections[1]?.readyState).toBe(EventStream.CLOSED);
  const signal = fetcher.mock.calls[1]?.[1]?.signal;
  expect(signal?.aborted).toBe(true);
});
