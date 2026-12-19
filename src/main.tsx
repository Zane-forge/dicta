import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App";
import { applyAppearance, readAppearance } from "./lib/appearance";
import { applyVisualMode, readVisualMode } from "./lib/visualMode";
import "./styles/global.css";

applyVisualMode(readVisualMode());
applyAppearance(readAppearance());

const root = document.getElementById("root");
if (!root) {
  throw new Error("root element missing");
}

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
