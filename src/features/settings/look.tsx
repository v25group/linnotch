// Settings → Look: who lives in the resting notch, how big it is, and the colour of switches, ticks
// and the open tab. The colour is the CSS variable --tint, set on the page itself.
import { useLayoutEffect, useState } from "react";
import { motion } from "motion/react";
import { useTip } from "../../components/tooltip";
import { Fox, KitEyes, type Skin, type useSkin } from "../../island/kit";
import { load, save } from "../../lib/storage";

const TINTS = { green: "#4fd18b", blue: "#5ab8ff", purple: "#b18cff", pink: "#ff7eb0", orange: "#ffa04d", yellow: "#ffd24a" };
type Tint = keyof typeof TINTS;
/** How much bigger or smaller than normal the resting notch is drawn. */
const SIZES = { small: 0.85, normal: 1, large: 1.2 };
type Size = keyof typeof SIZES;

const TINT_KEY = "island.tint";
const SIZE_KEY = "island.notchSize";
const pick = <T extends object>(key: string, from: T, fallback: keyof T) => {
  const saved = load(key);
  return saved && Object.keys(from).includes(saved) ? (saved as keyof T) : fallback;
};

export function useLook() {
  const [tint, setTint] = useState<Tint>(() => pick(TINT_KEY, TINTS, "green"));
  const [size, setSize] = useState<Size>(() => pick(SIZE_KEY, SIZES, "normal"));
  useLayoutEffect(() => document.documentElement.style.setProperty("--tint", TINTS[tint]), [tint]);
  return {
    tint, size, scale: SIZES[size],
    setTint: (t: Tint) => (save(TINT_KEY, t), setTint(t)),
    setSize: (s: Size) => (save(SIZE_KEY, s), setSize(s)),
  };
}
export type Look = ReturnType<typeof useLook>;

const SKINS: { id: Skin; label: string; hint: string }[] = [
  { id: "kit", label: "Kit", hint: "The fox, linnotch's own" },
  { id: "eyes", label: "Eyes", hint: "Just Kit's eyes, following your mouse" },
];
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

/** One of a few choices, filling its share of the row. */
function Choice({ label, hint, on, onClick }: { label: string; hint?: string; on: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick} aria-pressed={on} {...useTip(hint ?? "")}
      className={`h-7 rounded-full px-3.5 text-[12px] font-medium transition-colors ${on ? "bg-white text-black" : "bg-white/8 text-white/70 hover:bg-white/14 hover:text-white"}`}>
      {label}
    </button>
  );
}

function Swatch({ tint, on, onClick }: { tint: Tint; on: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick} aria-label={cap(tint)} aria-pressed={on} {...useTip(cap(tint))} className="grid size-7 place-items-center rounded-full">
      <span className="size-5 rounded-full transition-shadow" style={{ background: TINTS[tint], boxShadow: on ? "0 0 0 2.5px #121212, 0 0 0 4.5px #fff" : undefined }} />
    </button>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={label} className="flex h-11 items-center gap-1.5 rounded-2xl bg-white/5 pr-2 pl-3.5">
      <div className="min-w-0 flex-1 text-[12.5px] font-medium">{label}</div>
      {children}
    </div>
  );
}

export function LookPane({ look, skin }: { look: Look; skin: ReturnType<typeof useSkin> }) {
  return (
    <div className="flex flex-col gap-2.5">
      {/* The resting notch as it will look; the real one is open while you're here. */}
      <div className="flex h-24 justify-center overflow-hidden rounded-2xl bg-linear-to-b from-[#5d86ad] to-[#33506d]" aria-hidden>
        <motion.div className="grid w-22 place-items-center rounded-b-[14px] bg-black" style={{ height: 34, transformOrigin: "50% 0" }}
          initial={false} animate={{ scale: look.scale }} transition={{ type: "spring", stiffness: 380, damping: 26 }}>
          {skin.skin === "eyes" ? <KitEyes mood="idle" /> : <Fox mood="idle" />}
        </motion.div>
      </div>
      <Row label="Who lives in it">
        {SKINS.map((s) => <Choice key={s.id} label={s.label} hint={s.hint} on={skin.skin === s.id} onClick={() => skin.choose(s.id)} />)}
      </Row>
      <Row label="Size of the notch">
        {(Object.keys(SIZES) as Size[]).map((s) => <Choice key={s} label={cap(s)} on={look.size === s} onClick={() => look.setSize(s)} />)}
      </Row>
      <Row label="Colour">
        {(Object.keys(TINTS) as Tint[]).map((t) => <Swatch key={t} tint={t} on={look.tint === t} onClick={() => look.setTint(t)} />)}
      </Row>
    </div>
  );
}
