import "./styles/tokens.css";
import { defineAppShell } from "./components/app-shell.js";

defineAppShell();

const summaryButton = document.querySelector<HTMLButtonElement>("#summary-btn");
summaryButton?.addEventListener("click", () => {
  window.open("/api/summary", "_blank");
});
