// The notifications that are up: a stack of cards, like on a phone. The newest drops on
// top; dragging the front one to either side (or the arrows, or the mouse wheel) shows the next.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, animate, motion, useMotionValue, useMotionValueEvent, useReducedMotion, useTransform, type MotionValue } from "motion/react";
import { DROP_RADIUS, DROP_RING, SPRING, glow } from "../../island/drop";
import { useMeasured } from "../../lib/measure";
import { arrive, place, rotate, type Card } from "./deck";
import { NoteCard, NoteFlash, useNoteColor } from "./notifications";
import { sameChat, type Notes, type StoredNote } from "./store";

const WIDTH = 372;
const OPEN_WIDTH = 406;
const PEEK = 7; // how much of each card behind shows
const AWAY = OPEN_WIDTH + 30; // how far a card travels to be gone
const TURN = { duration: 0.36, ease: [0.22, 1, 0.36, 1] } as const; // no bounce: it would nudge the next card

/** Long enough to read: a longer message stays longer, a one-time code longest. */
const readMs = (n: StoredNote) => (n.code ? 10_000 : Math.min(5000 + Math.max(0, n.body.length - 40) * 40, 9000));
const AFTER_READING = 1500;

/** `cursor` is how far the deck is turned, `target` where it's going: the card there, counted round, is
    the one in front. */
export function useDeck() {
  const [deck, setDeck] = useState<{ cards: Card<StoredNote>[]; drops: boolean; turn: number }>({ cards: [], drops: false, turn: 0 });
  const cursor = useMotionValue(0);
  const latest = useRef(deck.cards);
  const gone = useRef(new Set<string>());
  const reading = useRef(false);
  // A changed list comes with its front card first; NoteStack turns the deck back to 0 for it, when it's
  // on the screen. Until then `cursor` is still about the list before.
  const turn = useRef(0);
  const applied = useRef(0);
  const target = useRef(0);
  const put = useCallback((cards: Card<StoredNote>[], drops: boolean) => {
    latest.current = cards;
    gone.current.clear();
    setDeck({ cards, drops, turn: ++turn.current });
  }, []);
  /** The cards with the one in front first, without the dismissed ones. */
  const inOrder = useCallback(() => rotate(latest.current, applied.current === turn.current ? Math.round(target.current) : 0).filter((c) => !gone.current.has(c.id)), []);
  const push = useCallback((note: StoredNote) => {
    const next = arrive(inOrder(), 0, { id: note.key, note }, sameChat, reading.current);
    put(next.cards, next.drops);
  }, [inOrder, put]);
  const clear = useCallback(() => latest.current.length > 0 && put([], false), [put]);
  /** Dismissed cards leave the list once they're off to the side. */
  const drop = useCallback((id: string) => void gone.current.add(id), []);
  const settle = useCallback(() => {
    if (gone.current.size) put(inOrder(), false);
  }, [inOrder, put]);
  return { ...deck, cursor, push, clear, drop, settle, reading, applied, target, inOrder };
}
export type Deck = ReturnType<typeof useDeck>;

/** Takes the stack away once it has been up long enough. It waits while something else is shown. */
export function useDeckTimer(deck: Deck, paused: boolean) {
  const { cards, turn, clear, inOrder } = deck;
  const read = useRef(false);
  useEffect(() => {
    if (!cards.length) return void (read.current = false);
    if (deck.reading.current) read.current = true;
    if (paused) return;
    const front = inOrder()[0] ?? cards[0];
    const id = setTimeout(clear, read.current ? AFTER_READING : readMs(front.note));
    read.current = false; // a new one after this gets its full time
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cards, turn, paused, clear]);
}

