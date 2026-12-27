// Self-check for the notes' checklists. Run: npm test
import assert from "node:assert/strict";
import { allDone, item, onEnter, plain, tick, toggleList, type Edit } from "../src/features/notes/checklist.ts";

const apply = (text: string, e: Edit | null) => (e ? text.slice(0, e.start) + e.insert + text.slice(e.end) : "none");
assert.equal(item("[ ] milk")?.done, false);
assert.equal(item("  - [x] eggs")?.text, "eggs");
assert.equal(item("[ ]")?.text, "");
for (const no of ["[a] x", "see [ ] here", "[x](link)", "[]"]) assert.equal(item(no), null, no);
assert.equal(plain("[X] done"), "done");

assert.equal(apply("[ ] milk", onEnter("[ ] milk", 8)), "[ ] milk\n[ ] ");
assert.equal(apply("a\n- [x] eggs\nb", onEnter("a\n- [x] eggs\nb", 10)), "a\n- [x] eg\n- [ ] gs\nb", "splits, and the new one isn't ticked");
assert.equal(apply("[ ] a\n[ ] ", onEnter("[ ] a\n[ ] ", 10)), "[ ] a\n", "an empty item ends the list");
assert.equal(onEnter("plain", 5), null);
assert.equal(onEnter("[ ] milk", 0), null, "before the box");

assert.equal(apply("one\n\ntwo", toggleList("one\n\ntwo", 0, 8)), "[ ] one\n\n[ ] two");
assert.equal(apply("[ ] one\n[x] two", toggleList("[ ] one\n[x] two", 0, 15)), "one\ntwo");
assert.equal(apply("[x] one\n- two", toggleList("[x] one\n- two", 0, 13)), "[x] one\n[ ] two", "keeps what's ticked");
assert.equal(apply("", toggleList("", 0, 0)), "[ ] ");
assert.equal(apply("a\nb\nc", toggleList("a\nb\nc", 2, 2)), "a\n[ ] b\nc");

assert.equal(apply("a\n[ ] b", tick("a\n[ ] b", 2)), "a\n[x] b");
assert.equal(apply("- [X] b\nc", tick("- [X] b\nc", 0)), "- [ ] b\nc");

assert.ok(allDone("Shop\n[x] milk\n- [X] eggs\n"));
assert.ok(!allDone("[x] milk\n[ ] eggs"));
assert.ok(!allDone("[x] milk"), "one item isn't a list");
assert.ok(!allDone("just text"));
console.log("checklist.ts: all checks passed");
