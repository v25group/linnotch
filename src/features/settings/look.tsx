// Settings → Look: whether it's a notch or a floating pill, how big it is at rest, and the colour of switches, ticks and the open tab.
// Who lives in it is in kit.tsx. The colour is the CSS variable --tint, set on the page itself.
import { useLayoutEffect, useState } from "react";
import { motion } from "motion/react";
import { useTip } from "../../components/tooltip";
import { DROP_GAP } from "../../island/drop";
import { Kit } from "../../island/kit";
import { PILL_HEIGHT, PILL_KIT } from "../../island/system";
import { load, save } from "../../lib/storage";

const TINTS = { green: "#4fd18b", blue: "#5ab8ff", purple: "#b18cff", pink: "#ff7eb0", orange: "#ffa04d", yellow: "#ffd24a" };
type Tint = keyof typeof TINTS;
/** How much bigger or smaller than normal the resting notch is drawn. */
const SIZES = { small: 0.85, normal: 1, large: 1.2 };
type Size = keyof typeof SIZES;

/** A notch hangs from the screen's top edge; a pill floats just under it, like the pop-ups. */
const SHAPES = { notch: "Notch", pill: "Pill" };
type Shape = keyof typeof SHAPES;

const SHAPE_KEY = "island.shape";
const TINT_KEY = "island.tint";
const SIZE_KEY = "island.notchSize";
const pick = <T extends object>(key: string, from: T, fallback: keyof T) => {
  const saved = load(key);
  return saved && Object.keys(from).includes(saved) ? (saved as keyof T) : fallback;
};

export function useLook() {
  const [tint, setTint] = useState<Tint>(() => pick(TINT_KEY, TINTS, "green"));
  const [size, setSize] = useState<Size>(() => pick(SIZE_KEY, SIZES, "normal"));
  const [shape, setShape] = useState<Shape>(() => pick(SHAPE_KEY, SHAPES, "notch"));
  // For the small pictures of the island in Settings.
  useLayoutEffect(() => void (document.documentElement.dataset.shape = shape), [shape]);
  useLayoutEffect(() => document.documentElement.style.setProperty("--tint", TINTS[tint]), [tint]);
  return {
    tint, size, scale: SIZES[size], shape, pill: shape === "pill",
    setShape: (s: Shape) => (save(SHAPE_KEY, s), setShape(s)),
    setTint: (t: Tint) => (save(TINT_KEY, t), setTint(t)),
    setSize: (s: Size) => (save(SIZE_KEY, s), setSize(s)),
  };
}
export type Look = ReturnType<typeof useLook>;

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

/** One of a few choices, filling its share of the row. */
export function Choice({ label, hint, on, onClick }: { label: string; hint?: string; on: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick} aria-pressed={on} {...useTip(hint ?? "")}
      className={`h-7 rounded-full px-3.5 text-[12px] font-medium transition-colors ${on ? "bg-white text-black" : "bg-white/8 text-white/70 hover:bg-white/14 hover:text-white"}`}>
      {label}
    </button>
  );
}

export function Swatch({ label, color, on, onClick }: { label: string; color: string; on: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick} aria-label={label} aria-pressed={on} {...useTip(label)} className="grid size-7 place-items-center rounded-full">
      <span className="size-5 rounded-full transition-shadow" style={{ background: color, boxShadow: on ? "0 0 0 2.5px #121212, 0 0 0 4.5px #fff" : undefined }} />
    </button>
  );
}

export function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={label} className="flex h-11 items-center gap-1.5 rounded-2xl bg-white/5 pr-2 pl-3.5">
      <div className="min-w-0 flex-1 text-[12.5px] font-medium">{label}</div>
      {children}
    </div>
  );
}

export function LookPane({ look }: { look: Look }) {
  const round = look.pill ? PILL_HEIGHT / 2 : 14;
  return (
    <div className="flex flex-col gap-2.5">
      {/* The resting notch as it will look; the real one is open while you're here. */}
      <div className="flex h-24 justify-center overflow-hidden rounded-2xl bg-linear-to-b from-[#5d86ad] to-[#33506d]" aria-hidden>
        <motion.div className="grid w-22 place-items-center bg-black" style={{ height: look.pill ? PILL_HEIGHT : 34, transformOrigin: "50% 0", borderBottomLeftRadius: round, borderBottomRightRadius: round }}
          initial={false} animate={{ scale: look.scale, y: look.pill ? DROP_GAP : 0, borderTopLeftRadius: look.pill ? round : 0, borderTopRightRadius: look.pill ? round : 0 }} transition={{ type: "spring", stiffness: 380, damping: 26 }}>
          <Kit mood="idle" size={look.pill ? PILL_KIT : undefined} />
        </motion.div>
      </div>
      <Row label="Shape">
        {(Object.keys(SHAPES) as Shape[]).map((s) => <Choice key={s} label={SHAPES[s]} on={look.shape === s} onClick={() => look.setShape(s)} />)}
      </Row>
      <Row label="Size">
        {(Object.keys(SIZES) as Size[]).map((s) => <Choice key={s} label={cap(s)} on={look.size === s} onClick={() => look.setSize(s)} />)}
      </Row>
      <Row label="Colour">
        {(Object.keys(TINTS) as Tint[]).map((t) => <Swatch key={t} label={cap(t)} color={TINTS[t]} on={look.tint === t} onClick={() => look.setTint(t)} />)}
      </Row>
    </div>
  );
}
