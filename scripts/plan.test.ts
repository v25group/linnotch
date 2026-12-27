// Self-check for what a mode changes and puts back. Run: npm test
import assert from "node:assert/strict";
import { plan, type State } from "../src/features/controls/plan.ts";

const day: State = { dnd: false, awake: false, mic: false, volume: 60, brightness: 80 };
const night = { dnd: true, volume: 20, brightness: 20 }, meeting = { dnd: true, awake: true };

const a = plan(day, null, night);
assert.deepEqual(a.change, night);
assert.deepEqual(a.before, { dnd: false, volume: 60, brightness: 80 });
const inNight: State = { ...day, dnd: true, volume: 21, brightness: 20 }; // rounded by the sound card
assert.deepEqual(plan(inNight, a, {}).change, { dnd: false, volume: 60, brightness: 80 }, "everything goes back");
assert.deepEqual(plan({ ...inNight, volume: 45 }, a, {}).change, { dnd: false, brightness: 80 }, "a volume changed by hand stays");

const b = plan(inNight, a, meeting);
assert.deepEqual(b.change, { awake: true, volume: 60, brightness: 80 }, "switching puts back what the new one doesn't set");
assert.deepEqual(b.before, { dnd: false, awake: false }, "and remembers how it was before both");
assert.deepEqual(plan({ ...day, dnd: true, awake: true }, b, {}).change, { dnd: false, awake: false });

const on = plan({ ...day, dnd: true }, null, meeting);
assert.deepEqual(on.change, { awake: true });
assert.deepEqual(plan({ ...day, dnd: true, awake: true }, on, {}).change, { awake: false }, "it was on already, so it stays on");

const desktop: State = { ...day, brightness: null, volume: null };
assert.deepEqual(plan(desktop, null, night), { change: { dnd: true }, before: { dnd: false }, set: { dnd: true } }, "what this PC hasn't got is left out");
assert.deepEqual(plan({ ...inNight, brightness: null }, a, {}).change, { dnd: false, volume: 60 }, "a screen that's gone");
assert.deepEqual(plan(day, null, {}).change, {});
assert.deepEqual(plan(day, null, { volume: 0 }).change, { volume: 0 });
console.log("plan.ts: all checks passed");
