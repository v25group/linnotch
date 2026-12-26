// Muted apps: their notifications collect in the tab without a pop-up or a badge, for a while or
// until unmuted. Read outside React too (island/system.tsx decides what pops up).
import { useSyncExternalStore } from "react";
import { load, save } from "../../lib/storage";

/** `until`: Unix ms, or 0 for "until unmuted". */
export type Mute = { name: string; until: number };
const KEY = "island.mutedApps";

let mutes: Record<string, Mute> = (() => {
  try {
    const saved = JSON.parse(load(KEY) ?? "{}");
    return saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
  } catch {
    return {};
  }
})();
const listeners = new Set<() => void>();

const holds = (m: Mute | undefined, now: number) => !!m && (m.until === 0 || m.until > now);
export const isMuted = (app: string) => holds(mutes[app], Date.now());

/** Mutes an app for `ms`, or until it's unmuted (0). null unmutes it. */
export function setMute(app: string, name: string, ms: number | null) {
  const now = Date.now();
  const rest = Object.fromEntries(Object.entries(mutes).filter(([id, m]) => id !== app && holds(m, now)));
  mutes = ms === null ? rest : { ...rest, [app]: { name, until: ms ? now + ms : 0 } };
  save(KEY, JSON.stringify(mutes));
  listeners.forEach((f) => f());
}

/** The apps muted at `now`. */
export function useMutes(now: number) {
  const all = useSyncExternalStore((f) => (listeners.add(f), () => void listeners.delete(f)), () => mutes);
  return Object.fromEntries(Object.entries(all).filter(([, m]) => holds(m, now)));
}
