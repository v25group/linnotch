// The slider of the Controls tab: for the volume, the brightness, and each app.
import { useEffect, useRef, useState } from "react";
import type { Tone } from "../../components/dial";
import { Icon, type IconName } from "../../components/icons";
import { useTip } from "../../components/tooltip";

export const GREY: Tone = ["#6b6b70", "#b8b8be"];

/** A value being dragged: shown at once, sent one at a time with the latest always last. */
export function useLevel(actual: number, send: (v: number) => Promise<unknown>, onError: (e: string) => void) {
  const [mine, setMine] = useState<number | null>(null);
  const next = useRef<number | null>(null), busy = useRef(false), settle = useRef(0);
  useEffect(() => () => clearTimeout(settle.current), []);
  const pump = async () => {
    if (busy.current) return;
    busy.current = true;
    while (next.current !== null) {
      const v = next.current;
      next.current = null;
      await send(v).catch((e) => onError(String(e)));
    }
    busy.current = false;
    // Windows reports the new value a moment later; until then, what was asked for.
    clearTimeout(settle.current);
    settle.current = window.setTimeout(() => setMine(null), 700);
  };
  const set = (v: number) => {
    clearTimeout(settle.current);
    const value = Math.min(100, Math.max(0, Math.round(v)));
    next.current = value;
    setMine(value);
    void pump();
  };
  return [mine ?? actual, set] as const;
}

/** `wheel` off: in a list that scrolls, the mouse wheel must not change what it passes over. */
export function Slider({ label, icon, value, tone, onChange, button, wheel = true }: {
  label: string; icon: IconName; value: number; tone: Tone; onChange: (v: number) => void; button?: { label: string; onClick: () => void }; wheel?: boolean;
}) {
  const tip = useTip(button?.label);
  return (
    <div className="relative h-8 overflow-hidden rounded-full bg-white/10 has-focus-visible:ring-2 has-focus-visible:ring-white/50" onWheel={(e) => wheel && onChange(value + (e.deltaY < 0 ? 4 : -4))}>
      <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: `calc(2rem + (100% - 2rem) * ${value / 100})`, background: `linear-gradient(to right, ${tone[0]}, color-mix(in srgb, ${tone[1]} 55%, ${tone[0]}))` }} />
      <span className="absolute inset-y-0 right-3 grid place-items-center text-[11.5px] font-semibold tabular-nums" style={{ textShadow: "0 0 4px rgb(0 0 0 / 0.55)" }}>{value}%</span>
      <input type="range" min={0} max={100} value={value} aria-label={label} onChange={(e) => onChange(Number(e.target.value))}
        className="absolute inset-0 size-full cursor-pointer opacity-0" />
      {button ? (
        <button onClick={button.onClick} aria-label={button.label} {...tip} className="absolute inset-y-0 left-0 grid w-8 place-items-center rounded-full text-white hover:bg-black/15"><Icon name={icon} size={15} /></button>
      ) : <span className="pointer-events-none absolute inset-y-0 left-0 grid w-8 place-items-center text-white"><Icon name={icon} size={15} /></span>}
    </div>
  );
}
