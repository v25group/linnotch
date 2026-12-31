// Self-check for the notification cards. Run: npm test
import assert from "node:assert/strict";
import { arrive, place, rotate, type Card } from "../src/features/notifications/deck.ts";

const c = (id: string, note = id): Card<string> => ({ id, note });
const chat = (a: string, b: string) => a[0] === b[0];
const ids = (r: { cards: Card<string>[] }) => r.cards.map((x) => x.id).join("");
const abc = [c("a"), c("b"), c("c")];

assert.deepEqual(rotate([1, 2, 3], 4), [2, 3, 1]);
assert.deepEqual(rotate([1, 2, 3], -1), [3, 1, 2]);
assert.deepEqual(rotate([], 2), []);

assert.deepEqual(arrive([], 0, c("a"), chat, false), { cards: [c("a")], drops: false });
assert.equal(ids(arrive(abc, 0, c("d"), chat, false)), "dabc");
assert.equal(arrive(abc, 0, c("d"), chat, false).drops, true);
assert.equal(ids(arrive(abc, 1, c("d"), chat, false)), "dbca", "the one that was in front is right behind it");
const reading = arrive(abc, 1, c("d"), chat, true);
assert.equal(ids(reading), "bdca", "the one being read stays in front");
assert.equal(reading.drops, false);
assert.deepEqual(arrive(abc, 1, c("x", "b2"), chat, false).cards[0], c("b", "b2"), "the same chat keeps its card");
assert.equal(ids(arrive(abc, 0, c("x", "c2"), chat, false)), "xab", "one card per chat");
let many: Card<string>[] = [];
for (const l of "abcdefghijkl") many = arrive(many, 0, c(l), chat, false).cards;
assert.equal(many.length, 8);
assert.equal(many[0].id, "l");

const near = (p: { depth: number; out: number }, depth: number, out: number) =>
  assert.ok(Math.abs(p.depth - depth) < 1e-6 && Math.abs(p.out - out) < 1e-6, JSON.stringify([p, depth, out]));
near(place(0, 0, 3), 0, 0);
near(place(1, 0, 3), 1, 0);
near(place(0, 0.25, 3), 0, 0.25);
near(place(1, 0.25, 3), 0.75, 0);
near(place(2, -0.25, 3), 0, 0.75);
near(place(0, -0.25, 3), 0.25, 0);
near(place(0, 0.25, 1), 0, 0.25);
near(place(1, 7, 3), 0, 0);
near(place(0, 1.5, 2), 0.5, 0);
near(place(1, 1.5, 2), 0, 0.5);
near(place(0, 3 - 1e-9, 3), 0, 0);
console.log("deck.ts: all checks passed");
