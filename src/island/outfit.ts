// What Kit wears: something picked in Settings → Kit, some of it earned, and an outfit of its own on
// special days. Only the rules are here, without React; companion.ts keeps the choice and kit.tsx
// draws it. Tested by scripts/outfit.test.ts.

export type Wear = "scarf" | "glasses" | "bow" | "cap" | "flower" | "crown";
/** Only for special days. */
export type Festive = "garland" | "lamp" | "santa" | "party";
export type Outfit = Wear | Festive;
export type Count = "focus" | "lists";
export type Counts = Record<Count, number>;

/** How many finished focus sessions or checklists it takes. */
export type Needs = { of: Count; count: number };
export const WARDROBE: { id: Wear; label: string; needs?: Needs }[] = [
  { id: "scarf", label: "Scarf" },
  { id: "glasses", label: "Glasses" },
  { id: "bow", label: "Bow" },
  { id: "cap", label: "Cap", needs: { of: "focus", count: 10 } },
  { id: "flower", label: "Flower", needs: { of: "lists", count: 5 } },
  { id: "crown", label: "Crown", needs: { of: "focus", count: 50 } },
];

/** The Eyes look has its own things: different eyes. */
export type EyeStyle = "round" | "cat" | "robot" | "sleepy" | "star" | "heart";
export const EYES: { id: EyeStyle; label: string; needs?: Needs }[] = [
  { id: "round", label: "Round" },
  { id: "cat", label: "Cat" },
  { id: "robot", label: "Robot" },
  { id: "sleepy", label: "Sleepy" },
  { id: "star", label: "Star", needs: { of: "focus", count: 10 } },
  { id: "heart", label: "Heart", needs: { of: "lists", count: 5 } },
];

export const has = ({ needs }: { needs?: Needs }, counts: Counts) => !needs || counts[needs.of] >= needs.count;
/** The one with this id, if there is one and it's earned. */
export const owned = <T extends { id: string; needs?: Needs }>(list: T[], id: unknown, counts: Counts) => list.find((x) => x.id === id && has(x, counts)) ?? null;
/** What reaching these counts has just earned. */
export const earned = <T extends { needs?: Needs }>(list: T[], before: Counts, now: Counts) => list.find((x) => !has(x, before) && has(x, now)) ?? null;

/** Diwali as "month-day": the evening of the Kartik new moon. It moves, so the years are listed; in
    Tamil Nadu it's often kept the day before. */
export const DIWALI: Record<number, string> = {
  2026: "11-8", 2027: "10-29", 2028: "10-17", 2029: "11-5", 2030: "10-26", 2031: "11-14", 2032: "11-2", 2033: "10-22", 2034: "11-10", 2035: "10-30",
};

/** The outfit for a special day, or null on any other day. */
export function festive(date: Date): Festive | null {
  const month = date.getMonth() + 1, day = date.getDate();
  if ((month === 12 && day === 31) || (month === 1 && day === 1)) return "party";
  if (month === 1 && day >= 14 && day <= 17) return "garland"; // Pongal's four days
  if (month === 12 && day >= 24 && day <= 26) return "santa";
  const [m, d] = (DIWALI[date.getFullYear()] ?? "0-0").split("-").map(Number);
  return m && month === m && (day === d || day === d - 1) ? "lamp" : null;
}
