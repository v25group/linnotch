// Kit's whole body, for when Kit is out on the screen: the head from the notch on a small fluffy body,
// with legs and a tail that move. Drawn facing right with the feet on y = 56; the first drawings are in
// linnotch-logo/drafts/3-body.
import { useId } from "react";
import { motion } from "motion/react";
import { Move, type Moving } from "./move";
import { Headphones, OnHead, OnIsland, useBlink } from "./kit";
import type { Outfit } from "./outfit";

/** What Kit is doing out there; decided in src-tauri/src/pet/brain.rs. */
export type Act = "walk" | "run" | "tail" | "jump" | "fall" | "land" | "sit" | "look" | "paw" | "happy" | "cheer" | "yawn" | "stretch" | "sleep" | "held";

const G = 56; // the ground
const LINE = "#2b1208"; // round every part, so Kit shows on any wallpaper
const FAR = "#c24d1f"; // the legs on the other side
const CREAM = "#ffe3c7";
const HEAD = "M6.75 16.5V14.6Q6.9 8.5 8.3 3.4L13.6 7Q16.3 6.4 19 7L24.3 3.4Q25.7 8.5 25.85 14.6V16.5Q25.85 22 20.3 22H12.3Q6.75 22 6.75 16.5Z";
const TAIL = "M25 23C32 23 38 18.5 38.2 11.5C38.3 7.6 36.8 4.4 34.2 2C34 5.6 32.2 8 30.4 10.4C28.2 13.4 26 16.5 25 23Z";
const TIP = "M34.2 2C36.8 4.4 38.3 7.6 38.2 11.3C36 9.6 33.3 9.1 31.1 9.5C32.7 7.3 34 5.2 34.2 2Z";
const line = { stroke: LINE, strokeWidth: 2.6, strokeLinejoin: "round" as const, paintOrder: "stroke" as const };

const STILL: Moving = { frames: [0, 0], pace: 1 };

type Look = "open" | "ahead" | "up" | "happy" | "shut" | "yawn" | "wide";
type Paint = { fur: string; light: string; still: boolean };

function Face({ look, blink }: { look: Look; blink: boolean }) {
  const arcs = (d: string) => <path d={d} fill="none" stroke={LINE} strokeWidth={1.7} strokeLinecap="round" />;
  if (look === "happy") return arcs("M10 14Q12.1 10.2 14.2 14M18.4 14Q20.5 10.2 22.6 14");
  if (look === "shut" || look === "yawn") return (
    <>
      {arcs("M10 12.6Q12.1 15.2 14.2 12.6M18.4 12.6Q20.5 15.2 22.6 12.6")}
      {look === "yawn" && (
        <motion.g style={{ originX: 0.5, originY: 0.2 }} initial={{ scale: 0 }} animate={{ scale: [0, 1, 1, 0] }} transition={{ duration: 1.7, times: [0, 0.3, 0.75, 1] }}>
          <ellipse cx={16.3} cy={18.3} rx={2} ry={2.4} fill={LINE} /><ellipse cx={16.3} cy={19.3} rx={1.2} ry={1} fill="#ff7e8a" />
        </motion.g>
      )}
    </>
  );
  const x = look === "ahead" ? 1.4 : look === "up" ? 1.2 : 0, y = look === "up" ? 11.6 : 13;
  return (
    <>
      {[12.2, 20.4].map((cx) => look === "wide"
        ? <g key={cx}><circle cx={cx} cy={12.8} r={2.7} fill="#fff" /><circle cx={cx} cy={13} r={1.5} fill={LINE} /></g>
        : <ellipse key={cx} cx={cx + x} cy={y} rx={1.5} ry={blink ? 0.4 : 2.3} fill={LINE} />)}
    </>
  );
}

function Tail({ x, y, turn, wag = 0, pace = 0.8, rest = 0, flip = true, paint }: { x: number; y: number; turn: number; wag?: number; pace?: number; rest?: number; flip?: boolean; paint: Paint }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${turn}) scale(${flip ? -1.6 : 1.6} 1.6) translate(-27 -21)`}>
      <Move origin={[0.15, 0.9]} on={!paint.still && !!wag} frames={[0, wag, 0, -wag / 2, 0]} pace={pace} rest={rest}>
        <path d={TAIL} fill={paint.fur} {...line} strokeWidth={1.65} />
        <path d={TIP} fill={CREAM} />
      </Move>
    </g>
  );
}

/** A leg hanging from (x, y). `step`: how far it swings while walking. */
function Leg({ x, y, long, turn = 0, step = 0, pace = 0.6, far, paint }: { x: number; y: number; long: number; turn?: number; step?: number; pace?: number; far?: boolean; paint: Paint }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${turn})`}>
      <Move origin={[0.5, 3 / (long + 3)]} on={!!step && !paint.still} frames={[step, -step, step]} pace={pace}>
        <rect x={-2.7} y={-3} width={5.4} height={long + 3} rx={2.7} fill={far ? FAR : paint.fur} {...line} />
        <path d={`M-2.7 ${long - 3.6}H2.7V${long - 2.7}A2.7 2.7 0 0 1 -2.7 ${long - 2.7}Z`} fill={CREAM} />
      </Move>
    </g>
  );
}

