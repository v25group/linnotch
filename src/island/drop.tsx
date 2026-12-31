// How pop-ups arrive: the notch slips away, a drop falls from the middle of the screen's top edge, and it
// opens into a black capsule that hangs a small gap under the edge.
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, animate, motion, useMotionValue, usePresence, useReducedMotion, useTransform, type MotionValue } from "motion/react";
import { useMeasured } from "../lib/measure";
import type { Flash } from "./system";

export const DROP_GAP = 8;
export const DROP_RADIUS = 28;
export const DROP_RING = "inset 0 0 0 1px rgb(255 255 255 / 0.09)";
export const SPRING = { type: "spring", stiffness: 380, damping: 32 } as const;

/** How wide a pop-up is; under the cursor some turn into a card with buttons, which needs more. */
export const dropWidth = (f: Flash, card: boolean) =>
  card ? 406 : f.kind === "volume" || f.kind === "brightness" ? 280 : f.kind === "power" || f.kind === "mode" || f.kind === "mic" ? 300 : 350;

export const glow = (color: string) => `radial-gradient(90% 80% at 0% 100%, color-mix(in srgb, ${color} 18%, transparent), transparent 70%)`;

const R = 11; // the falling drop
const START = -R - 3; // where it waits, out of sight above the edge
const LETS_GO = 22; // how far down it's still hanging from the edge

/** The drop with its centre at `y`: first it hangs from the top edge by a neck that gets thinner, then it
    falls with a tail that it catches up with, while the rest of the neck goes back into the edge. */
function dropPath(y: number, to: number) {
  if (y <= START + 0.5) return "";
  const ball = `A${R} ${R} 0 0 1 ${-R} ${y}`;
  if (y < LETS_GO) {
    const s = Math.max(0, (y - START) / (LETS_GO - START));
    const base = 10 + 20 * Math.sin(Math.PI * Math.min(1, s * 0.85)), neck = R * (1 - s);
    const pinch = Math.max(0, y * 0.4), hip = y - R * 0.7;
    return `M${-base} -1 L${base} -1 C${neck} 0 ${neck} ${pinch * 0.4} ${neck} ${pinch} C${neck} ${(pinch + hip) / 2} ${R} ${hip} ${R} ${y} ${ball} C${-R} ${hip} ${-neck} ${(pinch + hip) / 2} ${-neck} ${pinch} C${-neck} ${pinch * 0.4} ${-neck} 0 ${-base} -1 Z`;
  }
  const s = Math.min(1, (y - LETS_GO) / Math.max(1, to - LETS_GO));
  const tip = y - R - (LETS_GO * 0.6 - R) * (1 - s), left = LETS_GO * 0.4 * (1 - s) ** 2, base = 16 * (1 - s);
  return `M0 ${tip} C${1.5 + 3.5 * s} ${tip + 0.5} ${R} ${y - R * 0.55} ${R} ${y} ${ball} C${-R} ${y - R * 0.55} ${-1.5 - 3.5 * s} ${tip + 0.5} 0 ${tip} Z`
    + (left > 0.5 ? ` M${-base} -1 L${base} -1 Q0 0 0 ${left} Q0 0 ${-base} -1 Z` : "");
}

/** Where the pop-ups are. The first one falls from the screen's top edge as a drop and opens where it
    lands; the last one closes into a drop again and goes back up. In between they change places.
    `middle`: how far down in the pop-up the drop lands. `wait`: seconds for the notch to get out of the way.
    `atOnce`: the island is opening in its place, so it just goes. */
export function Drop({ id, middle, wait, quick, atOnce, hidden, onGone, children }: {
  id: string | null; middle: number; wait: number; quick: boolean; atOnce: boolean; hidden: boolean; onGone: () => void; children: React.ReactNode;
}) {
  // A pop-up on its way out no longer gets new props, so it looks here.
  const now = useRef(atOnce);
  now.current = atOnce;
  return (
    <AnimatePresence onExitComplete={onGone}>
      {id && <Falling key="drop" id={id} middle={middle} wait={wait} quick={quick} atOnce={now} hidden={hidden}>{children}</Falling>}
    </AnimatePresence>
  );
}

