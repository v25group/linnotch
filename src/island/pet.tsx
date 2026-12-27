// The page of Kit's own small window (src-tauri/src/pet): Kit out on the screen. Rust moves the window
// and says what Kit does; this draws it. What Kit wears comes from the island's settings, which both
// pages can read.
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { motion, useReducedMotion, type TargetAndTransition } from "motion/react";
import { Body, type Act } from "./body";
import { outfitOf, useCompanion } from "./companion";
import { Confetti } from "./kit";
import { Drift } from "./move";

type Pose = { act: Act; left: boolean; beat: number };
/** How wide the drawing is, in px; brain.rs and body() in mod.rs know Kit at this size. */
const WIDTH = 95;

/** Little jumps and squashes of the whole Kit when it starts something. */
const ENTER: Partial<Record<Act, TargetAndTransition>> = {
  happy: { y: [0, -9, 0, -3, 0], scaleY: 1 },
  cheer: { y: [0, -16, 0, -16, 0, -9, 0], scaleY: 1 },
  land: { y: 0, scaleY: [0.62, 1.08, 1] },
};

export default function Pet() {
  const still = !!useReducedMotion();
  const outfit = outfitOf(useCompanion());
  const [pose, setPose] = useState<Pose | null>(null);
  const [song, setSong] = useState<string | null>(null);
  useEffect(() => {
    const offs = [listen<Pose>("kit", (e) => setPose(e.payload)), listen<string | null>("kit-song", (e) => setSong(e.payload))];
    Promise.all(offs).then(() => invoke<Pose | null>("pet_now")).then((p) => p && setPose((now) => now ?? p), () => {});
    return () => offs.forEach((o) => o.then((off) => off()));
  }, []);
  if (!pose) return null;
  const { act, left, beat } = pose;
  const sitting = act === "sit" || act === "look";
  // Looking and sitting are one act for Kit: no new entrance between them.
  const key = sitting ? "sit" : act === "happy" || act === "cheer" ? `${act}${beat}` : act;
  return (
    <div className="fixed inset-0 cursor-grab active:cursor-grabbing" role="img" aria-label={`Kit the fox, ${act}`}
      onPointerDown={(e) => e.button === 0 && void invoke("pet_press").catch(() => {})}
      onContextMenu={(e) => (e.preventDefault(), void invoke("pet_menu").catch(() => {}))}>
      <div className="absolute -bottom-[3.4px] left-1/2" style={{ marginLeft: -WIDTH / 2, transform: left ? "scaleX(-1)" : undefined }}>
        <motion.div key={key} style={{ originY: 0.95 }} initial={still ? false : { scaleY: 0.92 }} animate={still ? {} : ENTER[act] ?? { scaleY: 1, y: 0 }}
          transition={{ duration: act === "cheer" ? 1.8 : act === "happy" ? 0.6 : act === "land" ? 0.4 : 0.15 }}>
          <Body act={act} outfit={outfit} phones={!!song && act !== "sleep" && act !== "held"} accent={song ?? "#ff6b9a"} width={WIDTH} still={still} />
        </motion.div>
      </div>
      <div className="pointer-events-none absolute bottom-14 left-1/2 h-4 w-18 -translate-x-1/2 text-[13px]" key={`f${key}`}>
        {!still && act === "sleep" && <Drift className="right-2 text-white [text-shadow:0_0_3px_#000]">z</Drift>}
        {act === "happy" && (still ? <span className="absolute right-0 text-[#ff5d95]">♥</span>
          : <><Drift className="right-0 text-[#ff7eb0] [text-shadow:0_0_2px_#7a1240]">♥</Drift><Drift delay={0.35} className="left-0 text-[#ff5d95] [text-shadow:0_0_2px_#7a1240]">♥</Drift></>)}
        {act === "cheer" && !still && <Confetti />}
        {!still && song && sitting && <Drift className="right-0 text-white [text-shadow:0_0_3px_#000]">♪</Drift>}
      </div>
    </div>
  );
}
