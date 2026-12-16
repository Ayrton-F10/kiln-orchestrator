import { fireEvent, waitFor } from "@testing-library/dom";
import { afterEach, expect, test, vi } from "vitest";
import { mockIssues, mockRuns } from "../data-source.js";
import { defineAppShell } from "./app-shell-define.js";
import { IssueList } from "./issue-list.js";

defineAppShell();

// jsdom has the element but not the modal methods.
HTMLDialogElement.prototype.showModal = function showModal(
  this: HTMLDialogElement,
): void {
  this.setAttribute("open", "");
};
HTMLDialogElement.prototype.close = function close(
  this: HTMLDialogElement,
): void {
  this.removeAttribute("open");
};

const workspaces = [{ cwd: "/projects/first", label: "First project" }];

const mockWorkGraph = {
  version: 1,
  revision: 1,
  nodes: [
    {
      id: "issue:owner/repo#101",
      issueRef: "owner/repo#101",
      contentSource: "tracker",
      title: "Fix login redirect",
      acceptance: [],
      dependsOn: [],
    },
    {
      id: "issue:owner/repo#101/child",
      parentId: "issue:owner/repo#101",
      contentSource: "local",
      title: "Child",
      acceptance: [],
      dependsOn: [],
    },
  ],
};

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

const mount = async (): Promise<{
  shell: ShadowRoot;
  issueList: IssueList;
  fetcher: ReturnType<typeof vi.fn<typeof fetch>>;
}> => {
  vi.stubGlobal(
    "EventSource",
    class extends EventTarget {
      static readonly CLOSED = 2;
      readyState = 1;
      close(): void {}
    },
  );
  const fetcher = vi.fn<typeof fetch>(async (input) => {
    const url = new URL(requestUrl(input), globalThis.location.href);
    switch (url.pathname) {
      case "/api/workspaces": {
        return Response.json(workspaces);
      }
      case "/api/state": {
        return Response.json({ runs: mockRuns(), graph: [] });
      }
      case "/api/issues": {
        return Response.json({
          tracker: "github-issues",
          issues: mockIssues(),
          canPublish: true,
        });
      }
      case "/api/work-graph": {
        return Response.json({ graph: mockWorkGraph });
      }
      case "/api/agents": {
        return Response.json([{ name: "opencode", defaultModel: "default" }]);
      }
      case "/api/config": {
        return Response.json({});
      }
      case "/api/review-agent": {
        return Response.json({ available: true, output: "" });
      }
      default: {
        return new Response(null, { status: 404 });
      }
    }
  });
  vi.stubGlobal("fetch", fetcher);

  const app = document.createElement("app-shell");
  document.body.append(app);
  const shell = shadowRoot(app);
  const tabs = shadowRoot(query(shell, "workspace-tabs", HTMLElement));
  await waitFor(() => {
    expect(tabs.querySelector(".tab.active")).not.toBeNull();
    expect(
      shadowRoot(query(shell, "run-list", HTMLElement)).querySelector(
        "run-card",
      ),
    ).not.toBeNull();
  });
  return {
    shell,
    issueList: query(shell, "issue-list", IssueList),
    fetcher,
  };
};

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

test("opens the Issues view, hides the run list and search, and shows the count", async () => {
  const { shell, issueList } = await mount();
  const issues = shadowRoot(issueList);
  expect(issueList.hidden).toBe(true);

  fireEvent.click(query(shell, "#issues-nav", HTMLButtonElement));

  await waitFor(() => {
    expect(issues.querySelectorAll(".issue")).toHaveLength(mockIssues().length);
  });
  expect(issueList.hidden).toBe(false);
  expect(query(shell, ".run-library", HTMLElement).hidden).toBe(true);
  expect(query(shell, ".search", HTMLElement).hidden).toBe(true);
  expect(query(shell, "#view-name", HTMLElement).textContent).toBe("Issues");
  expect(
    query(shell, "#issues-nav", HTMLButtonElement).getAttribute("aria-current"),
  ).toBe("page");
  const badge = query(shell, "#issues-count", HTMLElement);
  expect(badge.hidden).toBe(false);
  expect(badge.textContent).toBe(String(mockIssues().length));
});

test("shows the work graph's sub-issue count on an issue row", async () => {
  const { shell, issueList } = await mount();
  const issues = shadowRoot(issueList);
  fireEvent.click(query(shell, "#issues-nav", HTMLButtonElement));
  await waitFor(() => {
    expect(issues.querySelectorAll(".issue").length).toBeGreaterThan(0);
  });
  const row = issues.querySelector('li[data-ref="owner/repo#101"]');
  expect(row).not.toBeNull();
  expect(row?.querySelector(".sub-issues")?.textContent).toBe("1 sub-issue");
});

test("prefills New orchestration from an issue and does not launch it", async () => {
  const { shell, issueList, fetcher } = await mount();
  const issues = shadowRoot(issueList);
  fireEvent.click(query(shell, "#issues-nav", HTMLButtonElement));
  await waitFor(() => {
    expect(issues.querySelectorAll(".issue").length).toBeGreaterThan(0);
  });

  fireEvent.click(
    query(issues, '[data-action="orchestrate"]', HTMLButtonElement),
  );

  const modal = query(shell, "dialog", HTMLDialogElement);
  expect(modal.open).toBe(true);
  const form = shadowRoot(query(shell, "orchestrate-form", HTMLElement));
  await waitFor(() => {
    expect(query(form, 'input[name="issue"]', HTMLInputElement).value).toBe(
      "owner/repo#101",
    );
  });
  expect(query(form, 'input[name="name"]', HTMLInputElement).value).toBe(
    "fix-login-redirect",
  );
  expect(
    query(form, 'textarea[name="prompt"]', HTMLTextAreaElement).value,
  ).toBe(
    "# Fix login redirect\n\nhttps://github.com/owner/repo/issues/101\n\nThe login form sends users to the wrong page.",
  );
  const launches = fetcher.mock.calls.filter(([input]) =>
    requestUrl(input).includes("/api/orchestrate"),
  );
  expect(launches).toHaveLength(0);
});
