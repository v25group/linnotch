// Settings → Dock: the switch for the desktop dock (src/dock/dock.tsx), which takes the place of the
// Windows taskbar. Off at first.
import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { load, save } from "../../lib/storage";
import { Switch } from "./tabs";

const KEY = "dock.on";
export const LOOK_KEY = "dock.look"; // the dock's own window reads it (src/dock/dock.tsx)

export type Look = "light" | "dark" | "auto";
const LOOKS: { id: Look; label: string }[] = [{ id: "light", label: "Light" }, { id: "dark", label: "Dark" }, { id: "auto", label: "Like Windows" }];
export const storedLook = (): Look => LOOKS.find((l) => l.id === load(LOOK_KEY))?.id ?? "light";

export function useDesktopDock() {
  const [on, setOn] = useState(() => load(KEY) === "1");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = useCallback((next: boolean) => {
    setBusy(true);
    setError(null);
    invoke("dock_set", { on: next })
      .then(() => (save(KEY, next ? "1" : "0"), setOn(next)))
      .catch((e) => (save(KEY, "0"), setOn(false), setError(String(e))))
      .finally(() => setBusy(false));
  }, []);
  useEffect(() => {
    // Turned off from the dock itself, or by Rust when something was wrong with it.
    const off = listen<string | null>("dock-off", (e) => {
      save(KEY, "0");
      setOn(false);
      if (e.payload) setError(e.payload);
    });
    if (load(KEY) === "1") set(true);
    return () => void off.then((f) => f());
  }, [set]);
  return { on, busy, error, set };
}
export type DesktopDock = ReturnType<typeof useDesktopDock>;

export function DockPanel({ dock }: { dock: DesktopDock }) {
  const [look, setLook] = useState(storedLook);
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center gap-2.5 rounded-2xl bg-white/5 px-3.5 py-2.5">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-[12.5px] font-medium">
            Desktop dock
            <span className="rounded-full bg-[#5ab8ff]/18 px-1.5 text-[10px] font-semibold text-[#5ab8ff]">Beta</span>
          </div>
          <div className="text-[11px] text-white/40">Small tiles instead of the Windows taskbar</div>
        </div>
        <Switch on={dock.on} disabled={dock.busy} onClick={() => dock.set(!dock.on)} label="Desktop dock" />
      </div>
      <div className="flex items-center gap-1.5 rounded-2xl bg-white/5 py-1.5 pr-1.5 pl-3.5">
        <div className="min-w-0 flex-1 text-[12.5px] font-medium">Tiles</div>
        {LOOKS.map((l) => (
          <button key={l.id} aria-pressed={look === l.id} onClick={() => (save(LOOK_KEY, l.id), setLook(l.id))}
            className={`h-7 rounded-xl px-2.5 text-[12px] font-medium transition-colors ${look === l.id ? "bg-white/12 ring-1 ring-white/30" : "bg-white/4 text-white/70 hover:bg-white/8"}`}>
            {l.label}
          </button>
        ))}
      </div>
      {dock.error && <div className="px-1 text-[11px] text-[#ff6b6b]">{dock.error}</div>}
      <ul className="flex flex-col gap-1 px-1 text-[11.5px] text-white/50">
        <li>· Right-click an app to keep it in the dock, or to close it.</li>
        <li>· A window that needs the space hides the dock. Touch the bottom edge to get it back.</li>
        <li>· Tray icons: the arrow on the right shows the Windows taskbar for a moment.</li>
        <li>· Your taskbar comes back when you turn this off or quit linnotch.</li>
      </ul>
    </div>
  );
}