export function NoteStack({ deck, notes, open, onSize, onSwiping }: {
  deck: Deck; notes: Notes; open: boolean; onSize: (width: number, height: number) => void; onSwiping: (on: boolean) => void;
}) {
  const { cards, cursor, turn, drops, clear, drop, settle, applied, target } = deck;
  const n = cards.length;
  const still = useReducedMotion();
  const [front, setFront] = useState(() => Math.round(cursor.get()));
  useMotionValueEvent(cursor, "change", (v) => setFront(Math.round(v)));
  const at = ((front % n) + n) % n;
  // Which way the leaving card goes: to a side, or up, for one that has just dropped.
  const way = useRef<1 | -1 | "top">(1);
  const run = useRef<{ stop: () => void } | null>(null);
  const after = useRef<(() => void) | undefined>(undefined);
  const turnTo = useCallback((to: number, done?: () => void) => {
    run.current?.stop();
    target.current = to;
    after.current = done;
    run.current = animate(cursor, to, { ...TURN, ...(still && { duration: 0 }), onComplete: () => (after.current = undefined, done?.()) });
  }, [cursor, still, target]);

  // The list changed: it comes with the card in front first.
  const here = useRef(false);
  useLayoutEffect(() => {
    const first = !here.current;
    here.current = true;
    if (applied.current === turn || !n) return;
    applied.current = turn;
    run.current?.stop();
    after.current = undefined;
    target.current = 0;
    const from = drops && !first ? 1 : 0;
    cursor.jump(from);
    setFront(from);
    if (from) {
      way.current = "top";
      turnTo(0);
    }
  }, [turn, drops, n, cursor, turnTo, applied, target]);
  useEffect(() => () => run.current?.stop(), []);

  const [heights, setHeights] = useState<Record<string, number>>({});
  const measured = useCallback((id: string, h: number) => setHeights((was) => (was[id] === h ? was : { ...was, [id]: h })), []);
  const width = open ? OPEN_WIDTH : WIDTH;
  const height = heights[cards[at]?.id] ?? 60;
  const behind = Math.min(n - 1, 2);
  useEffect(() => onSize(width, height + behind * PEEK), [width, height, behind, onSize]);

  const go = (step: 1 | -1, side: 1 | -1) => {
    if (n < 2) return;
    way.current = side;
    turnTo(target.current + step, settle);
  };
  /** Off to the side and out of the stack. The notification itself stays in the tab. */
  const away = (side: 1 | -1, id = cards[at].id) => {
    way.current = side;
    drop(id);
    // Not quite 1: with a single card that would be the front again.
    turnTo(n < 2 ? 0.999 : target.current + 1, n < 2 ? clear : settle);
  };

  // Dragging. Done by hand: when the cursor gets off the island its window stops getting the mouse, and
  // the drag has to end then too.
  const drag = useRef<{ x: number; id: number; on: boolean; from: number; dx: number; last: [number, number]; speed: number } | null>(null);
  const [swiping, setSwiping] = useState(false);
  const swallow = useRef(false);
  const end = useCallback(() => {
    const d = drag.current;
    drag.current = null;
    if (!d?.on) return;
    setSwiping(false);
    const far = Math.abs(d.dx) > 80 || (Math.abs(d.speed) > 0.45 && Math.sign(d.speed) === Math.sign(d.dx) && Math.abs(d.dx) > 15);
    if (!far) return turnTo(d.from);
    if (n < 2) return turnTo(0.999, clear);
    turnTo(d.from + 1, settle);
  }, [turnTo, clear, settle, n]);
  useEffect(() => onSwiping(swiping), [swiping, onSwiping]);
  useEffect(() => {
    if (!open) end();
  }, [open, end]);
  // Another list arrived under the finger: the drag was about the old one.
  useEffect(() => {
    drag.current = null;
    setSwiping(false);
  }, [turn]);

  const wheel = useRef(0);

  return (
    <motion.div className="relative" initial={false} animate={{ width, height: height + behind * PEEK }} transition={SPRING}
      style={{ touchAction: "none" }}
      onWheel={(e) => {
        const by = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        if (Math.abs(by) < 8 || Date.now() - wheel.current < 380) return;
        wheel.current = Date.now();
        go(by > 0 ? 1 : -1, -1);
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        run.current?.stop();
        // Caught in the middle of a turn: it finishes first, so the drag starts from a whole card.
        cursor.jump(target.current);
        after.current?.();
        after.current = undefined;
        drag.current = { x: e.clientX, id: e.pointerId, on: false, from: target.current, dx: 0, last: [e.clientX, e.timeStamp], speed: 0 };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        if (!(e.buttons & 1)) return end();
        const dx = e.clientX - d.x;
        if (!d.on) {
          if (Math.abs(dx) < 6) return;
          d.on = true;
          setSwiping(true);
          e.currentTarget.setPointerCapture(d.id);
        }
        const dt = e.timeStamp - d.last[1];
        if (dt > 0) d.speed = (e.clientX - d.last[0]) / dt;
        d.last = [e.clientX, e.timeStamp];
        d.dx = dx;
        way.current = dx < 0 ? -1 : 1;
        cursor.set(d.from + Math.min(Math.abs(dx) / AWAY, 0.98));
      }}
      onPointerUp={() => {
        if (drag.current?.on) (swallow.current = true, setTimeout(() => (swallow.current = false), 0));
        end();
      }}
      onPointerCancel={end}
      // Letting go over a button isn't a click on it.
      onClickCapture={(e) => swallow.current && (e.stopPropagation(), e.preventDefault())}>
      <AnimatePresence initial={false}>
        {[2, 1].filter((d) => d <= behind).map((d) => (
          <motion.div key={d} className="absolute inset-x-0 top-0 bg-[#0b0b0c]" style={{ borderRadius: DROP_RADIUS, boxShadow: DROP_RING, transformOrigin: "50% 100%" }}
            initial={{ y: 0, scale: 1 - d * 0.06, opacity: 0, height }} animate={{ y: d * PEEK, scale: 1 - d * 0.06, opacity: 1, height }}
            exit={{ y: 0, opacity: 0, transition: { duration: 0.15 } }} transition={SPRING} />
        ))}
      </AnimatePresence>
      {cards.map((card, i) => {
        const near = i === at || i === (at + 1) % n || i === (at - 1 + n) % n;
        return near && (
          <CardFrame key={card.id} i={i} n={n} front={i === at} cursor={cursor} way={way} width={width} height={height} note={card.note} onHeight={(h) => measured(card.id, h)}>
            <motion.div key={open ? "card" : "pill"} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2 }}>{open ? (
              <NoteCard note={card.note} notes={notes} front={i === at} onDone={() => away(-1, card.id)}
                pager={n > 1 ? { at: i + 1, of: n, back: () => go(-1, -1), next: () => go(1, -1) } : undefined} />
            ) : <NoteFlash note={card.note} count={n} />}</motion.div>
          </CardFrame>
        );
      })}
    </motion.div>
  );
}

