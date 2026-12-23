import React from "react";
import ReactDOM from "react-dom/client";
import "./index.css";

// Two windows share this page: the island, and the desktop dock (src-tauri/src/dock.rs) when it's on.
const label = (window as unknown as { __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: string } } } })
  .__TAURI_INTERNALS__?.metadata?.currentWindow?.label;
const page = label === "dock" ? import("./dock/dock") : import("./App");

page.then(({ default: Page }) =>
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <Page />
    </React.StrictMode>,
  ),
);
