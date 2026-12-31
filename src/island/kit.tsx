// Kit, the fox who lives in the resting notch (a baby fox is a "kit"). Drawn like the linnotch logo:
// a flat head looking over its island, paws on the edge, and a tail behind it. Kit's mood says what's
// going on instead of text, and when nothing is, Kit keeps busy with little things (looking around,
// walking along the island, a yawn...). A click makes Kit hop, stroking brings hearts, and Kit
// celebrates what you finish and wears what you choose (companion.ts, outfit.ts).
import { createContext, useContext, useEffect, useId, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { listen } from "@tauri-apps/api/event";
import { load, save } from "../lib/storage";
import { companion, GLOWS, isOut, outfitOf, todayOf, useCheering, useCompanion, type Glow } from "./companion";
import { Drift, Move, useFollow, useMove, type Moving } from "./move";
import type { EyeStyle, Festive, Outfit } from "./outfit";

export type Mood = "idle" | "music" | "focus" | "sleep" | "worried" | "happy";
type Activity = "rest" | "look" | "wander" | "wag" | "yawn" | "hop" | "tilt";

/** The gaps in the logo show what's behind it: the black notch. */
const GAP = "#000";
const X = 16.3; // the middle of Kit's head
const ACTIVITIES: Activity[] = ["look", "wander", "wag", "yawn", "hop", "tilt"];
/** How long each activity plays, in seconds. */
const LENGTH: Record<Activity, number> = { rest: 0, look: 2.4, wander: 3.2, wag: 1.8, yawn: 1.6, hop: 1.1, tilt: 2 };

/** Blinks every few seconds, at slightly random times so it doesn't feel mechanical. */
export function useBlink(on: boolean) {
  const [closed, setClosed] = useState(false);
  useEffect(() => {
    if (!on) return;
    let timer: number;
    const next = () => {
      timer = window.setTimeout(() => {
        setClosed(true);
        timer = window.setTimeout(() => (setClosed(false), next()), 140);
      }, 2600 + Math.random() * 3200);
    };
    next();
    return () => clearTimeout(timer);
  }, [on]);
  return closed;
}

/** While idle: every 4-8 s a random activity (never the same twice in a row), then back to rest. */
function useActivity(on: boolean): [Activity, number] {
  const [state, setState] = useState<[Activity, number]>(["rest", 0]);
  useEffect(() => {
    if (!on) return void setState(["rest", 0]);
    let timer: number;
    let last: Activity = "rest";
    const next = () => {
      timer = window.setTimeout(() => {
        const pick = ACTIVITIES.filter((a) => a !== last)[Math.floor(Math.random() * (ACTIVITIES.length - 1))];
        last = pick;
        setState(([, n]) => [pick, n + 1]);
        timer = window.setTimeout(() => (setState(([, n]) => ["rest", n]), next()), LENGTH[pick] * 1000);
      }, 4000 + Math.random() * 4000);
    };
    next();
    return () => clearTimeout(timer);
  }, [on]);
  return state;
}

const line = { stroke: GAP, strokeWidth: 1.7, strokeLinecap: "round" as const, fill: "none" };
/** The same line for both eyes, mirrored. */
const both = (d: string, width = 1.7) => (
  <>
    <path d={d} {...line} strokeWidth={width} />
    <path d={d} {...line} strokeWidth={width} transform={`translate(${X * 2} 0) scale(-1 1)`} />
  </>
);

const once = { rest: Infinity };
const LOOK: Moving = { ...once, kind: "x", frames: [0, -1.7, -1.7, 1.7, 1.7, 0], times: [0, 0.15, 0.4, 0.55, 0.85, 1], pace: LENGTH.look };
/** Walking along the island: the head and the paws go together. */
const WALK: Moving = { ...once, kind: "x", frames: [0, -2.4, -2.4, 2.4, 2.4, 0], times: [0, 0.25, 0.4, 0.7, 0.85, 1], pace: LENGTH.wander };

function Eyes({ mood, blink, activity }: { mood: Mood; blink: boolean; activity: Activity }) {
  if (mood === "music" || mood === "happy") return both("M10 12.7 Q12.1 8.9 14.2 12.7"); // the logo's smile: ^ ^
  if (mood === "sleep" || activity === "yawn") return both("M10 11.2 Q12.1 13.8 14.2 11.2"); // closed and relaxed
  if (mood === "focus") return <>{both("M10.4 12.3 H13.9", 2)}{both("M10 9.4 L13.6 10.4", 1.2)}</>; // narrowed, concentrating
  const ry = blink ? 0.4 : mood === "worried" ? 1.7 : 2.2;
  return (
    <>
      {/* Looking around: the eyes glance left, then right. */}
      <Move {...LOOK} origin={[0.5, 0.5]} on={activity === "look"}>
        <ellipse cx={X - 4.1} cy={11.6} rx={1.45} ry={ry} fill={GAP} />
        <ellipse cx={X + 4.1} cy={11.6} rx={1.45} ry={ry} fill={GAP} />
      </Move>
      {mood === "worried" && both("M10 9 L13 7.8", 1.2)}
    </>
  );
}

/** Headphones in the song's colour, over the ears. */
export function Headphones({ color }: { color: string }) {
  return (
    <g>
      <path d="M6 12 C6 1.2 26.6 1.2 26.6 12" fill="none" stroke={GAP} strokeWidth={4.2} />
      <path d="M6 12 C6 1.2 26.6 1.2 26.6 12" fill="none" stroke="#e8e8ed" strokeWidth={1.9} strokeLinecap="round" />
      {[3.4, 24.4].map((x) => <rect key={x} x={x} y={8.6} width={4.8} height={7.8} rx={2.3} fill={color} stroke={GAP} strokeWidth={1} />)}
    </g>
  );
}

/** A heart drifting up beside Kit, for as long as the stroking is felt. What goes on longer is a <Drift>. */
function Floater({ children, delay = 0, className }: { children: string; delay?: number; className: string }) {
  return (
    <motion.span className={`pointer-events-none absolute -top-1.5 text-[9px] font-bold ${className}`} initial={{ opacity: 0 }}
      animate={{ opacity: [0, 1, 0], y: [2, -5, -9], x: [0, 2, 4] }} transition={{ duration: 2.4, delay, repeat: Infinity, ease: "easeOut" }}>
      {children}
    </motion.span>
  );
}

const edge = { stroke: GAP, strokeWidth: 1.3, strokeLinejoin: "round" as const, paintOrder: "stroke" as const };

/** What's worn on the head or the face; it moves with the head. */
export function OnHead({ outfit }: { outfit: Outfit | null }) {
  switch (outfit) {
    case "glasses": return (
      <g fill="rgb(255 255 255 / 0.28)" stroke="#fff" strokeWidth={1.15}>
        <circle cx={X - 4.2} cy={11.6} r={3.3} />
        <circle cx={X + 4.2} cy={11.6} r={3.3} />
        <path d={`M${X - 0.9} 11.2Q${X} 10.5 ${X + 0.9} 11.2`} fill="none" />
      </g>
    );
    case "bow": return (
      <g {...edge} fill="#ff5d95" transform="rotate(18 23 5.4)">
        <path d="M23 5.4L18.6 2.7V8.1ZM23 5.4L27.4 2.7V8.1Z" />
        <circle cx={23} cy={5.4} r={1.5} fill="#ff94b8" />
      </g>
    );
    case "cap": return (
      <g {...edge}>
        <path d="M9.6 7.2C9.6 -1.4 23 -1.4 23 7.2Z" fill="#3b82f6" />
        <path d="M15.6 5.4H25.6Q28.6 5.6 28.8 7.7H15.6Z" fill="#2563eb" />
        <circle cx={X} cy={0.8} r={0.9} fill="#93c5fd" />
      </g>
    );
    case "flower": return (
      <g transform="translate(9.4 5.6)">
        {[0, 72, 144, 216, 288].map((a) => <circle key={a} cx={0} cy={-2.3} r={1.75} fill="#fff" {...edge} transform={`rotate(${a})`} />)}
        {[0, 72, 144, 216, 288].map((a) => <circle key={a} cx={0} cy={-2.3} r={1.75} fill="#fff" transform={`rotate(${a})`} />)}
        <circle r={1.5} fill="#ffc53d" />
      </g>
    );
    case "crown": return (
      <g {...edge}>
        <path d="M10.6 6.8L9.8 -0.8L13.4 2.4L16.3 -2.4L19.2 2.4L22.8 -0.8L22 6.8Z" fill="#ffcc33" />
        <circle cx={X} cy={4.2} r={1.1} fill="#ff4d6d" stroke="none" />
      </g>
    );
    case "santa": return (
      <g {...edge}>
        <path d="M9.6 5.6C11 -1.4 17.4 -4.6 26 -0.4C22.6 -0.2 22.4 2.6 23 5.6Z" fill="#e5383b" />
        <rect x={8.4} y={4.2} width={15.8} height={3.6} rx={1.8} fill="#fff" />
        <circle cx={26.2} cy={0.4} r={1.9} fill="#fff" />
      </g>
    );
    case "party": return (
      <g {...edge}>
        <path d={`M${X} -2.6L21.2 7Q${X} 8.6 11.4 7Z`} fill="#8b5cf6" />
        <path d="M14.5 1L18.6 2.4L19.7 4.6L13.2 3.6Z" fill="#fde047" stroke="none" />
        <circle cx={X} cy={-2.4} r={1.5} fill="#ff7eb0" />
      </g>
    );
    case "garland": return ( // a string of marigolds and jasmine
      <g>
        {Array.from({ length: 8 }, (_, i) => {
          const t = (i / 7) * 2 - 1;
          return <circle key={i} cx={X + t * 9} cy={5 + t * t * 2.4} r={i % 2 ? 1.6 : 1.95} fill={i % 2 ? "#fff" : "#ffc21a"} {...edge} strokeWidth={0.9} />;
        })}
      </g>
    );
    default: return null;
  }
}

/** What's worn round the neck or stands on the island: in front of it, behind the paws. */
export function OnIsland({ outfit, still }: { outfit: Outfit | null; still: boolean }) {
  if (outfit === "scarf") return (
    <g {...edge} fill="#e5383b">
      <path d="M16.6 18.4L15.6 25.4L20 25.8L20.4 18.4Z" />
      <path d="M15.9 23.2L20.1 23.6" stroke="#ffd6d6" strokeWidth={1} />
      <path d="M6.2 15.8Q16.3 19 26.4 15.8L26.6 18.4Q16.3 22 6 18.4Z" />
    </g>
  );
  if (outfit === "lamp") return (
    <g>
      <Move kind="scaleY" origin={[0.5, 1]} on={!still} frames={[1, 1.12, 0.94, 1.06, 1]} pace={1.1}>
        <path d={`M${X} 13.6C18.6 16.4 18.3 19.4 ${X} 19.4C14.3 19.4 14 16.4 ${X} 13.6Z`} fill="#ffd21f" {...edge} strokeWidth={1} />
      </Move>
      <path d={`M11.6 19.2H21Q20.4 24.2 ${X} 24.2Q12.2 24.2 11.6 19.2Z`} fill="#b4451f" {...edge} />
    </g>
  );
  return null;
}

const CONFETTI = ["#ffd21f", "#ff5d95", "#4fd18b", "#5ab8ff", "#b18cff", "#ffa04d"];
/** Two bursts of paper around Kit. */
export function Confetti() {
  return (
    <span className="pointer-events-none absolute top-1/2 left-1/2" aria-hidden>
      {Array.from({ length: 14 }, (_, i) => {
        const angle = (i / 14) * Math.PI * 2, far = 20 + (i % 3) * 7;
        const x = Math.cos(angle) * far * 1.5, y = Math.sin(angle) * far * 0.6;
        return (
          <motion.span key={i} className="absolute h-1 w-0.75 rounded-[1px]" style={{ background: CONFETTI[i % CONFETTI.length] }} initial={{ opacity: 0 }}
            animate={{ x: [0, x, x * 1.1], y: [0, y - 5, y + 9], rotate: [0, 200, 400], opacity: [0, 1, 0] }}
            transition={{ duration: 1.5, delay: (i % 4) * 0.06, repeat: 1, repeatDelay: 0.25, ease: "easeOut" }} />
        );
      })}
    </span>
  );
}

const NOD: Moving = { frames: [-6, 6, -6], pace: 0.9 };
/** How Kit's head moves for a mood or an activity; the island stays where it is. */
const HEAD: Partial<Record<Mood | Activity, Moving>> = {
  music: NOD,
  sleep: { kind: "y", frames: [3, 2.2, 3], pace: 3.2 }, // sunk behind the island, breathing
  happy: { kind: "y", frames: [0, -2, 0, -1, 0], pace: 0.9, rest: 1.2 },
  worried: { ...once, kind: "y", frames: [0, 1.6], pace: 0.3 },
  hop: { ...once, kind: "y", frames: [0, 6, 6, -2, 0], times: [0, 0.3, 0.5, 0.75, 1], pace: LENGTH.hop }, // ducks, then pops up
  tilt: { ...once, frames: [0, 11, 11, 0], times: [0, 0.25, 0.75, 1], pace: LENGTH.tilt },
  yawn: { ...once, kind: "y", frames: [0, -1, -1, 0], pace: LENGTH.yawn },
};

/** The chosen look (Settings → Look), shared from App so every Kit on screen follows it. */
export const SkinContext = createContext<Skin>("kit");
/** How Kit is right now, for the Kit beside the clock: the same as in the resting notch. */
export const MoodContext = createContext<{ mood: Mood; accent?: string }>({ mood: "idle" });

/** Stroking: the cursor going over Kit this far, in px, within a second. */
const STROKE = 45;

/** Kit, drawn in the chosen look: the fox, or just its eyes. Use this everywhere; `Fox` and
    `KitEyes` are for showing one look on purpose. A click or a stroke gets an answer, and Kit
    celebrates when you finish something. */
export function Kit({ mood, size, accent }: { mood: Mood; size?: number; accent?: string }) {
  const eyes = useContext(SkinContext) === "eyes";
  const still = useReducedMotion();
  const kit = useCompanion();
  const outfit = outfitOf(kit);
  const cheering = useCheering();
  const [hopping, hop] = usePulse(900);
  const [petted, pet] = usePulse(1300);
  const [awake, wake] = usePulse(5000); // a click wakes Kit up for a moment
  const stroke = useRef({ at: 0, x: 0, y: 0, way: 0 });
  const onPointerMove = (e: React.PointerEvent) => {
    const s = stroke.current, now = Date.now();
    if (now - s.at > 1000) Object.assign(s, { at: now, way: 0 });
    else s.way += Math.hypot(e.clientX - s.x, e.clientY - s.y);
    Object.assign(s, { x: e.clientX, y: e.clientY });
    if (s.way < STROKE) return;
    Object.assign(s, { at: now, way: 0 });
    pet();
  };
  // Out on the screen: only the island is left here, and clicking it calls Kit back.
  if (!eyes && isOut(kit)) return <EmptyIsland size={size} />;
  const glad = cheering || petted || hopping;
  const shown: Mood = glad ? "happy" : awake && mood === "sleep" ? "idle" : mood;
  return (
    <span className="relative inline-grid shrink-0 cursor-pointer place-items-center" onPointerMove={onPointerMove} onClick={() => (hop(), wake())}>
      <motion.span className="grid" animate={hopping && !still ? { y: [0, -4, 0, -1.5, 0] } : { y: 0 }} transition={{ duration: 0.55 }}>
        {eyes ? <KitEyes mood={shown} size={size} accent={accent} /> : <Fox mood={shown} size={size} accent={accent} outfit={outfit} phones={mood === "music"} />}
      </motion.span>
      {petted && (still ? <span className="pointer-events-none absolute -top-1.5 right-0 text-[9px] text-[#ff7eb0]">♥</span>
        : <><Floater className="right-0 text-[#ff7eb0]">♥</Floater><Floater delay={0.7} className="left-0 text-[#ff5d95]">♥</Floater></>)}
      {cheering && !still && <Confetti />}
    </span>
  );
}

/** The island without Kit, who is out on the screen. */
function EmptyIsland({ size = 25 }: { size?: number }) {
  return (
    <button aria-label="Call Kit back" onClick={() => companion.out({ mode: "home" })} className="grid shrink-0 cursor-pointer place-items-center outline-none" style={{ width: (size * 40) / 28, height: size }}>
      <svg viewBox="0 0 40 28" width={(size * 40) / 28} height={size} aria-hidden><rect x={4} y={13} width={28.6} height={9.4} rx={4.7} fill="#ffc48c" opacity={0.85} /></svg>
    </button>
  );
}

/** Kit coming to celebrate where there's no Kit otherwise. */
export function KitCheers() {
  const out = isOut(useCompanion()), cheering = useCheering();
  return (
    <AnimatePresence>
      {cheering && !out && (
        <motion.span key="kit" className="grid shrink-0" initial={{ opacity: 0, scale: 0.4, y: 8 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.4, y: 8 }}
          transition={{ type: "spring", stiffness: 420, damping: 20 }}>
          <Kit mood="happy" size={22} />
        </motion.span>
      )}
    </AnimatePresence>
  );
}

/** `calm`: no little activities, for rows of Kits. */
export function Fox({ mood, size = 25, accent = "#ff6b9a", outfit = null, phones = mood === "music", calm = false }: {
  mood: Mood; size?: number; accent?: string; outfit?: Outfit | null; phones?: boolean; calm?: boolean;
}) {
  const still = !!useReducedMotion() || calm;
  const id = useId();
  const [activity, nonce] = useActivity(mood === "idle" && !still);
  const blink = useBlink(!calm && (mood === "idle" || mood === "worried"));
  const wagging = activity === "wag" || mood === "happy" || mood === "music";
  const width = (size * 40) / 28;
  const fur = `url(#${id}fur)`, light = `url(#${id}light)`;
  const walk = { ...WALK, origin: [0.5, 0.5] as [number, number], on: activity === "wander" };
  const head = still ? undefined : HEAD[mood === "idle" ? activity : mood];
  const solid = { fill: fur, stroke: fur, strokeWidth: 2, strokeLinejoin: "round" as const };

  return (
    <span className="relative inline-grid shrink-0 place-items-center" style={{ width, height: size }} role="img" aria-label={`Kit the fox, ${mood === "idle" ? activity : mood}`}>
      <svg key={mood === "idle" ? nonce : mood} viewBox="0 0 40 28" width={width} height={size} style={{ overflow: "visible" }}>
        <defs>
          <linearGradient id={`${id}fur`} gradientUnits="userSpaceOnUse" x1="6" y1="2" x2="28" y2="26">
            <stop offset="0" stopColor="#ff9450" />
            <stop offset="1" stopColor="#e4602a" />
          </linearGradient>
          <linearGradient id={`${id}light`} gradientUnits="userSpaceOnUse" x1="2" y1="17" x2="30" y2="28">
            <stop offset="0" stopColor="#ffd6ab" />
            <stop offset="1" stopColor="#ffb06c" />
          </linearGradient>
        </defs>
        {/* The tail comes up from behind the island, where it also turns, so wagging swings the tip. */}
        <Move origin={[0.05, 0.95]} on={!still && wagging} frames={[0, 11, -5, 11, 0]} pace={mood === "music" ? 0.9 : 0.6}>
          <path d="M25 23C32 23 38 18.5 38.2 11.500C38.3 7.6 36.8 4.4 34.2 2C34 5.6 32.2 8 30.4 10.400C28.2 13.4 26.5 16.5 25 23Z" fill={fur} />
          <path d="M34.2 2C36.8 4.4 38.3 7.6 38.2 11.300C36 9.6 33.3 9.1 31.1 9.500C32.7 7.3 34 5.2 34.2 2Z" fill="#ffe3c7" />
        </Move>
        <Move {...walk}>
          {/* A new one for each activity: the last one may have moved another way. */}
          <Move key={head ? `${mood}${activity}` : "still"} origin={[0.5, 0.9]} on={!!head} {...(head ?? NOD)}>
            <path d="M6.750 22V14.600Q6.9 8.5 8.3 3.400L13.6 7Q16.3 6.4 19 7L24.3 3.400Q25.7 8.5 25.850 14.600V22Z" fill={GAP} stroke={GAP} strokeWidth={4.4} strokeLinejoin="round" />
            {/* Now and then an ear flicks, like a fox listening. */}
            <Move origin={[0.5, 1]} on={!still && mood === "idle"} frames={[0, -12, 0]} pace={0.7} rest={6.3} ahead={3.5}>
              <path d="M8.3 3.400L13.6 7L13 11L7.3 10Z" {...solid} />
            </Move>
            <path d="M24.3 3.400L19 7L19.6 11L25.3 10Z" {...solid} />
            <path d="M6.750 22V14.600Q6.8 11 7.4 8L13.6 7Q16.3 6.4 19 7L25.2 8Q25.8 11 25.850 14.600V22Z" {...solid} />
            <Eyes mood={mood} blink={blink} activity={activity} />
            {activity === "yawn" && (
              <Move {...once} kind="scaleY" origin={[0.5, 0.5]} frames={[0, 1, 1, 0]} pace={LENGTH.yawn}><ellipse cx={X} cy={14.8} rx={1.5} ry={1.7} fill={GAP} /></Move>
            )}
            {/* Headphones take the place of a hat; glasses fit under them. */}
            {(!phones || outfit === "glasses") && <OnHead outfit={outfit} />}
            {phones && <Headphones color={accent} />}
          </Move>
        </Move>
        <rect x={2} y={18.4} width={28.6} height={9.4} rx={4.7} fill={light} stroke={GAP} strokeWidth={2} paintOrder="stroke" />
        <Move {...walk}>
          <OnIsland outfit={outfit} still={still} />
          {[X - 6.8, X + 6.8].map((x) => <rect key={x} x={x - 2.2} y={16.8} width={4.4} height={5.2} rx={2.2} fill={fur} stroke={GAP} strokeWidth={2} paintOrder="stroke" />)}
        </Move>
      </svg>
      {!still && mood === "sleep" && <Drift>z</Drift>}
      {!still && mood === "music" && <><Drift>♪</Drift><Drift delay={1.2}>♫</Drift></>}
    </span>
  );
}


/** How the resting notch draws its character. Kit is linnotch's own; more skins can join later. */
export type Skin = "kit" | "eyes";
const SKIN_KEY = "island.skin";

export function useSkin() {
  const [skin, setSkin] = useState<Skin>(() => (load(SKIN_KEY) === "eyes" ? "eyes" : "kit"));
  const choose = (s: Skin) => (save(SKIN_KEY, s), setSkin(s));
  return { skin, choose };
}

const clamp = (v: number) => Math.max(-1, Math.min(1, v));
const glow = (color: string) => `drop-shadow(0 0 2.5px ${color}) drop-shadow(0 0 7px rgb(120 140 255 / 0.55))`;

/** Flips on for `ms`, restarting the clock if it's flipped again meanwhile. */
function usePulse(ms: number): [boolean, () => void] {
  const [on, setOn] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  return [on, () => {
    setOn(true);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOn(false), ms);
  }];
}

