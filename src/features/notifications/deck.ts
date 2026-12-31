// The order of the notification cards that are up, and where each one is drawn. No React in here, so
// scripts/deck.test.ts can check it.

/** One card. Its id stays when another message from the same chat takes its place. */
export type Card<T> = { id: string; note: T };
const MAX = 8;

const mod = (a: number, n: number) => ((a % n) + n) % n;
export const rotate = <T,>(list: T[], by: number): T[] => {
  const k = list.length ? mod(by, list.length) : 0;
  return [...list.slice(k), ...list.slice(0, k)];
};

/** A new notification. The cards come back with the one in front first. It drops on top, or, while the front
    one is being read, waits right behind it. A chat has one card, which shows its latest message. */
export function arrive<T>(cards: Card<T>[], front: number, card: Card<T>, same: (a: T, b: T) => boolean, reading: boolean) {
  const [first, ...rest] = rotate(cards, front);
  if (!first) return { cards: [card], drops: false };
  const others = rest.filter((c) => !same(c.note, card.note));
  if (same(first.note, card.note)) return { cards: [{ id: first.id, note: card.note }, ...others], drops: false };
  return { cards: (reading ? [first, card, ...others] : [card, first, ...others]).slice(0, MAX), drops: !reading };
}

/** Where card `i` of `n` is while the deck is turned to `cursor` (2.3: between card 2 and card 3).
    `depth`: 0 in front, 1 right behind it. `out`: how far it has left the deck sideways, up to 1. */
export function place(i: number, cursor: number, n: number) {
  const depth = mod(i - cursor, n);
  if (n - depth < 1e-6) return { depth: 0, out: 0 };
  return depth > n - 1 + 1e-6 ? { depth: 0, out: n - depth } : { depth, out: 0 };
}
