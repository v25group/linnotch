// What a mode changes, and what goes back when it ends. No Windows and no React in here, so
// scripts/plan.test.ts can check it.

/** The things a mode can set. null: this PC doesn't have it right now (no brightness, no microphone,
    or the sound is muted, which a mode leaves alone). */
export type State = { dnd: boolean | null; awake: boolean | null; mic: boolean | null; volume: number | null; brightness: number | null };
export type Values = Partial<State>;
const KEYS = ["dnd", "awake", "mic", "volume", "brightness"] as const;

/** Screens and sound cards round a little. */
const same = (a: unknown, b: unknown) => (typeof a === "number" && typeof b === "number" ? Math.abs(a - b) <= 2 : a === b);

/** Going from `running` (what a mode set, and how it was before) to `want`; `want` is {} to end it.
    `change` is what to do now. Something changed by hand since then is the person's choice: it stays. */
export function plan(now: State, running: { before: Values; set: Values } | null, want: Values) {
  const change: Values = {}, before: Values = {}, set: Values = {};
  const put = <K extends keyof State>(to: Values, key: K, value: State[K]) => void (to[key] = value);
  for (const key of KEYS) {
    const mine = running?.set[key], old = running?.before[key];
    const untouched = mine !== undefined && old !== undefined && same(now[key], mine);
    const home = untouched ? old : now[key];
    const next = want[key];
    if (next !== undefined && next !== null && now[key] !== null) {
      put(set, key, next);
      put(before, key, home);
      if (!same(now[key], next)) put(change, key, next);
    } else if (!same(now[key], home) && home !== null) put(change, key, home);
  }
  return { change, before, set };
}