type Shape = "open" | "happy" | "shut" | "narrow" | "dizzy";

/** One open eye in a style, in a box about 14px high. `wide`: the cursor is near. */
function Ball({ style, side, wide }: { style: EyeStyle; side: -1 | 1; wide: boolean }) {
  const t = { type: "spring", stiffness: 320, damping: 22 } as const;
  switch (style) {
    case "cat": // a slit that opens when something comes near
      return (
        <span className="grid h-3.5 w-3 place-items-center bg-(--eye)" style={{ borderRadius: side < 0 ? "75% 45% 75% 45%" : "45% 75% 45% 75%" }}>
          <motion.span className="block h-2.75 rounded-full bg-black" initial={false} animate={{ width: wide ? 6.5 : 2.4 }} transition={t} />
        </span>
      );
    case "robot": // two small screens
      return <span className="block size-3 rounded-[3px]" style={{ background: "repeating-linear-gradient(var(--eye) 0 2px, color-mix(in srgb, var(--eye) 55%, black) 2px 3px)" }} />;
    case "sleepy": // a heavy lid, lifted when something comes near
      return (
        <span className="relative block size-3 overflow-hidden rounded-full bg-(--eye)">
          <motion.span className="absolute inset-x-0 -top-px bg-black" initial={false} animate={{ height: wide ? 2 : 7 }} transition={t} />
        </span>
      );
    case "star":
      return <svg viewBox="0 0 24 24" className="block size-3.75" fill="var(--eye)" stroke="var(--eye)" strokeWidth={2.4} strokeLinejoin="round"><path d="M12 2.6L14.8 8.700L21.4 9.500L16.500 14L17.800 20.600L12 17.300L6.200 20.600L7.500 14L2.600 9.500L9.200 8.700Z" /></svg>;
    case "heart":
      return <svg viewBox="0 0 24 24" className="block size-3.75" fill="var(--eye)"><path d="M12 21.500C5 16.200 1.500 12.700 1.500 8.300C1.500 4.900 4.100 2.500 7.200 2.500C9.200 2.500 11 3.500 12 5.200C13 3.500 14.800 2.500 16.800 2.500C19.900 2.500 22.500 4.900 22.500 8.300C22.500 12.700 19 16.200 12 21.500Z" /></svg>;
    default:
      return <span className="block h-3.5 w-2 rounded-full bg-(--eye)" />;
  }
}

