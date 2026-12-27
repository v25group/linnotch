// Checklists in plain text: "[ ] milk" and "[x] eggs", also after "- " as in Markdown. The file stays
// readable in Notepad; the editor draws the boxes over it. Tested by scripts/checklist.test.ts.

const ITEM = /^(\s*(?:[-*] )?\[)([ xX])\](?: |$)/;
/** Replace start..end with `insert`. */
export type Edit = { start: number; end: number; insert: string };

/** A line that's an item: how long its marker is, where in the line its mark sits, and its text. */
export function item(line: string) {
  const m = ITEM.exec(line);
  return m && { marker: m[0], mark: m[1].length, done: m[2] !== " ", text: line.slice(m[0].length) };
}
/** Without the marker, for titles and cards. */
export const plain = (line: string) => item(line)?.text ?? line;

const lineStart = (text: string, at: number) => text.lastIndexOf("\n", at - 1) + 1;
const lineEnd = (text: string, at: number) => (text.indexOf("\n", at) + 1 || text.length + 1) - 1;

/** Enter in an item starts the next one; in an empty item it ends the list. null: a normal Enter. */
export function onEnter(text: string, at: number): Edit | null {
  const start = lineStart(text, at), end = lineEnd(text, at);
  const line = text.slice(start, end);
  const it = item(line);
  if (!it || at < start + it.marker.length) return null;
  if (!it.text.trim()) return { start, end, insert: "" };
  return { start: at, end: at, insert: `\n${line.slice(0, it.mark)} ] ` };
}

/** Makes the selected lines items, or plain lines again if they all are. */
export function toggleList(text: string, from: number, to: number): Edit {
  const start = lineStart(text, from), end = lineEnd(text, Math.max(from, to));
  const lines = text.slice(start, end).split("\n");
  const written = lines.filter((l) => l.trim());
  const off = written.length > 0 && written.every(item);
  const insert = lines.map((l) => (off ? l.match(/^\s*/)![0] + plain(l) : (!l.trim() && lines.length > 1) || item(l) ? l : l.replace(/^(\s*)(?:[-*] )?/, "$1[ ] "))).join("\n");
  return { start, end, insert };
}

/** A list of two or more items with every one ticked. */
export function allDone(text: string) {
  const items = text.split("\n").map(item).filter((it) => it !== null);
  return items.length > 1 && items.every((it) => it.done);
}

/** Ticks or unticks the item that starts at `start`. */
export function tick(text: string, start: number): Edit | null {
  const it = item(text.slice(start, lineEnd(text, start)));
  return it && { start: start + it.mark, end: start + it.mark + 1, insert: it.done ? " " : "x" };
}
