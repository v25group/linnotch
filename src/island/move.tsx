// Movement for Kit out on the screen, which is there all day: drawn at 24 frames a second instead of the
// screen's full rate, and only when something has visibly changed. (With motion's endless animations a
// sitting Kit kept half a processor core busy.)
import { useEffect, useRef } from "react";

const FRAME = 1000 / 24;
const ticks = new Set<(now: number) => void>();
let timer = 0;

/** Calls `f` with the seconds since it started, 24 times a second. */
function useTicks(f: (seconds: number) => void, on = true) {
  const latest = useRef(f);
  latest.current = f;
  useEffect(() => {
    if (!on) return;
    const start = performance.now();
    const tick = (now: number) => latest.current((now - start) / 1000);
    ticks.add(tick);
    timer ||= window.setInterval(() => ticks.forEach((t) => t(performance.now())), FRAME);
    return () => {
      ticks.delete(tick);
      if (!ticks.size) timer = (clearInterval(timer), 0);
    };
  }, [on]);
}

/** Where a loop through `frames` is, `t` going from 0 to 1, easing in and out of each. */
export function between(frames: number[], t: number) {
  const at = Math.max(0, Math.min(1, t)) * (frames.length - 1), i = Math.min(Math.floor(at), frames.length - 2);
  return frames[i] + ((frames[i + 1] - frames[i]) * (1 - Math.cos((at - i) * Math.PI))) / 2;
}

const HOW = {
  rotate: { step: 0.5, css: (v: number) => `rotate(${v}deg)` },
  y: { step: 0.15, css: (v: number) => `translateY(${v}px)` },
  scaleY: { step: 0.005, css: (v: number) => `scaleY(${v})` },
};
export type Moving = { kind?: keyof typeof HOW; frames: number[]; pace: number; rest?: number };

/** A part of the drawing that keeps moving round `origin` (0 to 1 in its own box): once through `frames` in
    `pace` seconds, then still for `rest` seconds. */
export function Move({ kind = "rotate", frames, pace, rest = 0, origin, on = true, children }: Moving & { origin: [number, number]; on?: boolean; children: React.ReactNode }) {
  const g = useRef<SVGGElement>(null);
  const shown = useRef("");
  const { step, css } = HOW[kind];
  useTicks((s) => {
    const transform = css(+(Math.round(between(frames, (s % (pace + rest)) / pace) / step) * step).toFixed(3));
    if (g.current && transform !== shown.current) g.current.style.transform = shown.current = transform;
  }, on);
  return <g ref={g} style={{ transformBox: "fill-box", transformOrigin: `${origin[0] * 100}% ${origin[1] * 100}%` }}>{children}</g>;
}

/** Something drifting up beside Kit, again and again: hearts, "z", notes. */
export function Drift({ children, delay = 0, every = 2.4, className }: { children: string; delay?: number; every?: number; className: string }) {
  const span = useRef<HTMLSpanElement>(null);
  useTicks((s) => {
    if (!span.current) return;
    const t = s < delay ? 0 : Math.min(1, ((s - delay) % every) / 2.2);
    const opacity = String(Math.round(between([0, 1, 0], t) * 20) / 20);
    if (opacity === span.current.style.opacity) return;
    span.current.style.opacity = opacity;
    span.current.style.transform = `translate(${4 * t}px, ${2 - 12 * t}px)`;
  });
  return <span ref={span} className={`pointer-events-none absolute -top-1.5 font-bold ${className}`} style={{ opacity: 0 }}>{children}</span>;
}