function Eye({ style, shape, side, worried, wink, scale, wide }: { style: EyeStyle; shape: Shape; side: -1 | 1; worried: boolean; wink: boolean; scale: number; wide: boolean }) {
  // Stars and hearts are happy as they are: they only grow.
  const keeps = style === "star" || style === "heart";
  if (shape === "happy" && !keeps) // ^ ^
    return <motion.span className="block h-[7px] w-2.5 rounded-t-full border-x-[2.5px] border-t-[2.5px] border-(--eye)" initial={{ y: 2, opacity: 0 }} animate={{ y: 0, opacity: 1 }} />;
  if (shape === "dizzy") // @ @, spinning
    return <motion.span className="block size-3 rounded-full border-[2.5px] border-(--eye) border-t-transparent"
      animate={{ rotate: side * 360 }} transition={{ repeat: Infinity, duration: 0.6, ease: "linear" }} />;
  const scaleY = shape === "shut" || wink ? 0.14 : shape === "narrow" ? 0.5 : 1;
  const grown = shape === "happy" ? 1.2 : scale;
  return (
    <motion.span className="block" initial={false}
      animate={{ scaleY: scaleY * grown, scaleX: grown, rotate: worried ? side * -16 : 0 }}
      transition={{ duration: scaleY < 1 ? 0.08 : 0.16, scaleX: { type: "spring", stiffness: 380, damping: 18 } }}>
      <Ball style={style} side={side} wide={wide} />
    </motion.span>
  );
}