const Paw = ({ x }: { x: number }) => <rect x={x - 3} y={G - 5} width={6} height={5} rx={2.5} fill={CREAM} {...line} />;

function Trunk({ x, y, w = 27, h = 16, paint }: { x: number; y: number; w?: number; h?: number; paint: Paint }) {
  return (
    <>
      <rect x={x} y={y} width={w} height={h} rx={h / 2} fill={paint.fur} {...line} />
      <path d={`M${x + h * 0.35} ${y + h * 0.86}Q${x + w / 2} ${y + h * 0.62} ${x + w - h * 0.35} ${y + h * 0.86}Q${x + w / 2} ${y + h * 1.08} ${x + h * 0.35} ${y + h * 0.86}Z`} fill={paint.light} />
    </>
  );
}

/** The cream fur on the chest, or the scarf over it. */
function Chest({ x, y, scarf }: { x: number; y: number; scarf: boolean }) {
  return (
    <>
      <path d={`M${x - 7} ${y}H${x + 7}Q${x + 7} ${y + 6} ${x + 3.5} ${y + 8}L${x + 2.2} ${y + 7}L${x} ${y + 10.5}L${x - 2.2} ${y + 7}L${x - 3.5} ${y + 8}Q${x - 7} ${y + 6} ${x - 7} ${y}Z`} fill={CREAM} />
      {scarf && (
        <g fill="#e5383b" {...line} strokeWidth={2}>
          <path d={`M${x + 1} ${y + 2}L${x + 0.5} ${y + 10.5}L${x + 5.5} ${y + 10.5}L${x + 6} ${y + 2}Z`} />
          <path d={`M${x - 9} ${y - 1}Q${x} ${y + 3} ${x + 9} ${y - 1}V${y + 2.5}Q${x} ${y + 7} ${x - 9} ${y + 2.5}Z`} />
        </g>
      )}
    </>
  );
}

