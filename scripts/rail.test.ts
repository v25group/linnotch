// Self-check for the side rail's dots. Run: npm test
import assert from "node:assert/strict";
import { PITCH, grown, nearest, railLength, restAt, spotOf, uncovered } from "../src/island/railmath.ts";

for (const n of [4, 9, 12]) {
  assert.equal(nearest(-50, n), 0);
  assert.equal(nearest(9999, n), n - 1);
  for (let i = 0; i < n; i++) assert.equal(nearest(restAt(i) + PITCH * 0.4, n), i);
  for (let active = 0; active < n; active++) for (let at = -1; at < n; at++) {
    const rail = { active, focus: restAt(Math.max(at, 0)), hot: at < 0 ? 0 : 1 };
    const spots = Array.from({ length: n }, (_, i) => spotOf(i, rail));
    spots.forEach((y, i) => {
      assert.ok(y >= 11 && y <= railLength(n) - 11, `dot ${i} of ${n} stays on the rail (${y})`);
      if (i) assert.ok(y - spots[i - 1] > 8, `dots never touch (${y - spots[i - 1]})`);
    });
    if (at < 0) continue;
    if (at) assert.ok(spots[at] - spots[at - 1] > 21, "room for the icon");
    assert.ok(Math.abs(spots[at] - restAt(at)) < 4, "the one under the mouse stays there");
    assert.equal(grown(at, rail), 1);
    if (at) assert.ok(grown(at - 1, rail) < 0.2);
  }
}
// Under the pill no dot shows, also while it stretches from tab to tab; the others show in full.
assert.deepEqual([0, 1, 2, 3, 4].map((i) => uncovered(i, 3, 1)), [1, 0, 0, 0, 1]);
assert.deepEqual([4, 5, 6].map((i) => uncovered(i, 5, 5)), [1, 0, 1]);
console.log("railmath.ts: all checks passed");