const eyeColor = (glow: Glow) => ({ "--eye": `color-mix(in srgb, ${GLOWS[glow]} 28%, white)` }) as React.CSSProperties;
const gapOf = (style: EyeStyle) => (style === "round" ? 8 : 6);

/** A pair of eyes that just looks at you, for the picker in Settings. */
export function EyePair({ style, glow: color }: { style: EyeStyle; glow: Glow }) {
  const eye = { style, shape: "open" as const, worried: false, wink: false, scale: 1, wide: false };
  return (
    <span className="flex items-center" style={{ ...eyeColor(color), gap: gapOf(style), filter: glow(GLOWS[color]) }}>
      <Eye side={-1} {...eye} />
      <Eye side={1} {...eye} />
    </span>
  );
}

/** Special days: the same things Kit wears, on or between the eyes. */
function EyesFestive({ outfit }: { outfit: Festive | null }) {
  const still = !!useReducedMotion();
  if (!outfit) return null;
  const style = outfit === "garland" ? { width: 40, left: "50%", top: -7, marginLeft: -16.3 }
    : outfit === "lamp" ? { width: 16, left: "50%", top: 7, marginLeft: -6.5 }
    : { width: 21, left: "50%", top: -1, marginLeft: -16.5, rotate: "-10deg" };
  return (
    <svg viewBox="0 0 40 28" className="pointer-events-none absolute" style={{ ...style, overflow: "visible" }} aria-hidden>
      {outfit === "lamp" ? <OnIsland outfit="lamp" still={still} /> : <OnHead outfit={outfit} />}
    </svg>
  );
}

