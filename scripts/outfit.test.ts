// Run with `node scripts/outfit.test.ts`: what Kit wears, and when.
import assert from "node:assert/strict";
import { DIWALI, EYES, WARDROBE, earned, festive, owned } from "../src/island/outfit.ts";

const on = (y: number, m: number, d: number) => festive(new Date(y, m - 1, d, 12));
assert.equal(on(2026, 12, 23), null);
assert.equal(on(2026, 12, 24), "santa");
assert.equal(on(2026, 12, 26), "santa");
assert.equal(on(2026, 12, 27), null);
assert.equal(on(2026, 12, 31), "party");
assert.equal(on(2027, 1, 1), "party");
assert.equal(on(2027, 1, 2), null);
assert.equal(on(2027, 1, 13), null);
assert.equal(on(2027, 1, 14), "garland");
assert.equal(on(2027, 1, 17), "garland");
assert.equal(on(2027, 1, 18), null);
assert.equal(on(2027, 10, 28), "lamp");
assert.equal(on(2027, 10, 29), "lamp");
assert.equal(on(2027, 10, 30), null);
assert.equal(on(2050, 10, 29), null); // a year that isn't listed

// Every Diwali listed is the evening before or on a new moon (mean moon, good to about 14 hours).
const MONTH = 29.530588853 * 864e5, NEW = Date.UTC(2000, 0, 6, 18, 14);
for (const [year, at] of Object.entries(DIWALI)) {
  const [m, d] = at.split("-").map(Number);
  const evening = Date.UTC(+year, m - 1, d, 12, 30); // 6 PM in India
  const off = (((evening - NEW) % MONTH) + MONTH) % MONTH;
  const days = Math.min(off, MONTH - off) / 864e5;
  assert.ok(days < 1.6, `${year}: ${days.toFixed(1)} days from the new moon`);
}

const none = { focus: 0, lists: 0 };
assert.equal(owned(WARDROBE, "scarf", none)?.id, "scarf");
assert.equal(owned(WARDROBE, "cap", { focus: 9, lists: 99 }), null);
assert.equal(owned(WARDROBE, "cap", { focus: 10, lists: 0 })?.id, "cap");
assert.equal(owned(WARDROBE, "wings", { focus: 99, lists: 99 }), null);
assert.equal(owned(EYES, "star", none), null);
assert.equal(owned(EYES, "heart", { focus: 0, lists: 5 })?.id, "heart");
assert.equal(earned(WARDROBE, { focus: 9, lists: 0 }, { focus: 10, lists: 0 })?.id, "cap");
assert.equal(earned(EYES, { focus: 9, lists: 0 }, { focus: 10, lists: 0 })?.id, "star");
assert.equal(earned(WARDROBE, { focus: 10, lists: 0 }, { focus: 11, lists: 0 }), null);
assert.equal(earned(WARDROBE, { focus: 49, lists: 0 }, { focus: 50, lists: 0 })?.id, "crown");
assert.equal(earned(WARDROBE, { focus: 0, lists: 4 }, { focus: 0, lists: 5 })?.id, "flower");
console.log("outfit.ts: all checks passed");
