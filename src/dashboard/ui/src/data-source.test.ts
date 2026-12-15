import { afterEach, expect, test, vi } from "vitest";
import { RealDataSource, mockRuns } from "./data-source.js";
import type { DashboardState } from "./types.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

const firstCall = (
  calls: readonly (readonly [RequestInfo | URL, RequestInit?])[],
): readonly [RequestInfo | URL, RequestInit?] => {
  const [call] = calls;
  if (call === undefined) {
    throw new Error("missing fetch call");
  }
  return call;
};

test("reads recovered run status when the dashboard event stream reconnects", async () => {
  const events = new EventTarget();
  vi.stubGlobal(
    "EventSource",
    class {
      readonly addEventListener = events.addEventListener.bind(events);
      close(): void {}
    },
  );
  const [fixture] = mockRuns();
  const run = { ...fixture, status: "aborted" };
  const fetchState = vi.fn<typeof fetch>(async () =>
    Response.json({ runs: [run], graph: [] }),
  );
  vi.stubGlobal("fetch", fetchState);
  const onState = vi.fn<(state: DashboardState) => void>();
  const unsubscribe = new RealDataSource("/project").subscribe({
    onState,
    onStatus: () => {},
  });

  events.dispatchEvent(new Event("open"));
  events.dispatchEvent(new Event("error"));
  events.dispatchEvent(new Event("open"));

  await vi.waitFor(() => {
    expect(onState).toHaveBeenCalledWith({ runs: [run], graph: [] });
  });
  expect(fetchState).toHaveBeenCalledExactlyOnceWith(
    "/api/state?cwd=%2Fproject",
  );
  unsubscribe();
});

test("reads the issue list for the workspace", async () => {
  const fetcher = vi.fn<typeof fetch>(async () =>
    Response.json({
      tracker: "github-issues",
      issues: [
        {
          ref: "o/r#7",
          title: "Bug",
          url: "https://github.com/o/r/issues/7",
          state: "open",
          labels: ["bug"],
        },
      ],
    }),
  );
  vi.stubGlobal("fetch", fetcher);
  const result = await new RealDataSource("/project").getIssues(
    new AbortController().signal,
  );
  expect(result.issues).toStrictEqual([
    {
      ref: "o/r#7",
      title: "Bug",
      url: "https://github.com/o/r/issues/7",
      state: "open",
      labels: ["bug"],
    },
  ]);
  const [url, init] = firstCall(fetcher.mock.calls);
  expect(url).toBe("/api/issues?cwd=%2Fproject");
  expect(init?.signal).toBeInstanceOf(AbortSignal);
});

test("reads the work graph for the workspace", async () => {
  const fetcher = vi.fn<typeof fetch>(async () =>
    Response.json({ graph: { version: 1, revision: 2, nodes: [] } }),
  );
  vi.stubGlobal("fetch", fetcher);
  const result = await new RealDataSource("/project").getWorkGraph(
    new AbortController().signal,
  );
  expect(result.graph.revision).toBe(2);
  const [url, init] = firstCall(fetcher.mock.calls);
  expect(url).toBe("/api/work-graph?cwd=%2Fproject");
  expect(init?.signal).toBeInstanceOf(AbortSignal);
});

test("reads one job's attempts and incidents by orchestration id", async () => {
  const fetcher = vi.fn<typeof fetch>(async () =>
    Response.json({
      job: {
        id: "job-1",
        status: "failed",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:01:00.000Z",
        maxAttempts: 3,
      },
      attempts: [
        {
          attempt: 1,
          status: "failed",
          startedAt: "2026-01-01T00:00:00.000Z",
        },
      ],
      incidents: [],
    }),
  );
  vi.stubGlobal("fetch", fetcher);
  const result = await new RealDataSource("/project").getJob(
    "job-1",
    new AbortController().signal,
  );
  expect(result?.attempts.map((attempt) => attempt.status)).toStrictEqual([
    "failed",
  ]);
  const [url] = firstCall(fetcher.mock.calls);
  expect(url).toBe("/api/jobs/by-orchestration/job-1?cwd=%2Fproject");
});

test("treats a missing job as no job", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => new Response(null, { status: 404 })),
  );
  const result = await new RealDataSource().getJob(
    "missing",
    new AbortController().signal,
  );
  expect(result).toBeUndefined();
});

test("aborts a run with a POST request for the workspace", async () => {
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({ ok: true }));
  vi.stubGlobal("fetch", fetcher);
  await expect(
    new RealDataSource("/project").abort("run/one"),
  ).resolves.toBeUndefined();
  const [url, init] = firstCall(fetcher.mock.calls);
  expect(url).toBe("/api/runs/run%2Fone/abort?cwd=%2Fproject");
  expect(init?.method).toBe("POST");
});

test.each([
  [404, "Run not found"],
  [409, "This run is no longer active."],
])(
  "shows the server message when abort returns %i",
  async (status, message) => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () =>
        Response.json({ error: message }, { status }),
      ),
    );
    await expect(new RealDataSource("/project").abort("r1")).rejects.toThrow(
      message,
    );
  },
);

test("reports a network failure when abort cannot reach the server", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => {
      throw new Error("network down");
    }),
  );
  await expect(new RealDataSource("/project").abort("r1")).rejects.toThrow(
    "network down",
  );
});

test("reopens the prefixed event stream after Kiln returns a 503", async () => {
  vi.useFakeTimers();
  const originalUrl = location.href;
  history.replaceState(null, "", "/kiln/");

  class Stream extends EventTarget {
    static readonly CLOSED = 2;
    static readonly instances: Stream[] = [];
    readyState = 0;
    readonly url: string;

    constructor(url: string) {
      super();
      this.url = url;
      Stream.instances.push(this);
    }

    close(): void {
      this.readyState = Stream.CLOSED;
    }
  }

  vi.stubGlobal("EventSource", Stream);
  const fetchState = vi.fn<typeof fetch>(async () =>
    Response.json({ runs: [] }),
  );
  vi.stubGlobal("fetch", fetchState);
  const unsubscribe = new RealDataSource().subscribe({
    onState: () => {},
    onStatus: () => {},
  });

  try {
    const [first] = Stream.instances;
    expect(first.url).toBe("/kiln/api/events");
    first.close();
    first.dispatchEvent(new Event("error"));
    await vi.advanceTimersByTimeAsync(2000);
    expect(Stream.instances).toHaveLength(2);
    Stream.instances[1]?.dispatchEvent(new Event("open"));
    expect(fetchState).toHaveBeenCalledExactlyOnceWith("/kiln/api/state");
  } finally {
    unsubscribe();
    vi.useRealTimers();
    history.replaceState(null, "", originalUrl);
  }
});
