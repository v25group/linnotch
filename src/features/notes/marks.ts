// Note colours and pins. Kept here and not in the notes, which stay plain text files.
import { useCallback, useState } from "react";
import { load, save } from "../../lib/storage";

export const COLORS = { yellow: "#ffd60a", orange: "#ff9f0a", red: "#ff6b6b", green: "#4fd18b", blue: "#5ab8ff", purple: "#bf8bff" };
export type Color = keyof typeof COLORS;
export type Mark = { color?: Color; pin?: boolean };
const KEY = "island.noteMarks";

function stored(): Record<string, Mark> {
  try {
    const marks = JSON.parse(load(KEY) ?? "{}");
    return marks && typeof marks === "object" && !Array.isArray(marks) ? marks : {};
  } catch {
    return {};
  }
}

export function useMarks() {
  const [marks, setMarks] = useState(stored);
  /** null forgets the note. */
  const mark = useCallback((path: string, change: Mark | null) => {
    const { [path]: old, ...rest } = stored();
    const next = change ? { ...rest, [path]: { ...old, ...change } } : rest;
    save(KEY, JSON.stringify(next));
    setMarks(next);
  }, []);
  return { marks, mark };
}
/** A dark tint of the note's colour, for its card and page. */
export const tint = (color: Color | undefined, strength: number) =>
  color && COLORS[color] ? `color-mix(in srgb, ${COLORS[color]} ${strength}%, #0f0f11)` : undefined;
