import React from "react";
import ReactDOM from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
import "./index.css";

/** Which window this is. They share this page: the island, Kit's own small one while Kit is out on the
    screen, and the frozen screen of the screen tools. */
function label() {
  try {
    return getCurrentWindow().label;
  } catch {
    return "main";
  }
}

const pages: Record<string, () => Promise<{ default: React.ComponentType }>> = {
  kit: () => import("./island/pet"),
  grab: () => import("./features/screenshots/grab"),
};

(pages[label()] ?? (() => import("./App")))().then(({ default: Page }) =>
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <Page />
    </React.StrictMode>,
  ));
