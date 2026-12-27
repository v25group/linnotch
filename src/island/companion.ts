// Kit as a companion: what Kit wears, what has been earned, and the moments Kit celebrates. Kit is
// drawn in many places at once, so this is one small store they all read, kept in localStorage.
import { useEffect, useState, useSyncExternalStore } from "react";
import { load, save } from "../lib/storage";
import { earned, festive, has, WARDROBE, type Count, type Counts, type Outfit, type Wear } from "./outfit";

const KEY = "island.kit";
/** How long Kit celebrates. */
export const CHEER_MS = 4000;

type Companion = {
  /** null: nothing on purpose. undefined: never chosen, so the first thing earned is put on. */
  wear?: Wear | null;
  counts: Counts;
  /** Dress up by itself on special days. */
  days: boolean;
  /** Sit beside the clock on the open island. */
  clock: boolean;
  /** Earned, but not looked at in Settings yet. */
  fresh: Wear | null;
};

const known = (id: unknown): Wear | null => WARDROBE.find((w) => w.id === id)?.id ?? null;
const number = (n: unknown) => (typeof n === "number" && n > 0 ? Math.floor(n) : 0);

function read(): Companion {
  let s: Partial<Companion> = {};
  try {
    s = JSON.parse(load(KEY) ?? "") ?? {};
  } catch {
    // Nothing saved, or damaged: start over.
  }
  const counts = { focus: number(s.counts?.focus), lists: number(s.counts?.lists) };
  const wear = s.wear === undefined ? undefined : known(s.wear);
  return { wear: wear && !has(wear, counts) ? null : wear, counts, days: s.days !== false, clock: s.clock !== false, fresh: known(s.fresh) };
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
  wear: (wear: Wear | null) => (!wear || has(wear, state.counts)) && set({ wear }),
  days: (days: boolean) => set({ days }),
  clock: (clock: boolean) => set({ clock }),
  seen: () => state.fresh && set({ fresh: null }),
};

/** What Kit has on now. */
export const outfitOf = (c: Companion, now = new Date()): Outfit | null => (c.days ? festive(now) : null) ?? c.wear ?? null;

let cheeredAt = 0;
const cheers = new Set<() => void>();

/** Something was finished: Kit celebrates. Returns what it has just earned, if anything. */
export function finished(what: Count) {
  cheeredAt = Date.now();
  const counts = { ...state.counts, [what]: state.counts[what] + 1 };
  const got = earned(state.counts, counts);
  set({ counts, ...(got && { fresh: got.id, ...(state.wear === undefined && { wear: got.id }) }) });
  cheers.forEach((f) => f());
  return got;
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
