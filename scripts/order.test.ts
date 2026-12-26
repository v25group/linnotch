// Self-check for the dock's order. Run: npm test
import assert from "node:assert/strict";
import { ordered, reorder, step } from "../src/features/settings/order.ts";

const all = ["a", "b", "c", "d"];
for (const nothing of [null, undefined, "x", {}, [], ["gone"]]) assert.deepEqual(ordered(nothing, all), all);
assert.deepEqual(ordered(["d", "c", "b", "a"], all), ["d", "c", "b", "a"]);
assert.deepEqual(ordered(["d", "gone", "b", "a", 5], all), ["d", "b", "c", "a"], "a new tab goes after its neighbour, ids that are gone drop out");
assert.deepEqual(ordered(["c", "b"], all), ["a", "c", "d", "b"], "a new first tab goes first");
assert.deepEqual(ordered(["b", "b", "a"], all), ["b", "c", "d", "a"], "no doubles");

assert.deepEqual(reorder(["a", "b", "c", "d"], ["d", "a", "c"]), ["d", "b", "a", "c"], "the hidden one stays where it was");
assert.deepEqual(step(all, "b", 1), ["a", "c", "b", "d"]);
assert.deepEqual(step(all, "b", -1), ["b", "a", "c", "d"]);
assert.equal(step(all, "a", -1), all);
assert.equal(step(all, "d", 1), all);
console.log("order.ts: all checks passed");
