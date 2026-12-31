// Self-check for reading lyrics with times. Run: npm test
import assert from "node:assert/strict";
import { lineAt, plainLines, timedLines } from "../src/features/music/lrc.ts";

const text = "[ti:Song]\r\n[00:10.50] one\r\n[00:20.5]two\r\n[00:05.00][00:30.00]again\r\n[00:25.00]\r\n[00:26.00]\r\nno time";
const lines = timedLines(text)!;
assert.deepEqual(lines, [{ at: 5000, text: "again" }, { at: 10500, text: "one" }, { at: 20500, text: "two" }, { at: 25000, text: "" }, { at: 30000, text: "again" }]);
assert.deepEqual([0, 5000, 10499, 24000, 99999].map((t) => lineAt(lines, t)), [-1, 0, 0, 2, 4]);
assert.deepEqual(timedLines("[offset:+500]\n[00:01.00]<00:01.00>a <00:01.50>b"), [{ at: 500, text: "a b" }]);
assert.equal(timedLines("just\nwords"), null);
assert.equal(timedLines("[00:01.00]\n[00:02.00]"), null);
assert.deepEqual(plainLines("[ar:X]\n[00:01.00] one\n\n\ntwo\n"), ["one", "", "two"]);
console.log("lrc.ts: all checks passed");
