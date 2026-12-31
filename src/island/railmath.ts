// Where the dots of the side rail are (rail.tsx). No React in here, so scripts/rail.test.ts can check it.

export const PITCH = 15; // from one dot to the next
export const RAIL_WIDTH = 30;
const SPREAD = 17; // how far the ones around the mouse make room for the icon
const REACH = 19;
const END = SPREAD + 15; // room above the first dot and below the last, for when they spread

export const railLength = (count: number) => (count - 1) * PITCH + 2 * END;
/** Where dot `i` is at rest. In between two dots works too: the pill passes there. */
export const restAt = (i: number) => END + i * PITCH;
/** The dot nearest to `y`: the whole rail can be clicked, not just the dots. */
export const nearest = (y: number, count: number) => Math.max(0, Math.min(count - 1, Math.round((y - END) / PITCH)));

export type Rail = {
  /** The open tab; the dots beside it keep clear of its pill. */
  active: number;
  /** The place the mouse is at, and how much it counts: 0 away, 1 on the rail. */
  focus: number;
  hot: number;
};
/** Where dot `i` is now. What's at the mouse never moves, so nothing slips away from under it. */
export const spotOf = (i: number, { active, focus, hot }: Rail) =>
  restAt(i) + 3.5 * Math.tanh((i - active) * 2.2) + hot * SPREAD * Math.tanh((restAt(i) - focus) / REACH);
/** How much of dot `i` is seen beside the pill, which reaches from tab `a` to `b`: 0 under it, 1 clear of it. */
export const uncovered = (i: number, a: number, b: number) => Math.max(0, Math.min(1, Math.max(Math.min(a, b) - i, i - Math.max(a, b)) / 0.6));
/** How much dot `i` has turned into its icon, 0 to 1. */
export const grown = (i: number, { focus, hot }: Pick<Rail, "focus" | "hot">) => hot * Math.exp(-(((restAt(i) - focus) / 10) ** 2));