type Act = "none" | "wink" | "roll" | "glance" | "wide" | "squint";
const ACTS: Act[] = ["wink", "roll", "glance", "wide", "squint"];
const ACT_MS: Record<Act, number> = { none: 0, wink: 320, roll: 1100, glance: 1500, wide: 900, squint: 1200 };

/** Now and then the eyes do something by themselves. */
function useActs(on: boolean) {
  const [act, setAct] = useState<Act>("none");
  useEffect(() => {
    if (!on) return void setAct("none");
    let timer: number;
    let last: Act = "none";
    const next = () => {
      timer = window.setTimeout(() => {
        const rest = ACTS.filter((a) => a !== last);
        last = rest[Math.floor(Math.random() * rest.length)];
        setAct(last);
        timer = window.setTimeout(() => (setAct("none"), next()), ACT_MS[last]);
      }, 5000 + Math.random() * 5000);
    };
    next();
    return () => clearTimeout(timer);
  }, [on]);
  return act;
}

/** The eyes skin: Kit's eyes alone, glowing in the notch. They follow the cursor anywhere on screen,
    blink, squint at a click, wink at a copy, look down while you type, go big when the cursor
    comes near and happy right under it, get dizzy when the mouse is shaken, doze off when you're
    away and hop when you're back. Moods match Kit's: ^ ^ to music, narrowed for a task, asleep
    at night, slanted on low battery. Left alone they wink, roll or glance around. Which eyes and their
    glow are chosen in Settings → Kit. Rust sends "cursor", "click", "typing" and "away". */
