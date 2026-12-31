// The look the Timer, System and Music tabs share: a header with section buttons, and a dial of lit
// ticks on the left with controls on its right.
import { useContext, useEffect, useRef } from "react";
import { motion } from "motion/react";
import { useNow } from "../island/system";
import { Icon, type IconName } from "./icons";
import { useTip } from "./tooltip";
import { Kit, MoodContext } from "../island/kit";
import { useCompanion } from "../island/companion";

export const atText = (at: number) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }).toUpperCase();

/** From and to: the dial's lit ticks run from one to the other. */
export type Tone = [string, string];
export const WARM: Tone = ["#ff3b30", "#ffa04d"];
export const GREEN: Tone = ["#1fa971", "#7df0b5"];
export const BLUE: Tone = ["#2f7df6", "#8fd0ff"];
export const PURPLE: Tone = ["#7a5cff", "#cdb4ff"];
export const YELLOW: Tone = ["#e8930c", "#ffd86b"];
const SIZE = 122;
const TICKS = 60;

/** The dial. `turns` is how far round it is: 1 is a full circle, and a stopwatch goes past it.
    `face` is a round picture shown in place of the time and caption, which are still read out. */
export function Dial({ turns, time, caption, tone = WARM, live, role = "timer", face }: {
  turns: number; time: string; caption: string; tone?: Tone; live: boolean; role?: "timer" | "img"; face?: React.ReactNode;
}) {
  const c = SIZE / 2, lit = Math.round((turns % 1 || (turns >= 1 ? 1 : 0)) * TICKS);
  // The hand glides over steps you'd see. A song's steps are smaller than a pixel, and gliding over those
  // kept the whole island being drawn at the screen's full rate.
  const was = useRef(turns);
  const glide = Math.abs(turns - was.current) > 0.002;
  useEffect(() => void (was.current = turns), [turns]);
  return (
    <div className="relative shrink-0" style={{ width: SIZE, height: SIZE }} role={role} aria-label={`${caption} ${time}`}>
      <svg width={SIZE} height={SIZE} className="absolute inset-0 overflow-visible" aria-hidden>
        <defs>
          <radialGradient id="dial-face" cx="50%" cy="30%" r="75%">
            <stop offset="0%" stopColor="#242427" />
            <stop offset="100%" stopColor="#0c0c0e" />
          </radialGradient>
        </defs>
        {Array.from({ length: TICKS }, (_, i) => {
          const on = i < lit;
          return (
            <line key={i} x1={c} y1={4} x2={c} y2={i % 5 ? 8.5 : 10} strokeWidth={1.75} strokeLinecap="round"
              transform={`rotate(${(i * 360) / TICKS} ${c} ${c})`}
              style={{ stroke: on ? `color-mix(in oklab, ${tone[1]} ${(i / TICKS) * 100}%, ${tone[0]})` : `rgb(255 255 255 / ${i % 5 ? 0.13 : 0.24})`, transition: "stroke 0.25s" }} />
          );
        })}
        <circle cx={c} cy={c} r={c - 16.5} fill="url(#dial-face)" stroke="rgb(255 255 255 / 0.07)" />
        <g style={{ transform: `rotate(${turns * 360}deg)`, transformOrigin: `${c}px ${c}px`, transition: glide ? "transform 0.3s linear" : undefined }}>
          <circle cx={c} cy={7} r={5} fill="#fff" stroke={tone[1]} strokeWidth={2} style={{ filter: `drop-shadow(0 0 ${live ? 7 : 3}px ${tone[1]})`, transition: "stroke 0.25s" }} />
        </g>
      </svg>
      {face ? <div className="absolute inset-3.25 grid place-items-center overflow-hidden rounded-full">{face}</div> : <div className="absolute inset-0 flex flex-col items-center justify-center">
        <div className={`leading-none font-semibold tracking-tight tabular-nums ${time.length > 6 ? "text-[18px]" : "text-[25px]"}`}>{time}</div>
        <div className="mt-1 max-w-19 truncate text-[8.5px] font-semibold tracking-[0.14em] uppercase" style={{ color: tone[1] }}>{caption}</div>
      </div>}
    </div>
  );
}

/** The section buttons at the right of the header. `counts` puts a dot on the ones that have something. */
export function Sections<T extends string>({ id, items, value, onPick, counts }: {
  id: string; items: { id: T; label: string; icon: IconName }[]; value: T; onPick: (v: T) => void; counts?: Partial<Record<T, number>>;
}) {
  return (
    <div className="flex gap-0.5 rounded-full bg-white/6 p-0.5">
      {items.map((s) => <Section key={s.id} group={id} label={s.label} icon={s.icon} on={value === s.id} count={counts?.[s.id] ?? 0} onClick={() => onPick(s.id)} />)}
    </div>
  );
}

function Section({ group, label, icon, on, count, onClick }: { group: string; label: string; icon: IconName; on: boolean; count: number; onClick: () => void }) {
  return (
    <button onClick={onClick} aria-label={label} aria-pressed={on} {...useTip(label)}
      className={`relative grid h-5 w-6.5 place-items-center rounded-full transition-colors ${on ? "text-white" : "text-white/45 hover:text-white/85"}`}>
      {on && <motion.span layoutId={group} className="absolute inset-0 rounded-full bg-white/16" transition={{ type: "spring", stiffness: 500, damping: 36 }} />}
      <span className="relative"><Icon name={icon} size={12.5} /></span>
      {count > 0 && <span className="absolute top-0.5 right-1 size-1.5 rounded-full bg-[#ffa04d]" />}
    </button>
  );
}

/** The dial next to its controls. */
export function Panel({ dial, children }: { dial: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-4">
      {dial}
      <div className="flex min-w-0 flex-1 flex-col justify-center gap-2">{children}</div>
    </div>
  );
}

/** Kit, the day and the time, in the middle of the header. */
export function Now() {
  const now = new Date(useNow(1000));
  const { clock } = useCompanion();
  const kit = useContext(MoodContext);
  return (
    <div className="flex min-w-0 items-center gap-2">
      {clock && <Kit {...kit} size={18} />}
      <div className="min-w-0 truncate text-[11.5px] text-white/45 tabular-nums">
        {now.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })}
        <span className="ml-1.5 font-semibold text-white/90">{atText(now.getTime())}</span>
      </div>
    </div>
  );
}
