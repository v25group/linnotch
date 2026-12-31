// The bend: while the notch is out of the way (the mouse is near it, or it's hidden for good), touching
// the middle of the screen's top edge grows a small bend out of it, and clicking that opens the island.
// Also the setting that hides the notch for good, and the right-click menu that has it.
import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { AnimatePresence, motion, useReducedMotion, useSpring, useTransform } from "motion/react";
import { Icon, type IconName } from "../components/icons";
import { load, save } from "../lib/storage";

const KEY = "island.tucked";

export function useTucked() {
  const [tucked, setTucked] = useState(() => load(KEY) === "1");
  const set = (on: boolean) => (save(KEY, on ? "1" : "0"), setTucked(on));
  return { tucked, set };
}
export type Tucked = ReturnType<typeof useTucked>;

// What catches the mouse. Before the bend shows only the very edge does, so the tabs and title bars
// of the windows underneath stay usable.
export const EDGE = { width: 170, height: 2 };
export const BEND = { width: 210, height: 15 };
const DEPTH = 13; // how far the bend reaches down
const LEAN = 34; // how far its lowest point follows the mouse sideways

/** The bend: a curve that leaves the edge flat on both sides, with its lowest point near the mouse. */
export function Bend({ shown, onClick }: { shown: boolean; onClick: () => void }) {
  const still = useReducedMotion();
  const depth = useSpring(0, { stiffness: 210, damping: 21, mass: 0.9 });
  const lean = useSpring(0, { stiffness: 140, damping: 20 });
  const mouse = useRef({ lean: 0, shown });
  mouse.current.shown = shown;
  useEffect(() => {
    if (shown) lean.jump(mouse.current.lean);
    if (still) depth.jump(shown ? DEPTH : 0);
    else depth.set(shown ? DEPTH : 0);
  }, [shown, still, depth, lean]);
  // Only followed while the bend is there: drawing it for every move of the mouse costs something.
  useEffect(() => {
    const off = listen<[number, number]>("cursor", ({ payload: [x] }) => {
      mouse.current.lean = Math.max(-1, Math.min(1, x / (BEND.width / 2))) * LEAN;
      if (mouse.current.shown) lean.set(mouse.current.lean);
    });
    return () => void off.then((f) => f());
  }, [lean]);
  const w = BEND.width;
  const d = useTransform([depth, lean], ([h, x]: number[]) => {
    const y = Math.max(h, 0), mid = w / 2 + x;
    // Starts a pixel above the edge so no light line shows between them.
    return `M0 -1 L0 0 C${mid * 0.5} 0 ${mid * 0.56} ${y} ${mid} ${y} S${w - (w - mid) * 0.5} 0 ${w} 0 L${w} -1 Z`;
  });
  return (
    <button onClick={onClick} aria-label="Open linnotch" tabIndex={shown ? 0 : -1}
      className="absolute top-0 left-1/2 z-10 -translate-x-1/2 cursor-pointer outline-none"
      style={{ width: w, height: BEND.height, pointerEvents: shown ? "auto" : "none" }}>
      <svg width={w} height={BEND.height + 6} className="absolute top-0 left-0 overflow-visible" aria-hidden>
        <motion.path d={d} fill="#000" />
      </svg>
    </button>
  );
}

export type MenuItem = { icon: IconName; label: string; onClick: () => void; checked?: boolean; line?: boolean; danger?: boolean };
export type MenuAt = { x: number; y: number };

const MENU_WIDTH = 204;
const ROW = 32;
const PAD = 5;
const LINE = 9;

/** Where the menu goes: at the mouse, kept inside the window. */
export function menuBox(at: MenuAt, items: MenuItem[]) {
  const height = items.length * ROW + items.filter((i) => i.line).length * LINE + PAD * 2;
  const left = Math.max(8, Math.min(at.x, innerWidth - MENU_WIDTH - 8));
  const top = Math.max(4, Math.min(at.y, innerHeight - height - 8));
  return { left, top, width: MENU_WIDTH, height };
}

/** The right-click menu. It closes on a choice, a click elsewhere, Escape, or the mouse leaving. */
export function IslandMenu({ at, items, onClose }: { at: MenuAt | null; items: MenuItem[]; onClose: () => void }) {
  useEffect(() => {
    if (!at) return;
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [at, onClose]);
  const box = at && menuBox(at, items);
  return (
    <AnimatePresence>
      {box && (
        <motion.div key="menu" className="fixed inset-0 z-40" exit={{ opacity: 0, transition: { duration: 0.1 } }}
          onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
          <motion.div role="menu" className="absolute overflow-hidden rounded-[16px] bg-[#161618] text-white"
            style={{ ...box, padding: PAD, transformOrigin: "20% 0%", boxShadow: "inset 0 0 0 1px rgb(255 255 255 / 0.1), 0 10px 28px rgb(0 0 0 / 0.45)" }}
            initial={{ opacity: 0, scale: 0.92, y: -4 }} animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ type: "spring", stiffness: 520, damping: 34 }}>
            {items.map((item) => (
              <div key={item.label}>
                {item.line && <div className="mx-2 bg-white/10" style={{ height: 1, marginBlock: (LINE - 1) / 2 }} />}
                <button role={item.checked === undefined ? "menuitem" : "menuitemcheckbox"} aria-checked={item.checked}
                  onClick={() => (onClose(), item.onClick())} style={{ height: ROW }}
                  className={`flex w-full items-center gap-2.5 rounded-[11px] px-2.5 text-left text-[12.5px] font-medium transition-colors hover:bg-white/10 ${item.danger ? "text-[#ff8a80]" : "text-white/90"}`}>
                  <span className="opacity-70"><Icon name={item.icon} size={15} /></span>
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  {item.checked && <span className="text-(--tint)"><Icon name="check" size={14} /></span>}
                </button>
              </div>
            ))}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
