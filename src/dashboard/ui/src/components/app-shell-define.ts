import { AppShell } from "./app-shell.js";

export const defineAppShell = (): void => {
  if (!customElements.get("app-shell")) {
    customElements.define("app-shell", AppShell);
  }
};
