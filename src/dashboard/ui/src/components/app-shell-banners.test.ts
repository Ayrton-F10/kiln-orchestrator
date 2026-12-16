import { expect, test } from "vitest";
import { renderShellBanners } from "./app-shell-banners.js";

const banners = (): ShadowRoot => {
  const host = document.createElement("div");
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = '<div class="banners"></div>';
  return root;
};

test("shows a warning when the dashboard state was recovered", () => {
  const root = banners();
  renderShellBanners(root, {
    error: null,
    actionError: null,
    success: "",
    stateError: "The dashboard state could not be read and was preserved.",
  });

  const banner = root.querySelector(".banner.warning");
  expect(banner?.textContent).toContain("could not be read");
});

test("escapes the state message", () => {
  const root = banners();
  renderShellBanners(root, {
    error: null,
    actionError: null,
    success: "",
    stateError: "<script>alert(1)</script>",
  });

  const banner = root.querySelector(".banner.warning");
  expect(banner?.innerHTML).not.toContain("<script>");
  expect(banner?.textContent).toContain("<script>");
});

test("shows and escapes an action error", () => {
  const root = banners();
  renderShellBanners(root, {
    error: null,
    actionError: "<img src=x onerror=alert(1)> Run not found",
    success: "",
    stateError: null,
  });

  const banner = root.querySelector('.banner.error[role="alert"]');
  expect(banner?.innerHTML).not.toContain("<img");
  expect(banner?.textContent).toBe(
    "<img src=x onerror=alert(1)> Run not found",
  );
});
