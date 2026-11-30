import { fireEvent, waitFor } from "@testing-library/dom";
import { afterEach, expect, it, vi } from "vitest";
import { mockRuns } from "../data-source.js";
import { defineAppShell } from "./app-shell.js";
import type { RunDetail } from "./run-detail.js";

defineAppShell();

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
    const url = new URL(input, window.location.href);
    switch (url.pathname) {
      case "/api/workspaces":
        return Promise.resolve(Response.json(workspaces));
      case "/api/state":
        return Promise.resolve(Response.json({ runs: mockRuns(), graph: [] }));
      case "/api/config":
        return Promise.resolve(
          config(url.searchParams.get("cwd"), init?.signal),
        );
      default:
        return Promise.resolve(new Response(null, { status: 404 }));
    }
  });

  const app = document.createElement("app-shell");
  document.body.append(app);
  const shell = app.shadowRoot!;
  const tabs = shell.querySelector("workspace-tabs")!.shadowRoot!;
  const page = shell.querySelector<HTMLElement>("project-settings")!;
  const settings = page.shadowRoot!;
  const history = shell.querySelector<HTMLElement>(".history")!;
  await waitFor(() => {
    expect(tabs.querySelector(".tab.active")).not.toBeNull();
    expect(
      history.querySelector("run-list")!.shadowRoot!.querySelector("run-card"),
    ).not.toBeNull();
  });
  return { shell, tabs, page, settings, history };
};

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it("opens settings from the sidebar and restores the previous run view", async () => {
  const config = vi.fn(() =>
    Response.json({ agent: "opencode", model: "saved-model" }),
  );
  const { shell, page, settings, history } = await mount(config);
  const open = shell.querySelector<HTMLButtonElement>("#settings-nav")!;
  const list = history.querySelector("run-list")!.shadowRoot!;
  const scroller = shell.querySelector<HTMLElement>(".shell")!;
  const search = shell.querySelector<HTMLInputElement>(".search input")!;
  const detail = history.querySelector<RunDetail>("run-detail")!;
  expect(detail.hidden).toBe(true);
  expect(
    list.querySelector<HTMLDetailsElement>('[data-group="running"]')?.open,
  ).toBe(true);
  fireEvent.input(search, { target: { value: "add-tests" } });
  list
    .querySelector('[data-key="run:run-add-tests"]')!
    .shadowRoot!.querySelector<HTMLElement>(".card")!
    .click();
  expect(detail.run?.runId).toBe("run-add-tests");
  expect(detail.hidden).toBe(false);
  scroller.scrollTop = 80;
  open.click();

  expect(history.hidden).toBe(true);
  expect(scroller.scrollTop).toBe(0);
  expect(open.getAttribute("aria-current")).toBe("page");
  expect(settings.activeElement).toBe(settings.querySelector("h2"));
  await waitFor(() => expect(settings.querySelector("dl")?.hidden).toBe(false));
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
  settings.querySelector<HTMLButtonElement>(".back")!.click();
  expect(page.hidden).toBe(true);
  expect(history.hidden).toBe(false);
  expect(search.value).toBe("add-tests");
  expect(detail.run?.runId).toBe("run-add-tests");
  expect(scroller.scrollTop).toBe(80);
  expect(shell.activeElement).toBe(open);
  expect(open.hasAttribute("aria-current")).toBe(false);
});

it("cancels a stale workspace request and retries a failed request for the new workspace", async () => {
  let resolveFirst!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    resolveFirst = resolve;
  });
  let firstSignal: AbortSignal | null | undefined;
  let attempts = 0;
  const { shell, tabs, page, settings, history } = await mount(
    (cwd, signal) => {
      if (cwd === "/projects/first") {
        firstSignal = signal;
        return pending;
      }
      attempts++;
      return attempts === 1
        ? Response.json({}, { status: 500 })
        : Response.json({ sandboxProvider: "docker" });
    },
  );
  shell.querySelector<HTMLButtonElement>("#settings-nav")!.click();
  expect(settings.querySelector<HTMLElement>(".loading")?.hidden).toBe(false);
  tabs.querySelectorAll<HTMLButtonElement>(".tab")[1].click();
  expect(page.hidden).toBe(true);
  expect(history.hidden).toBe(false);
  expect(firstSignal?.aborted).toBe(true);
  const open = shell.querySelector<HTMLButtonElement>("#settings-nav")!;
  expect(tabs.querySelector(".tab.active")?.textContent).toContain(
    "Second project",
  );

  open.click();
  await waitFor(() =>
    expect(settings.querySelector<HTMLElement>(".failure")?.hidden).toBe(false),
  );
  settings.querySelector<HTMLButtonElement>(".retry")!.click();
  await waitFor(() => expect(settings.querySelector("dl")?.hidden).toBe(false));
  resolveFirst(Response.json({ sandboxProvider: "stale-provider" }));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(settings.querySelector(".workspace strong")?.textContent).toBe(
    "Second project",
  );
  expect(
    settings.querySelector("[data-key=sandboxProvider]")?.textContent,
  ).toBe("docker");
});
