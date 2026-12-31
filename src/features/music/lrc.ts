// Reads lyrics with times (LRC: "[01:02.50] words"). No React in here, so scripts/lrc.test.ts can check it.

export type Line = { at: number; text: string };

const STAMP = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const ms = (m: string, s: string, f = "") => Number(m) * 60_000 + Number(s) * 1000 + Number(f.padEnd(3, "0"));

/** The lines in order of time, or null when the text has none. A line sung more than once can have
    several times. Pauses are empty lines. */
export function timedLines(text: string): Line[] | null {
  // "[offset:+500]" shows everything half a second sooner.
  const offset = Number(/\[offset:\s*([+-]?\d+)\s*\]/i.exec(text)?.[1] ?? 0);
  const lines: Line[] = [];
  for (const row of text.split(/\r?\n/)) {
    const times = [...row.matchAll(STAMP)];
    // Some files also time each word, as <01:02.50>.
    const words = row.replace(STAMP, "").replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, "").replace(/\s+/g, " ").trim();
    for (const [, m, s, f] of times) lines.push({ at: Math.max(0, ms(m, s, f) - offset), text: words });
  }
  if (!lines.some((l) => l.text)) return null;
  lines.sort((a, b) => a.at - b.at);
  // A pause right after another says nothing new.
  return lines.filter((l, i) => l.text || (i > 0 && lines[i - 1].text));
}

/** Just the words, for lyrics without times or whose times don't go with this song. */
export function plainLines(text: string): string[] {
  const rows = text.split(/\r?\n/).map((r) => r.replace(STAMP, "").trim()).filter((r) => !/^\[[a-z]+:.*\]$/i.test(r));
  return rows.filter((r, i) => r || (i > 0 && rows[i - 1])).join("\n").trim().split("\n");
}

/** The line being sung at `position` ms, or -1 before the first. */
export function lineAt(lines: Line[], position: number) {
  let i = -1;
  while (i + 1 < lines.length && lines[i + 1].at <= position) i++;
  return i;
}