export function KitEyes({ mood, size = 22, accent }: { mood: Mood; size?: number; accent?: string }) {
  const still = useReducedMotion();
  const chosen = useCompanion();
  const style = chosen.eyes ?? "round";
  const color = GLOWS[chosen.glow];
  const live = !still && mood !== "sleep";
  const pair = useRef<HTMLSpanElement>(null);
  const follow = useFollow(pair);
  const spot = useRef({ x: 0, y: 0 }); // where the cursor has them look
  const [near, setNear] = useState<"far" | "near" | "under">("far");
  const [typing, setTyping] = useState(false);
  const [away, setAway] = useState(false);
  const [squint, poke] = usePulse(260);
  const [wink, winkNow] = usePulse(380);
  const [dizzy, dizzyNow] = usePulse(1400);
  const [welcome, welcomeNow] = usePulse(1200);
  const blink = useBlink(live && !away);
  const shake = useRef({ last: 0, dir: 0, flips: [] as number[] });
  // The listeners are set up once; they reach the latest pulses through this.
  const react = useRef({ poke, winkNow, dizzyNow, welcomeNow, free: false });

  useEffect(() => {
    if (!live) return;
    const offs = [
      listen<[number, number]>("cursor", ({ payload: [dx, dy] }) => {
        spot.current = { x: clamp(dx / 260) * 3.5, y: clamp(dy / 160) * 2.5 };
        if (react.current.free) follow(spot.current.x, spot.current.y);
        setNear(Math.abs(dx) < 50 && dy < 22 ? "under" : Math.hypot(dx, dy) < 160 ? "near" : "far");
        // A shake: the cursor turning back and forth 4+ times in under 0.7 s.
        const s = shake.current, step = dx - s.last, dir = Math.sign(step);
        s.last = dx;
        if (Math.abs(step) < 25 || dir === s.dir) return;
        s.dir = dir;
        const now = Date.now();
        s.flips = [...s.flips.filter((t) => now - t < 700), now];
        if (s.flips.length >= 4) {
          s.flips = [];
          react.current.dizzyNow();
        }
      }),
      listen("click", () => react.current.poke()),
      listen("clipboard", () => react.current.winkNow()),
      listen<boolean>("typing", (e) => setTyping(e.payload)),
      listen<boolean>("away", (e) => {
        setAway(e.payload);
        if (!e.payload) react.current.welcomeNow();
      }),
    ];
    return () => offs.forEach((p) => p.then((off) => off()));
  }, [live, follow]);

  const asleep = mood === "sleep" || away;
  const act = useActs(live && mood === "idle" && !away && near === "far" && !typing);
  const shape: Shape = asleep || blink ? "shut" : dizzy ? "dizzy"
    : mood === "music" || mood === "happy" || welcome || near === "under" ? "happy"
    : mood === "focus" || typing || squint || act === "squint" ? "narrow" : "open";
  const gaze = typing || mood === "focus" ? { x: 0, y: 2 } : dizzy || asleep ? { x: 0, y: 0 }
    : act === "roll" ? { x: [0, 3.5, 0, -3.5, 0], y: [-2.5, 0, 2.5, 0, -2.5] }
    : act === "glance" ? { x: [0, -3.5, -3.5, 3.5, 3.5, 0], y: 0 } : { x: 0, y: 0 };
  // Busy with something else, they don't follow the cursor.
  const free = live && !typing && mood !== "focus" && !dizzy && !asleep && act !== "roll" && act !== "glance";
  react.current = { poke, winkNow, dizzyNow, welcomeNow, free };
  useEffect(() => {
    const { x, y } = free ? spot.current : { x: 0, y: 0 };
    follow(x, y);
  }, [free, follow]);
  const sway = useRef<HTMLSpanElement>(null);
  useMove(sway, mood === "music" ? NOD : { frames: [0, 0], pace: 1 }, !still && mood === "music");
  const body = still ? {}
    : mood === "happy" || welcome ? { animate: { rotate: 0, y: [0, -3, 0, -1.5, 0] }, transition: { duration: 0.8 } }
    : { animate: { rotate: 0, y: 0 } };
  const wide = near !== "far" || act === "wide" || welcome;
  const eye = { style, shape, wide, worried: mood === "worried", scale: (near === "near" || act === "wide") && shape === "open" ? 1.2 : mood === "worried" ? 0.85 : 1 };

  return (
    // Drawn for the notch (size 22) and scaled for bigger spots like empty pages.
    <span className="relative flex h-5 shrink-0 items-center px-1.5" style={{ zoom: size / 22 }} role="img" aria-label={`Kit's eyes, ${asleep ? "asleep" : mood}`}>
      <motion.span className="flex items-center" {...body}>
      <span ref={sway} className="flex items-center" style={{ ...eyeColor(chosen.glow), filter: glow(mood === "music" && accent ? accent : color) }}>
        <motion.span className="flex items-center" animate={gaze}
          transition={act === "roll" || act === "glance" ? { duration: ACT_MS[act] / 1000, ease: "easeInOut" } : { type: "spring", stiffness: 260, damping: 22 }}>
          <span ref={pair} className="flex items-center" style={{ gap: gapOf(style) }}>
            <Eye side={-1} wink={wink || act === "wink"} {...eye} />
            <Eye side={1} wink={false} {...eye} />
          </span>
        </motion.span>
      </span>
      </motion.span>
      <EyesFestive outfit={todayOf(chosen)} />
      {!still && asleep && <Drift>z</Drift>}
      {!still && mood === "music" && <><Drift>♪</Drift><Drift delay={1.2}>♫</Drift></>}
    </span>
  );
}