function Falling({ id, middle, wait, quick, atOnce, hidden, children }: {
  id: string; middle: number; wait: number; quick: boolean; atOnce: React.RefObject<boolean>; hidden: boolean; children: React.ReactNode;
}) {
  const [present, remove] = usePresence();
  const still = useReducedMotion();
  const to = useRef(DROP_GAP + middle).current; // it opens where it first landed
  const y = useMotionValue(START);
  const open = useMotionValue(0);
  const cover = useMotionValue(1);
  const [landed, setLanded] = useState(false);
  useEffect(() => {
    let live = true;
    const runs: { stop: () => void }[] = [];
    const run = (v: MotionValue<number>, target: number, how: object) => {
      const a = animate(v, target, still ? { duration: 0 } : how);
      runs.push(a);
      return a;
    };
    const speed = quick ? 0.65 : 1;
    (async () => {
      if (present) {
        if (open.get() < 0.05) {
          // Slowly while it's hanging, then faster and faster.
          await run(y, to, { delay: wait, duration: 0.5 * speed, ease: [0.4, 0.12, 0.78, 0.5] });
          if (!live) return;
        }
        run(cover, 0, { delay: 0.1 * speed, duration: 0.2 });
        await run(open, 1, { type: "spring", stiffness: 230 / speed, damping: 23 / speed ** 0.5, restDelta: 0.002 });
        if (live) setLanded(true);
      } else if (atOnce.current) {
        y.set(START);
        setLanded(false);
        await run(open, 0, { duration: 0.14 });
        if (live) remove();
      } else {
        setLanded(false);
        run(cover, 1, { duration: 0.14 });
        await run(open, 0, { duration: 0.26, ease: [0.5, 0, 0.75, 0.4] });
        if (!live) return;
        await run(y, START, { duration: 0.26, ease: [0.3, 0.4, 0.5, 1] });
        if (live) remove();
      }
    })();
    return () => {
      live = false;
      runs.forEach((r) => r.stop());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [present]);

  // Both are read every time: a value that's skipped once isn't followed any more.
  const path = useTransform(() => {
    const at = y.get();
    return open.get() > 0.03 ? "" : dropPath(at, to);
  });
  // The pop-up is there from the start but only shows through a hole the size of the drop, which grows:
  // first to its height, then to its width. Once open there's no hole, so a dragged card can go anywhere.
  const hole = useTransform(() => {
    const p = open.get(), high = 1 - Math.min(1, p * 1.7), wide = 1 - Math.min(1, p);
    const top = (middle - R) * high, side = `calc((50% - ${R}px) * ${wide})`;
    return `inset(${top}px ${side} calc((100% - ${middle + R}px) * ${high}) ${side} round ${R + (DROP_RADIUS - R) * (1 - high)}px)`;
  });
  const seen = useTransform(() => (open.get() > 0.03 ? 1 : 0));
  return (
    <motion.div className="absolute inset-x-0 top-0 flex justify-center text-white" initial={false} animate={{ opacity: hidden ? 0 : 1 }} transition={{ duration: 0.12 }}>
      <svg className="pointer-events-none absolute top-0 left-1/2 overflow-visible" width={1} height={1} aria-hidden>
        <motion.path d={path} fill="#000" />
      </svg>
      <motion.div className="relative" style={{ marginTop: DROP_GAP, opacity: seen, clipPath: landed ? "none" : hole }}>
        <AnimatePresence initial={false} mode="popLayout">
          <motion.div key={id} initial={{ opacity: 0, scale: 0.94 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.94, transition: { duration: 0.12 } }}
            transition={{ duration: 0.2 }}>
            {children}
          </motion.div>
        </AnimatePresence>
        {!landed && <motion.div className="pointer-events-none absolute inset-0 z-50 bg-black" style={{ opacity: cover }} />}
      </motion.div>
    </motion.div>
  );
}

/** One pop-up that isn't a notification: a capsule as high as what's in it. */
export function DropPill({ width, color, content, onClick, onSize, children }: {
  width: number; color: string; content: string; onClick?: () => void; onSize: (width: number, height: number) => void; children: React.ReactNode;
}) {
  const [ref, height] = useMeasured();
  useEffect(() => {
    if (height) onSize(width, height);
  }, [width, height, onSize]);
  return (
    <motion.div className={`relative overflow-hidden bg-black ${onClick ? "cursor-pointer" : ""}`} onClick={onClick}
      style={{ borderRadius: DROP_RADIUS, boxShadow: DROP_RING }} initial={false} animate={{ width, height: height || 56 }} transition={SPRING}>
      <div className="pointer-events-none absolute inset-0" style={{ background: glow(color) }} />
      <AnimatePresence initial={false}>
        <motion.div key={content} ref={ref} className="absolute top-0 left-1/2 -translate-x-1/2" style={{ width }}
          initial={{ opacity: 0, filter: "blur(6px)" }} animate={{ opacity: 1, filter: "blur(0px)", transition: { delay: 0.06, duration: 0.22 } }}
          exit={{ opacity: 0, filter: "blur(6px)", transition: { duration: 0.12 } }}>
          {children}
        </motion.div>
      </AnimatePresence>
    </motion.div>
  );
}
