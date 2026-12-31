// The tabs as dots along the side of the open island (Settings → Tabs), instead of the bar under it. The
// open tab is a pill. Around the mouse the dots make room, and the nearest one becomes its icon with its
// name beside it. A click anywhere on the rail takes the nearest tab; the mouse wheel goes through them.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, animate, motion, useMotionValue, useReducedMotion, useTransform, type MotionValue } from "motion/react";
import { Icon, type IconName } from "../components/icons";
import { useDwell } from "../lib/dwell";
import { SPRING } from "./drop";
import { RAIL_WIDTH, grown, nearest, railLength, restAt, spotOf, uncovered } from "./railmath";

export type RailItem<T extends string> = { id: T; icon: IconName; label: string; badge: number; busy: boolean };
type Values = { active: MotionValue<number>; focus: MotionValue<number>; hot: MotionValue<number> };

const FOLLOW = { type: "spring", stiffness: 520, damping: 34, mass: 0.7 } as const; // how the icon goes from dot to dot
const HEAD = { type: "spring", stiffness: 620, damping: 38 } as const; // the pill's end that goes first
const TAIL = { type: "spring", stiffness: 260, damping: 28 } as const; // and the one that catches up
const PILL = 8; // half its height
export const POINT_MS = 170;

const read = (v: Values) => ({ active: v.active.get(), focus: v.focus.get(), hot: Math.max(0, v.hot.get()) });

/** `height` is the panel's; `over`: the mouse is on the island. `onHold` says how high the panel has to
    stay while the mouse is on the rail, so that it doesn't move away when a tab is shorter. */
