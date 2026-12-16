import { fireEvent, waitFor } from "@testing-library/dom";
import { afterEach, expect, test, vi } from "vitest";
import { mockRuns } from "../data-source.js";
import { defineAppShell } from "./app-shell-define.js";
import { RunDetail } from "./run-detail.js";

defineAppShell();

const query = <T extends Element>(
  root: ParentNode,
  selector: string,
  kind: abstract new () => T,
): T => {
  const element = root.querySelector(selector);
  if (!(element instanceof kind)) {
    throw new TypeError(`missing ${selector}`);
  }
  return element;
};

const shadowRoot = (element: Element): ShadowRoot => {
  if (element.shadowRoot === null) {
    throw new Error("missing shadow root");
  }
  return element.shadowRoot;
};

const requestUrl = (input: RequestInfo | URL): string => {
  if (typeof input === "string") {
    return input;
  }
  return input instanceof URL ? input.href : input.url;
};

const deferred = () => {
  let resolveFn!: (value: Response) => void;
  let rejectFn!: (reason?: unknown) => void;
  const promise = new Promise<Response>((resolve, reject) => {
    resolveFn = resolve;
    rejectFn = reject;
  });
  return { promise, resolve: resolveFn, reject: rejectFn };
};

const mount = async (abort: () => Promise<Response>) => {
  vi.stubGlobal(
    "EventSource",
    class extends EventTarget {
      close(): void {}
    },
  );
  vi.stubGlobal("fetch", (input: RequestInfo | URL) => {
    const url = new URL(requestUrl(input), globalThis.location.href);
    switch (url.pathname) {
      case "/api/workspaces": {
        return Promise.resolve(
          Response.json([{ cwd: "/projects/first", label: "First project" }]),
        );
      }
      case "/api/state": {
        return Promise.resolve(Response.json({ runs: mockRuns(), graph: [] }));
      }
      case "/api/runs/run-fix-login/abort": {
        return abort();
      }
      default: {
        return Promise.resolve(new Response(null, { status: 404 }));
      }
    }
  });

  const app = document.createElement("app-shell");
  document.body.append(app);
  const shell = shadowRoot(app);
  const tabs = shadowRoot(query(shell, "workspace-tabs", HTMLElement));
  let runCard: HTMLElement | undefined;
  await waitFor(() => {
    expect(tabs.querySelector(".tab.active")).not.toBeNull();
    const found = shadowRoot(
      query(shell, "run-list", HTMLElement),
    ).querySelector('[data-key="run:run-fix-login"]');
    if (found instanceof HTMLElement) {
      runCard = found;
    }
    expect(runCard).toBeDefined();
  });
  if (runCard === undefined) {
    throw new Error("missing run card");
  }
  return { shell, runCard };
};

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

test.each([
  [404, "Run not found"],
  [409, "This run is no longer active."],
])(
  "shows the server message when abort fails with %i and restores the list button",
  async (status, message) => {
    const pending = deferred();
    const { shell, runCard } = await mount(() => pending.promise);
    query(shadowRoot(runCard), ".abort", HTMLButtonElement).click();
    await waitFor(() => {
      const button = query(shadowRoot(runCard), ".abort", HTMLButtonElement);
      expect(button.disabled).toBe(true);
      expect(button.textContent).toBe("Aborting…");
    });

    pending.resolve(Response.json({ error: message }, { status }));
    await waitFor(() => {
      expect(query(shell, ".banner.error", HTMLElement).textContent).toContain(
        message,
      );
    });
    const restored = query(shadowRoot(runCard), ".abort", HTMLButtonElement);
    expect(restored.disabled).toBe(false);
    expect(restored.textContent).toBe("Abort");
  },
);

test("shows a network error and restores the detail button after abort fails", async () => {
  const pending = deferred();
  const { shell, runCard } = await mount(() => pending.promise);
  fireEvent.click(query(shadowRoot(runCard), ".card", HTMLElement));
  const detail = query(shell, "run-detail", RunDetail);
  await waitFor(() => {
    expect(detail.hidden).toBe(false);
  });
  query(shadowRoot(detail), ".abort", HTMLButtonElement).click();
  await waitFor(() => {
    const button = query(shadowRoot(detail), ".abort", HTMLButtonElement);
    expect(button.disabled).toBe(true);
    expect(button.textContent).toBe("Aborting…");
  });

  pending.reject(new Error("network down"));
  await waitFor(() => {
    expect(query(shell, ".banner.error", HTMLElement).textContent).toContain(
      "network down",
    );
  });
  const restored = query(shadowRoot(detail), ".abort", HTMLButtonElement);
  expect(restored.disabled).toBe(false);
  expect(restored.textContent).toBe("Abort run");
});
