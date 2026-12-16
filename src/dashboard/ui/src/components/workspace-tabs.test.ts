import { fireEvent, waitFor } from "@testing-library/dom";
import { afterEach, expect, test, vi } from "vitest";
import { defineWorkspaceTabs, WorkspaceTabs } from "./workspace-tabs.js";

defineWorkspaceTabs();

const workspaces = [
  { cwd: "/projects/first", label: "First project" },
  { cwd: "/projects/second", label: "Second project" },
];

const requestUrl = (input: RequestInfo | URL): string => {
  if (typeof input === "string") {
    return input;
  }
  return input instanceof URL ? input.href : input.url;
};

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

const workspaceChangeCwd = (event: Event): string | undefined => {
  if (!(event instanceof CustomEvent)) {
    return undefined;
  }
  const detail: unknown = event.detail;
  if (typeof detail !== "object" || detail === null || !("cwd" in detail)) {
    return undefined;
  }
  return typeof detail.cwd === "string" ? detail.cwd : undefined;
};

const mount = async (
  removeResponse: () => Promise<Response>,
): Promise<{
  tabs: WorkspaceTabs;
  root: ShadowRoot;
  fetcher: ReturnType<typeof vi.fn<typeof fetch>>;
}> => {
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(requestUrl(input), globalThis.location.href);
    if (url.pathname === "/api/workspaces" && init?.method === "DELETE") {
      return removeResponse();
    }
    if (url.pathname === "/api/workspaces") {
      return Response.json(workspaces);
    }
    return new Response(null, { status: 404 });
  });
  vi.stubGlobal("fetch", fetcher);
  const tabs = new WorkspaceTabs();
  document.body.append(tabs);
  await tabs.loadWorkspaces();
  return { tabs, root: shadowRoot(tabs), fetcher };
};

afterEach(() => {
  vi.unstubAllGlobals();
});

test("confirms before removing a workspace and switches to another tab", async () => {
  const { tabs, root, fetcher } = await mount(async () =>
    Response.json({ ok: true }),
  );
  const changes: (string | undefined)[] = [];
  tabs.addEventListener("workspace-change", (event) => {
    changes.push(workspaceChangeCwd(event));
  });
  fireEvent.click(
    query(root, '.tab[data-cwd="/projects/second"]', HTMLButtonElement),
  );
  changes.length = 0;
  fireEvent.click(query(root, ".remove", HTMLButtonElement));
  expect(root.querySelector("#remove-confirm-btn")).not.toBeNull();
  expect(root.querySelector("#remove-title")?.textContent).toBe(
    "Remove Second project?",
  );
  expect(fetcher.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(
    false,
  );

  fireEvent.click(query(root, "#remove-cancel-btn", HTMLButtonElement));
  expect(root.querySelector("#remove-confirm-btn")).toBeNull();
  expect(fetcher.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(
    false,
  );

  fireEvent.click(query(root, ".remove", HTMLButtonElement));
  fireEvent.click(query(root, "#remove-confirm-btn", HTMLButtonElement));
  await waitFor(() => {
    expect(root.querySelector('.tab[data-cwd="/projects/second"]')).toBeNull();
  });
  expect(tabs.activeWorkspace).toBe("/projects/first");
  expect(changes).toContain("/projects/first");
  expect(root.querySelector("#remove-backdrop")).toBeNull();
  const deleteCall = fetcher.mock.calls.find(
    ([, init]) => init?.method === "DELETE",
  );
  expect(deleteCall?.[0]).toBe("/api/workspaces?cwd=%2Fprojects%2Fsecond");
});

test("keeps the workspace and shows the server error when removal fails", async () => {
  const { root, fetcher } = await mount(async () =>
    Response.json(
      { error: "An orchestration is running in this workspace." },
      { status: 409 },
    ),
  );
  fireEvent.click(query(root, ".remove", HTMLButtonElement));
  fireEvent.click(query(root, "#remove-confirm-btn", HTMLButtonElement));

  await waitFor(() => {
    expect(root.querySelector("#remove-error")?.textContent).toBe(
      "An orchestration is running in this workspace.",
    );
  });
  expect(
    root.querySelector("#remove-error")?.classList.contains("hidden"),
  ).toBe(false);
  expect(
    root.querySelector('.tab[data-cwd="/projects/second"]'),
  ).not.toBeNull();
  expect(query(root, "#remove-confirm-btn", HTMLButtonElement).disabled).toBe(
    false,
  );
  expect(
    fetcher.mock.calls.filter(([, init]) => init?.method === "DELETE"),
  ).toHaveLength(1);
});

test("keeps the workspace and shows a network error when removal fails", async () => {
  const { root } = await mount(async () => {
    throw new Error("network down");
  });
  fireEvent.click(query(root, ".remove", HTMLButtonElement));
  fireEvent.click(query(root, "#remove-confirm-btn", HTMLButtonElement));

  await waitFor(() => {
    expect(root.querySelector("#remove-error")?.textContent).toBe(
      "network down",
    );
  });
  expect(
    root.querySelector('.tab[data-cwd="/projects/second"]'),
  ).not.toBeNull();
});
