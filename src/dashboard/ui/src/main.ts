import "./styles/tokens.css";
import { defineAppShell } from "./components/app-shell-define.js";

if (
  import.meta.env.DEV &&
  new URLSearchParams(globalThis.location.search).get("prototype") === "history"
) {
  void import("./history-prototype/history-prototype.js");
} else {
  defineAppShell();
}
