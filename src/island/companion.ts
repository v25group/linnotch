// Kit as a companion: what Kit wears, what has been earned, and the moments Kit celebrates. Kit is
// drawn in many places at once, so this is one small store they all read, kept in localStorage.
import { useEffect, useState, useSyncExternalStore } from "react";
import { load, save } from "../lib/storage";
import { earned, EYES, festive, owned, WARDROBE, type Count, type Counts, type EyeStyle, type Outfit, type Wear } from "./outfit";

const KEY = "island.kit";
/** What the eyes glow in. */
export const GLOWS = { blue: "#8cd2ff", green: "#5ff0a0", purple: "#bb95ff", pink: "#ff8cc0", orange: "#ffac5c", white: "#ffffff" };
export type Glow = keyof typeof GLOWS;
/** How long Kit celebrates. */
export const CHEER_MS = 4000;

type Companion = {
  /** null: nothing on purpose. undefined: never chosen, so the first thing earned is put on. */
  wear?: Wear | null;
  /** The Eyes look: which eyes, and their glow. undefined: never chosen, like `wear`. */
  eyes?: EyeStyle;
  glow: Glow;
  counts: Counts;
  /** Dress up by itself on special days. */
  days: boolean;
  /** Sit beside the clock on the open island. */
  clock: boolean;
  /** Something was earned that hasn't been looked at in Settings yet. */
  fresh: boolean;
};

const number = (n: unknown) => (typeof n === "number" && n > 0 ? Math.floor(n) : 0);

function read(): Companion {
  let s: Partial<Companion> = {};
  try {
    s = JSON.parse(load(KEY) ?? "") ?? {};
  } catch {
    // Nothing saved, or damaged: start over.
  }
  const counts = { focus: number(s.counts?.focus), lists: number(s.counts?.lists) };
  return {
    wear: s.wear === undefined ? undefined : owned(WARDROBE, s.wear, counts)?.id ?? null,
    eyes: owned(EYES, s.eyes, counts)?.id,
    glow: Object.keys(GLOWS).includes(String(s.glow)) ? s.glow! : "blue",
    counts, days: s.days !== false, clock: s.clock !== false, fresh: !!s.fresh,
  };
}

let state = read();
const listeners = new Set<() => void>();
const subscribe = (f: () => void) => (listeners.add(f), () => void listeners.delete(f));
function set(change: Partial<Companion>) {
  state = { ...state, ...change };
  save(KEY, JSON.stringify(state));
  listeners.forEach((f) => f());
}

export const useCompanion = () => useSyncExternalStore(subscribe, () => state);
export const companion = {
  wear: (wear: Wear | null) => (!wear || owned(WARDROBE, wear, state.counts)) && set({ wear }),
  eyes: (eyes: EyeStyle) => owned(EYES, eyes, state.counts) && set({ eyes }),
  glow: (glow: Glow) => set({ glow }),
  days: (days: boolean) => set({ days }),
  clock: (clock: boolean) => set({ clock }),
  seen: () => state.fresh && set({ fresh: false }),
};

/** Today's special outfit, if there is one and Kit may dress up. */
export const todayOf = (c: Companion, now = new Date()) => (c.days ? festive(now) : null);
/** What Kit has on now. */
export const outfitOf = (c: Companion): Outfit | null => todayOf(c) ?? c.wear ?? null;

let cheeredAt = 0;
const cheers = new Set<() => void>();

/** Something was finished: Kit celebrates. Returns what to say when that has just earned something. */
export function finished(what: Count) {
  cheeredAt = Date.now();
  const counts = { ...state.counts, [what]: state.counts[what] + 1 };
  const wear = earned(WARDROBE, state.counts, counts), eyes = earned(EYES, state.counts, counts);
  const looksOut = load("island.skin") === "eyes"; // the Eyes look
  set({
    counts, fresh: state.fresh || !!wear || !!eyes,
    ...(wear && state.wear === undefined && { wear: wear.id }),
    ...(eyes && looksOut && state.eyes === undefined && { eyes: eyes.id }),
  });
  cheers.forEach((f) => f());
  return looksOut ? eyes && `New eyes earned: ${eyes.label.toLowerCase()}` : wear && `Kit earned something to wear: ${wear.label.toLowerCase()}`;
}

/** True while Kit celebrates, also for a Kit that appears in the middle of it (a pop-up). */
export function useCheering() {
  const left = () => cheeredAt + CHEER_MS - Date.now();
  const [on, setOn] = useState(() => left() > 0);
  useEffect(() => {
    let timer = 0;
    const start = () => {
      clearTimeout(timer);
      setOn(left() > 0);
      if (left() > 0) timer = window.setTimeout(() => setOn(false), left());
    };
    start();
    cheers.add(start);
    return () => (clearTimeout(timer), void cheers.delete(start));
  }, []);
  return on;
}
