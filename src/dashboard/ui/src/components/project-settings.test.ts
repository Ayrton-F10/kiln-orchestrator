import { fireEvent, waitFor } from "@testing-library/dom";
import { afterEach, expect, test, vi } from "vitest";
import { mockRuns } from "../data-source.js";
import { defineAppShell } from "./app-shell-define.js";
import type { RunDetail } from "./run-detail.js";

defineAppShell();

const query = (root: ParentNode, selector: string): HTMLElement => {
  const element = root.querySelector<HTMLElement>(selector);
  if (element === null) {
    throw new Error(`missing ${selector}`);
  }
  return element;
};

const queryInput = (root: ParentNode, selector: string): HTMLInputElement => {
  const element = root.querySelector<HTMLInputElement>(selector);
  if (element === null) {
    throw new Error(`missing ${selector}`);
  }
  return element;
};

const queryDetail = (root: ParentNode, selector: string): RunDetail => {
  const element = root.querySelector<RunDetail>(selector);
  if (element === null) {
    throw new Error(`missing ${selector}`);
  }
  return element;
};

const shadowRoot = (element: Element): ShadowRoot => {
  if (element.shadowRoot === null) {
    throw new Error("missing shadow root");
  }
  return element.shadowRoot;
};

const workspaces = [
  { cwd: "/projects/first", label: "First project" },
  { cwd: "/projects/second project", label: "Second project" },
];

const mount = async (
  config: (
    cwd: string | null,
    signal: AbortSignal | null | undefined,
  ) => Response | Promise<Response>,
) => {
  vi.stubGlobal(
    "EventSource",
    class extends EventTarget {
      close(): void {}
    },
  );
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const url = new URL(input, globalThis.location.href);
    switch (url.pathname) {
      case "/api/workspaces": {
        return Promise.resolve(Response.json(workspaces));
      }
      case "/api/state": {
        return Promise.resolve(Response.json({ runs: mockRuns(), graph: [] }));
      }
      case "/api/config": {
        return Promise.resolve(
          config(url.searchParams.get("cwd"), init?.signal),
        );
      }
      default: {
        return Promise.resolve(new Response(null, { status: 404 }));
      }
    }
  });

  const app = document.createElement("app-shell");
  document.body.append(app);
  const shell = shadowRoot(app);
  const tabs = shadowRoot(query(shell, "workspace-tabs"));
  const page = query(shell, "project-settings");
  const settings = shadowRoot(page);
  const history = query(shell, ".history");
  await waitFor(() => {
    expect(tabs.querySelector(".tab.active")).not.toBeNull();
    expect(
      shadowRoot(query(history, "run-list")).querySelector("run-card"),
    ).not.toBeNull();
  });
  return { shell, tabs, page, settings, history };
};

const configForWorkspaceSwitch = ({
  cwd,
  signal,
  pending,
  state,
}: {
  cwd: string | null;
  signal: AbortSignal | null | undefined;
  pending: Promise<Response>;
  state: { attempts: number; firstSignal: AbortSignal | null | undefined };
}): Response | Promise<Response> => {
  if (cwd === "/projects/first") {
    state.firstSignal = signal;
    return pending;
  }
  state.attempts += 1;
  return state.attempts === 1
    ? Response.json({}, { status: 500 })
    : Response.json({ sandboxProvider: "docker" });
};

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

test("opens settings from the sidebar and restores the previous run view", async () => {
  const config = vi.fn<() => Response>(() =>
    Response.json({ agent: "opencode", model: "saved-model" }),
  );
  const { shell, page, settings, history } = await mount(config);
  const open = query(shell, "#settings-nav");
  const list = shadowRoot(query(history, "run-list"));
  const scroller = query(shell, ".shell");
  const search = queryInput(shell, ".search input");
  const detail = queryDetail(history, "run-detail");
  expect(detail.hidden).toBe(true);
  expect(
    list.querySelector<HTMLDetailsElement>('[data-group="running"]')?.open,
  ).toBe(true);
  fireEvent.input(search, { target: { value: "add-tests" } });
  query(
    shadowRoot(query(list, '[data-key="run:run-add-tests"]')),
    ".card",
  ).click();
  expect(detail.run?.runId).toBe("run-add-tests");
  expect(detail.hidden).toBe(false);
  scroller.scrollTop = 80;
  open.click();

  expect(history.hidden).toBe(true);
  expect(scroller.scrollTop).toBe(0);
  expect(open.getAttribute("aria-current")).toBe("page");
  expect(settings.activeElement).toBe(settings.querySelector("h2"));
  await waitFor(() => {
    expect(settings.querySelector("dl")?.hidden).toBe(false);
  });
  expect(config).toHaveBeenCalledWith(
    "/projects/first",
    expect.any(AbortSignal),
  );
  expect(settings.querySelector(".workspace strong")?.textContent).toBe(
    "First project",
  );
  expect(settings.querySelector(".workspace span")?.textContent).toBe(
    "/projects/first",
  );
  expect(settings.querySelector("[data-key=model]")?.textContent).toBe(
    "saved-model",
  );
  expect(settings.querySelector("[data-key=reviewAgent]")?.textContent).toBe(
    "Uses default",
  );

  scroller.scrollTop = 0;
  query(settings, ".back").click();
  expect(page.hidden).toBe(true);
  expect(history.hidden).toBe(false);
  expect(search.value).toBe("add-tests");
  expect(detail.run?.runId).toBe("run-add-tests");
  expect(scroller.scrollTop).toBe(80);
  expect(shell.activeElement).toBe(open);
  expect(open.hasAttribute("aria-current")).toBe(false);
});

test("cancels a stale workspace request and retries a failed request for the new workspace", async () => {
  let resolveFirst!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    resolveFirst = resolve;
  });
  const state: {
    attempts: number;
    firstSignal: AbortSignal | null | undefined;
  } = { attempts: 0, firstSignal: undefined };
  const { shell, tabs, page, settings, history } = await mount((cwd, signal) =>
    configForWorkspaceSwitch({ cwd, signal, pending, state }),
  );
  query(shell, "#settings-nav").click();
  expect(settings.querySelector<HTMLElement>(".loading")?.hidden).toBe(false);
  tabs.querySelectorAll<HTMLButtonElement>(".tab")[1].click();
  expect(page.hidden).toBe(true);
  expect(history.hidden).toBe(false);
  expect(state.firstSignal?.aborted).toBe(true);
  const open = query(shell, "#settings-nav");
  expect(tabs.querySelector(".tab.active")?.textContent).toContain(
    "Second project",
  );

  open.click();
  await waitFor(() => {
    expect(settings.querySelector<HTMLElement>(".failure")?.hidden).toBe(false);
  });
  query(settings, ".retry").click();
  await waitFor(() => {
    expect(settings.querySelector("dl")?.hidden).toBe(false);
  });
  resolveFirst(Response.json({ sandboxProvider: "stale-provider" }));
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
  expect(settings.querySelector(".workspace strong")?.textContent).toBe(
    "Second project",
  );
  expect(
    settings.querySelector("[data-key=sandboxProvider]")?.textContent,
  ).toBe("docker");
});