function CardFrame({ i, n, front, cursor, way, width, height, note, onHeight, children }: {
  i: number; n: number; front: boolean; cursor: MotionValue<number>; way: React.RefObject<1 | -1 | "top">; width: number; height: number;
  note: StoredNote; onHeight: (h: number) => void; children: React.ReactNode;
}) {
  const [ref, own] = useMeasured();
  useLayoutEffect(() => {
    if (own) onHeight(own);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [own]);
  const color = useNoteColor(note);
  const x = useTransform(() => {
    const { out } = place(i, cursor.get(), n);
    return way.current === "top" ? 0 : (way.current ?? 1) * out * AWAY;
  });
  const y = useTransform(() => {
    const { depth, out } = place(i, cursor.get(), n);
    return out ? (way.current === "top" ? -out * 70 : 0) : Math.min(depth, 2) * PEEK;
  });
  const scale = useTransform(() => {
    const { depth, out } = place(i, cursor.get(), n);
    return out ? (way.current === "top" ? 1 - out * 0.45 : 1 - out * 0.06) : 1 - Math.min(depth, 2) * 0.06;
  });
  const rotateBy = useTransform(() => (way.current === "top" ? 0 : (way.current ?? 1) * place(i, cursor.get(), n).out * 5));
  const opacity = useTransform(() => {
    const { depth, out } = place(i, cursor.get(), n);
    return out ? Math.min(1, (1 - out) * 1.8) : depth < 1 ? 1 : 0;
  });
  // A card behind shows only its edge; what's on it comes with it to the front.
  const inside = useTransform(() => 1 - Math.min(place(i, cursor.get(), n).depth, 1) ** 2);
  const zIndex = useTransform(() => {
    const { depth, out } = place(i, cursor.get(), n);
    return out ? 30 : 20 - Math.round(depth);
  });
  return (
    <motion.div className="absolute inset-x-0 top-0 overflow-hidden bg-black" aria-hidden={!front} inert={!front}
      style={{ x, y, scale, rotate: rotateBy, opacity, zIndex, borderRadius: DROP_RADIUS, boxShadow: DROP_RING, transformOrigin: "50% 100%" }}
      initial={false} animate={{ height }} transition={SPRING}>
      <motion.div className="absolute inset-0" style={{ opacity: inside }}>
        <div className="pointer-events-none absolute inset-0" style={{ background: glow(color) }} />
        <div ref={ref} className="absolute top-0 left-1/2 -translate-x-1/2" style={{ width }}>{children}</div>
      </motion.div>
    </motion.div>
  );
}
