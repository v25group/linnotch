import React from "react";
import ReactDOM from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
import "./index.css";

/** Two windows share this page: the island, and Kit's own small one while Kit is out on the screen. */
function isKit() {
  try {
    return getCurrentWindow().label === "kit";
  } catch {
    return false;
  }
}

(isKit() ? import("./island/pet") : import("./App")).then(({ default: Page }) =>
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <Page />
    </React.StrictMode>,
  ));