export function Rail<T extends string>({ items, tab, side, point, height, over, hidden, onChange, onHold }: {
  items: RailItem<T>[]; tab: T; side: "left" | "right"; point: boolean; height: number; over: boolean; hidden: boolean;
  onChange: (id: T) => void; onHold: (height: number) => void;
}) {
  const n = items.length;
  const length = railLength(n);
  const at = items.findIndex((t) => t.id === tab); // -1: a tab that isn't on the rail is open
  const still = useReducedMotion();
  const box = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const dwell = useDwell(POINT_MS);

  const active = useMotionValue(Math.max(at, 0));
  const focus = useMotionValue(restAt(Math.max(at, 0)));
  const hot = useMotionValue(0);
  const values: Values = { active, focus, hot };
  const head = useMotionValue(Math.max(at, 0));
  const tail = useMotionValue(Math.max(at, 0));
  const go = useCallback((v: MotionValue<number>, to: number, how: object) => (still ? v.jump(to) : void animate(v, to, how)), [still]);

  // The pill stretches to the new tab and pulls itself together there.
  useEffect(() => {
    if (at < 0) return;
    go(active, at, TAIL);
    go(head, at, HEAD);
    go(tail, at, TAIL);
  }, [at, active, head, tail, go]);

  // The rail sits in the middle of the panel, but stays where it is while the mouse is on it.
  const middle = Math.max(0, (height - length) / 2);
  const [top, setTop] = useState(middle);
  const on = picked !== null;
  useLayoutEffect(() => {
    if (!on) setTop(middle);
  }, [on, middle]);
  useEffect(() => onHold(on ? top + length : 0), [on, top, length, onHold]);
  useEffect(() => () => onHold(0), [onHold]);

  const pick = (i: number) => {
    if (i === picked) return;
    // Coming onto the rail, the icon grows right there instead of travelling from the last place.
    if (picked === null && hot.get() < 0.2) focus.jump(restAt(i));
    else go(focus, restAt(i), FOLLOW);
    if (picked === null) go(hot, 1, { type: "spring", stiffness: 420, damping: 26 });
    setPicked(i);
    if (point && items[i].id !== tab) dwell.start(() => onChange(items[i].id));
    else dwell.cancel();
  };
  const leave = () => {
    dwell.cancel();
    if (picked === null) return;
    setPicked(null);
    go(hot, 0, { type: "spring", stiffness: 300, damping: 30 });
  };
  // Off the island its window gets no mouse events, so leaving the rail that way isn't seen here.
  useEffect(() => {
    if (!over) leave();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [over]);
  const open = (i: number) => {
    dwell.cancel();
    onChange(items[i].id);
    if (!still) animate(hot, [0.72, 1], { type: "spring", stiffness: 600, damping: 18 });
  };
  const nearestTo = (e: React.MouseEvent) => nearest(e.clientY - box.current!.getBoundingClientRect().top, n);

  const wheel = useRef(0);
  const onWheel = (e: React.WheelEvent) => {
    if (Math.abs(e.deltaY) < 8 || Date.now() - wheel.current < 110) return;
    wheel.current = Date.now();
    const to = Math.max(0, Math.min(n - 1, at + Math.sign(e.deltaY)));
    if (to === at) return;
    dwell.cancel();
    onChange(items[to].id);
    // The icon goes along with the tab, away from the mouse, until that moves again.
    if (picked !== null) (setPicked(to), go(focus, restAt(to), FOLLOW));
  };

  const pillTop = useTransform(() => {
    const v = read(values), a = head.get(), b = tail.get();
    return spotOf(Math.min(a, b), v) - PILL;
  });
  const pillHeight = useTransform(() => {
    const v = read(values), a = head.get(), b = tail.get();
    return spotOf(Math.max(a, b), v) - spotOf(Math.min(a, b), v) + 2 * PILL;
  });
  // Under the mouse the pill makes way for the open tab's icon. With the mouse on the next dot it stays whole.
  const pillShown = useTransform(() => {
    const v = read(values), a = head.get();
    return 1 - Math.max(0, Math.min(1, (grown(a, v) - 0.2) / 0.4));
  });
  const labelTop = useTransform(() => focus.get() - 13);
  const labelShown = useTransform(() => Math.max(0, Math.min(1, hot.get() * 1.6 - 0.6)));
  const labelMove = useTransform(() => (1 - Math.max(0, Math.min(1, hot.get()))) * (side === "right" ? 8 : -8));
  const now = picked === null ? null : items[Math.min(picked, n - 1)];
  // Keeps its words while it fades out.
  const last = useRef(now);
  if (now) last.current = now;
  const label = last.current;

  return (
    <motion.div ref={box} role="tablist" aria-label="Tabs" aria-orientation="vertical" className="absolute z-20 cursor-pointer"
      style={{ [side]: 2, width: RAIL_WIDTH, height: length }}
      initial={{ opacity: 0, x: side === "right" ? 10 : -10, top: middle }} animate={{ opacity: hidden ? 0 : 1, x: 0, top }}
      exit={{ opacity: 0, transition: { duration: 0.12 } }} transition={{ ...SPRING, opacity: { duration: 0.2 } }}
      onPointerMove={(e) => pick(nearestTo(e))} onPointerLeave={leave} onWheel={onWheel}
      // The keyboard's click comes from the button itself.
      onClick={(e) => e.detail > 0 && open(nearestTo(e))}>
      {items.map((t, i) => (
        <Dot key={t.id} item={t} i={i} on={i === at} values={values} pill={at < 0 ? null : { head, tail }} onFocus={() => pick(i)} onBlur={leave} onClick={() => open(i)} />
      ))}
      {/* Over the dots it passes. */}
      {at >= 0 && (
        <motion.span className="pointer-events-none absolute left-1/2 -ml-[3px] w-1.5 rounded-full bg-(--tint)" style={{ top: pillTop, height: pillHeight, opacity: pillShown }} aria-hidden />
      )}
      {label && (
        <motion.div className={`pointer-events-none absolute flex h-6.5 items-center overflow-hidden rounded-full bg-[#1c1c1e] text-[12px] font-medium whitespace-nowrap text-white/90 ${side === "right" ? "right-full mr-0.5" : "left-full ml-0.5"}`}
          style={{ top: labelTop, x: labelMove, opacity: labelShown, boxShadow: "inset 0 0 0 1px rgb(255 255 255 / 0.1), 0 6px 18px rgb(0 0 0 / 0.45)" }} aria-hidden>
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span key={label.id} className="flex items-center gap-1.5 px-2.5" initial={{ opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -5 }} transition={{ duration: 0.13 }}>
              {label.label}
              {label.badge > 0 && <span className="grid h-4 min-w-4 place-items-center rounded-full bg-[#ff453a] px-1 text-[10px] font-bold text-white tabular-nums">{label.badge > 99 ? "99+" : label.badge}</span>}
            </motion.span>
          </AnimatePresence>
        </motion.div>
      )}
    </motion.div>
  );
}

function Dot({ item, i, on, values, pill, onFocus, onBlur, onClick }: {
  item: RailItem<string>; i: number; on: boolean; values: Values; pill: { head: MotionValue<number>; tail: MotionValue<number> } | null; onFocus: () => void; onBlur: () => void; onClick: () => void;
}) {
  const top = useTransform(() => spotOf(i, read(values)) - 13);
  const big = useTransform(() => grown(i, read(values)));
  const dotScale = useTransform(() => 1 + big.get() * 1.6);
  // Lit up a little when the mouse is on the rail. Under the pill there's no dot, or its edges would stick out.
  const dotShown = useTransform(() => {
    const { hot } = read(values), clear = pill ? uncovered(i, pill.head.get(), pill.tail.get()) : 1;
    return clear * Math.max(0, 1 - big.get() * 1.8) * (item.badge || item.busy ? 1 : 0.32 + 0.23 * hot);
  });
  const iconScale = useTransform(() => 0.35 + 0.65 * big.get());
  const iconShown = useTransform(() => Math.max(0, Math.min(1, (big.get() - 0.3) / 0.5)));
  const color = item.badge ? "#ff453a" : item.busy ? "#ffb340" : "#fff";
  return (
    <motion.button role="tab" aria-selected={on} aria-label={item.badge ? `${item.label}, ${item.badge} new` : item.label}
      className="pointer-events-none absolute left-1/2 -ml-[13px] grid size-6.5 place-items-center rounded-full outline-none"
      style={{ top }} onClick={onClick} onFocus={(e) => e.currentTarget.matches(":focus-visible") && onFocus()} onBlur={onBlur}>
      <motion.span className="absolute size-1.5 rounded-full" style={{ scale: dotScale, opacity: dotShown, background: color }} />
      <motion.span className={`relative grid ${on ? "text-(--tint)" : ""}`} style={{ scale: iconScale, opacity: iconShown, color: on ? undefined : item.busy ? "#ffb340" : "#fff" }}>
        <Icon name={item.icon} size={18} />
      </motion.span>
    </motion.button>
  );
}
