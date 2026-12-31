// Movement that goes on for as long as something is on screen: Kit in the notch and out on the screen, the
// music bars. Drawn at 24 frames a second (15 in the notch, where it's small) instead of the screen's full rate, and only when something has
// visibly changed. (One endless animation of motion or CSS redraws the window at the screen's full rate, 144
// times a second here, all day.) Anything that repeats at rest belongs here.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

let frame = 1000 / 24;
type Tick = (now: number) => number | void;
/** Each movement and when it wants to be drawn next. */
const ticks = new Map<Tick, number>();
let timer = 0;
let paused = false;

/** Waits for whoever is next. All on the same beat, so that things moving together cost one redraw. */
function schedule() {
  clearTimeout(timer);
  timer = 0;
  if (paused || !ticks.size) return;
  const next = Math.ceil(Math.min(...ticks.values()) / frame) * frame;
  if (next === Infinity) return;
  timer = window.setTimeout(() => {
    const now = performance.now();
    ticks.forEach((at, tick) => at <= now + 1 && ticks.set(tick, now + Math.max(tick(now) ?? 0, 1)));
    schedule();
  }, Math.max(next - performance.now(), 1));
}

/** How many times a second things are drawn on this page. */
export function drawMoving(times: number) {
  frame = 1000 / times;
}

/** Nothing moves while nobody can see it: a fullscreen video or game has the screen. */
export function pauseMoving(on: boolean) {
  paused = on;
  schedule();
}

/** Calls `f` with the seconds since it started, 24 times a second. While nothing will change it can say for
    how many ms it needn't be called. */
function useTicks(f: (seconds: number) => number | void, on = true) {
  const latest = useRef(f);
  latest.current = f;
  useEffect(() => {
    if (!on) return;
    const start = performance.now();
    const tick = (now: number) => latest.current((now - start) / 1000);
    ticks.set(tick, start);
    schedule();
    return () => {
      ticks.delete(tick);
      schedule();
    };
  }, [on]);
}

/** Where a loop through `frames` is, `t` going from 0 to 1, easing in and out of each. `times` says when each
    frame is reached, also from 0 to 1; evenly spread without it. */
export function between(frames: number[], t: number, times = frames.map((_, i) => i / (frames.length - 1))) {
  const now = Math.max(0, Math.min(1, t));
  let i = 0;
  while (i < frames.length - 2 && now >= times[i + 1]) i++;
  const part = (now - times[i]) / (times[i + 1] - times[i]);
  return frames[i] + ((frames[i + 1] - frames[i]) * (1 - Math.cos(part * Math.PI))) / 2;
}

const HOW = {
  rotate: { step: 0.5, css: (v: number) => `rotate(${v}deg)` },
  x: { step: 0.15, css: (v: number) => `translateX(${v}px)` },
  y: { step: 0.15, css: (v: number) => `translateY(${v}px)` },
  scaleY: { step: 0.005, css: (v: number) => `scaleY(${v})` },
  bar: { step: 0.06, css: (v: number) => `scaleY(${v})` },
};
export type Moving = { kind?: keyof typeof HOW; frames: number[]; times?: number[]; pace: number; rest?: number };

/** Moves the element in `el`: once through `frames` in `pace` seconds, then still for `rest` seconds
    (Infinity: only once).
    `ahead` starts it that many seconds in. Turned off, it goes back to the first frame. */
export function useMove(el: React.RefObject<HTMLElement | SVGElement | null>, { kind = "rotate", frames, times, pace, rest = 0 }: Moving, on = true, ahead = 0) {
  const shown = useRef("");
  const { step, css } = HOW[kind];
  const draw = (v: number) => {
    const transform = css(+(Math.round(v / step) * step).toFixed(3));
    if (el.current && transform !== shown.current) el.current.style.transform = shown.current = transform;
  };
  useTicks((s) => {
    const at = (s + ahead) % (pace + rest);
    draw(between(frames, at / pace, times));
    if (at >= pace) return (pace + rest - at) * 1000;
  }, on);
  // Where it starts from is there at once, not a moment later.
  useLayoutEffect(() => {
    if (on) draw(between(frames, (ahead % (pace + rest)) / pace, times));
    else if (shown.current) draw(frames[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on]);
}

/** Lets the element in `el` glide after a place that keeps changing: call what this returns with each new one. */
export function useFollow(el: React.RefObject<HTMLElement | null>) {
  const [at, to] = [useRef({ x: 0, y: 0 }), useRef({ x: 0, y: 0 })];
  const [on, setOn] = useState(false);
  useTicks(() => {
    const p = at.current, q = to.current, near = Math.hypot(q.x - p.x, q.y - p.y) < 0.25;
    at.current = near ? { ...q } : { x: p.x + (q.x - p.x) * 0.45, y: p.y + (q.y - p.y) * 0.45 };
    if (el.current) el.current.style.transform = `translate(${at.current.x.toFixed(2)}px, ${at.current.y.toFixed(2)}px)`;
    if (near) setOn(false);
  }, on);
  return useCallback((x: number, y: number) => {
    to.current = { x, y };
    if (Math.hypot(x - at.current.x, y - at.current.y) >= 0.25) setOn(true);
  }, [at, to]);
}

/** A part of the drawing that keeps moving round `origin` (0 to 1 in its own box). */
export function Move({ origin, on = true, ahead, children, ...moving }: Moving & { origin: [number, number]; on?: boolean; ahead?: number; children: React.ReactNode }) {
  const g = useRef<SVGGElement>(null);
  useMove(g, moving, on, ahead);
  return <g ref={g} style={{ transformBox: "fill-box", transformOrigin: `${origin[0] * 100}% ${origin[1] * 100}%` }}>{children}</g>;
}

/** Something drifting up beside Kit, again and again: hearts, "z", notes. */
export function Drift({ children, delay = 0, every = 2.4, className = "right-0 text-[9px] text-white/65" }: { children: string; delay?: number; every?: number; className?: string }) {
  const span = useRef<HTMLSpanElement>(null);
  useTicks((s) => {
    if (!span.current) return;
    if (s < delay) return (delay - s) * 1000;
    const t = Math.min(1, ((s - delay) % every) / 2.2);
    const opacity = String(Math.round(between([0, 1, 0], t) * 20) / 20);
    if (opacity === span.current.style.opacity) return;
    span.current.style.opacity = opacity;
    span.current.style.transform = `translate(${4 * t}px, ${2 - 12 * t}px)`;
  });
  return <span ref={span} className={`pointer-events-none absolute -top-1.5 font-bold ${className}`} style={{ opacity: 0 }}>{children}</span>;
}