export function Body({ act, outfit, phones, accent, width, still }: { act: Act; outfit: Outfit | null; phones: boolean; accent: string; width: number; still: boolean }) {
  const id = useId();
  const paint: Paint = { fur: `url(#${id}fur)`, light: `url(#${id}light)`, still };
  const blink = useBlink(!still);
  const scarf = outfit === "scarf";
  const head = (x: number, y: number, look: Look, turn = 0, nod?: Moving) => (
    <g transform={`translate(${x} ${y}) rotate(${turn}) scale(1.12) translate(-16.3 -23)`}>
      <Move origin={[0.5, 1]} on={!still && !!nod} {...(nod ?? STILL)}>
        <path d={HEAD} fill={LINE} stroke={LINE} strokeWidth={4.4} strokeLinejoin="round" />
        <path d={HEAD} fill={paint.fur} stroke={paint.fur} strokeWidth={2} strokeLinejoin="round" />
        <Face look={look} blink={blink} />
        {(!phones || outfit === "glasses") && <g transform={outfit === "glasses" ? "translate(0 1.4)" : undefined}><OnHead outfit={outfit} /></g>}
        {phones && <Headphones color={accent} />}
      </Move>
    </g>
  );

  /** On four legs. */
  const side = (step: number, pace: number, look: Look, turn = -6) => {
    const p = { long: 9.5, y: 46.5, pace, paint };
    return (
      <Move kind="y" origin={[0.5, 1]} on={!still} frames={[0, -0.9, 0]} pace={pace / 2}>
        <Tail x={24} y={39} turn={turn} wag={7} pace={pace * 2} paint={paint} />
        <Leg {...p} x={30} step={-step} far /><Leg {...p} x={45.5} step={step} far />
        <Trunk x={20} y={32} paint={paint} />
        <Leg {...p} x={25.5} step={step} /><Leg {...p} x={40.5} step={-step} />
        <Chest x={46} y={39} scarf={scarf} />
        {head(48, 41, look)}
      </Move>
    );
  };
  /** Sitting, facing you. */
  const sit = (look: Look, turn = 0, { paw = false, wag = 3, nod }: { paw?: boolean; wag?: number; nod?: Moving } = {}) => (
    <>
      <Tail x={42.5} y={53} turn={6} wag={wag} pace={wag > 5 ? 0.6 : 1.4} rest={wag > 5 ? 0 : 4} flip={false} paint={paint} />
      <path d="M29.3 34.4Q23.1 47 24.1 52Q25.1 56 29.1 56H42.9Q46.9 56 47.9 52Q48.9 47 42.7 34.4Z" fill={paint.fur} {...line} />
      <Paw x={32.3} />{!paw && <Paw x={39.7} />}
      <Chest x={36} y={38.4} scarf={scarf} />
      {head(36, 39.4, look, turn, nod)}
      {paw && (
        <Move origin={[0, 1]} on={!still} frames={[0, -28, 0]} pace={0.42}>
          <Leg x={46} y={48} long={9} turn={-112} paint={paint} />
        </Move>
      )}
      {outfit === "lamp" && <g transform="translate(-4 31.8)"><OnIsland outfit="lamp" still={still} /></g>}
    </>
  );
  const drawing = () => {
    switch (act) {
      case "walk": return side(20, 0.62, "ahead");
      case "run": case "tail": return side(42, 0.3, act === "tail" ? "happy" : "ahead", -24);
      case "jump": case "fall": return (
        <g transform={`translate(0 -4) rotate(${act === "jump" ? -38 : -6} 34 40)`}>
          <Tail x={24} y={39} turn={act === "jump" ? -40 : 6} wag={4} pace={0.4} paint={paint} />
          <Leg x={27} y={45} long={10} turn={48} far paint={paint} /><Leg x={46} y={45} long={10} turn={-52} far paint={paint} />
          <Trunk x={20} y={32} paint={paint} />
          <Leg x={24} y={45} long={10} turn={38} paint={paint} /><Leg x={42} y={45} long={10} turn={-38} paint={paint} />
          <Chest x={46} y={39} scarf={scarf} />
          {head(48, 41, act === "fall" ? "wide" : "ahead", 8)}
        </g>
      );
      case "held": return ( // hanging by the scruff, swinging a little
        <Move origin={[0.4, 0]} on={!still} frames={[-5, 5, -5]} pace={1.1}>
          <Tail x={40.5} y={47} turn={62} wag={9} pace={0.7} flip={false} paint={paint} />
          <Leg x={30} y={49} long={7} turn={12} step={9} pace={0.5} far paint={paint} /><Leg x={42} y={49} long={7} turn={-12} step={-9} pace={0.5} far paint={paint} />
          <rect x={27} y={27} width={18} height={25} rx={8} fill={paint.fur} {...line} />
          <ellipse cx={36} cy={44} rx={4.7} ry={6} fill={paint.light} />
          <Leg x={27.5} y={35} long={6} turn={28} paint={paint} /><Leg x={44.5} y={35} long={6} turn={-28} paint={paint} />
          <Chest x={36} y={31} scarf={scarf} />
          {head(36, 32.5, "wide")}
        </Move>
      );
      case "stretch": return (
        <>
          <Tail x={21} y={37} turn={14} wag={6} pace={1.1} paint={paint} />
          <Leg x={26} y={47} long={9} far paint={paint} />
          <motion.g style={{ originX: 0.2, originY: 0.5 }} initial={{ rotate: 0 }} animate={{ rotate: 17 }} transition={{ duration: 0.35 }}><Trunk x={17} y={31} w={29} h={15} paint={paint} /></motion.g>
          <Leg x={22} y={47} long={9} paint={paint} />
          <motion.g initial={{ x: -9 }} animate={{ x: still ? 0 : [-9, 0, 0, 1.5, 0] }} transition={{ duration: 1.6 }}><Leg x={43} y={53.3} long={21} turn={-90} paint={paint} /></motion.g>
          {scarf && <Chest x={42} y={43} scarf />}
          {head(43, 52, "happy", 6)}
        </>
      );
      case "sleep": return (
        <>
          <Move kind="scaleY" origin={[0.5, 1]} on={!still} frames={[1, 1.05, 1]} pace={3.4}>
            <path d="M14 50Q14 37 32 37Q56 37 57 50Q57 56 50 56H21Q14 56 14 50Z" fill={paint.fur} {...line} />
          </Move>
          {head(24, 55.5, "shut", -3)}
          <path d="M56 43C64 47 63 56 53 56H44C39 56 36 54.5 33 51.5C37 45.3 42 44.8 47 46.3C52 47.3 55 47 56 43Z" fill={paint.fur} {...line} />
          <path d="M33 51.5C36 46.6 39.5 45.5 43 45.6C41.5 51 42 53.5 44 56C39 56 36 54.5 33 51.5Z" fill={CREAM} />
        </>
      );
      case "look": return sit("up", 7);
      case "paw": return sit("ahead", 5, { paw: true });
      case "happy": return sit("happy", 0, { wag: 9, nod: { frames: [-3, 3, -3], pace: 0.7 } });
      case "cheer": return sit("happy", 0, { wag: 11, nod: { frames: [-6, 6, -6], pace: 0.5 } });
      case "yawn": return sit("yawn", -6);
      case "land": return sit("shut");
      default: return sit("open", 0, phones ? { nod: { frames: [-6, 6, -6], pace: 0.9 } } : {});
    }
  };
  return (
    <svg viewBox="0 -4 76 64" width={width} height={(width * 64) / 76} style={{ overflow: "visible", display: "block" }}>
      <defs>
        <linearGradient id={`${id}fur`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#ff9450" /><stop offset="1" stopColor="#e4602a" /></linearGradient>
        <linearGradient id={`${id}light`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#ffd6ab" /><stop offset="1" stopColor="#ffb980" /></linearGradient>
      </defs>
      {drawing()}
    </svg>
  );
}
