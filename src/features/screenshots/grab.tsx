// The screen tools' own window (src-tauri/src/grab.rs): the screen, frozen, to drag a box over the text to
// copy or to click a colour. Rust takes the picture, reads the text and copies; Escape and the right
// button leave.
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useLook } from "../settings/look";

type Picture = { colour: boolean; width: number; height: number; px: Uint8ClampedArray<ArrayBuffer> };
type Point = { x: number; y: number };

const LOUPE = 15; // pixels across
const ZOOM = 9;
const SMALLEST = 6; // a smaller box is a slip of the hand

const cancel = () => void invoke("grab_cancel").catch(() => {});
const box = (a: Point, b: Point) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });

export default function Grab() {
  useLook(); // the accent colour
  const canvas = useRef<HTMLCanvasElement>(null);
  const [picture, setPicture] = useState<Picture | null>(null);
  const [at, setAt] = useState<Point>({ x: 0, y: 0 });
  const [from, setFrom] = useState<Point | null>(null);
  const [done, setDone] = useState(false);
  useEffect(() => {
    invoke<ArrayBuffer>("grab_shot").then((data) => {
      const [colour, width, height, x, y] = new Int32Array(data, 0, 5);
      const px = new Uint8ClampedArray(data, 20), c = canvas.current!;
      (c.width = width), (c.height = height);
      c.getContext("2d")!.putImageData(new ImageData(px, width, height), 0, 0);
      setAt({ x: (x * innerWidth) / width, y: (y * innerHeight) / height });
      setPicture({ colour: !!colour, width, height, px });
      return invoke("grab_ready");
    }).catch(cancel);
    const key = (e: KeyboardEvent) => e.key === "Escape" && cancel();
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);

  const scale = picture ? picture.width / innerWidth : 1;
  const pixel = (p: Point) => ({ x: Math.max(0, Math.min((picture?.width ?? 1) - 1, Math.floor(p.x * scale))), y: Math.max(0, Math.min((picture?.height ?? 1) - 1, Math.floor(p.y * scale))) });
  const finish = (x: number, y: number, w: number, h: number, rgb = false) => {
    setDone(true);
    invoke("grab_done", { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h), rgb }).catch(cancel);
  };
  const area = from && box(from, at);
  return (
    <div className="fixed inset-0 cursor-crosshair overflow-hidden" onContextMenu={(e) => (e.preventDefault(), cancel())}
      onPointerDown={(e) => {
        if (e.button || !picture || done) return;
        const p = { x: e.clientX, y: e.clientY };
        setAt(p);
        if (picture.colour) return finish(pixel(p).x, pixel(p).y, 1, 1, e.shiftKey);
        e.currentTarget.setPointerCapture(e.pointerId);
        setFrom(p);
      }}
      onPointerMove={(e) => !done && setAt({ x: e.clientX, y: e.clientY })}
      onPointerUp={(e) => {
        if (!from || done) return;
        const b = box(from, { x: e.clientX, y: e.clientY });
        if (b.w < SMALLEST || b.h < SMALLEST) return setFrom(null);
        finish(b.x * scale, b.y * scale, b.w * scale, b.h * scale);
      }}>
      <canvas ref={canvas} className="absolute inset-0 size-full" />
      {picture && !picture.colour && (area
        ? <div className="absolute rounded-[3px] outline-2 outline-(--tint)" style={{ left: area.x, top: area.y, width: area.w, height: area.h, boxShadow: "0 0 0 9999px rgb(0 0 0 / 0.45)" }} />
        : <div className="absolute inset-0 bg-black/30" />)}
      {picture && !from && !done && <Hint keys={picture.colour ? "Click to copy the colour · Shift+click for rgb() · Esc to leave" : "Drag over the text you want to copy · Esc to leave"} low={at.y < 120} />}
      {picture?.colour && <Loupe picture={picture} at={pixel(at)} mouse={at} />}
    </div>
  );
}

/** What to do, at the top; at the bottom while the mouse is up there. */
function Hint({ keys, low }: { keys: string; low: boolean }) {
  return (
    <div className={`pointer-events-none absolute left-1/2 -translate-x-1/2 rounded-full bg-black/85 px-4 py-2 text-[13px] font-medium whitespace-nowrap text-white shadow-lg ring-1 ring-white/15 ${low ? "bottom-16" : "top-6"}`}>
      {keys}
    </div>
  );
}

/** The pixels round the mouse, big, with the one a click would copy in the middle. */
function Loupe({ picture, at, mouse }: { picture: Picture; at: Point; mouse: Point }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const size = LOUPE * ZOOM, half = (LOUPE - 1) / 2;
  const i = (at.y * picture.width + at.x) * 4;
  const [r, g, b] = picture.px.subarray(i, i + 3);
  const hex = `#${[r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
  useEffect(() => {
    const c = canvas.current?.getContext("2d");
    if (!c) return;
    c.fillStyle = "#111";
    c.fillRect(0, 0, size, size);
    for (let y = 0; y < LOUPE; y++) for (let x = 0; x < LOUPE; x++) {
      const px = at.x + x - half, py = at.y + y - half;
      if (px < 0 || py < 0 || px >= picture.width || py >= picture.height) continue;
      const j = (py * picture.width + px) * 4;
      c.fillStyle = `rgb(${picture.px[j]} ${picture.px[j + 1]} ${picture.px[j + 2]})`;
      c.fillRect(x * ZOOM, y * ZOOM, ZOOM, ZOOM);
    }
    c.strokeStyle = "#000";
    c.strokeRect(half * ZOOM - 1.5, half * ZOOM - 1.5, ZOOM + 3, ZOOM + 3);
    c.strokeStyle = "#fff";
    c.strokeRect(half * ZOOM - 0.5, half * ZOOM - 0.5, ZOOM + 1, ZOOM + 1);
  }, [picture, at.x, at.y, size, half]);
  // Beside the mouse, on the side with room.
  const wide = size + 6, high = size + 58;
  const left = mouse.x + 22 + wide > innerWidth ? mouse.x - 22 - wide : mouse.x + 22;
  const top = mouse.y + 22 + high > innerHeight ? mouse.y - 22 - high : mouse.y + 22;
  return (
    <div className="pointer-events-none absolute overflow-hidden rounded-[20px] bg-black p-[3px] text-white shadow-xl ring-1 ring-white/25" style={{ left, top, width: wide }}>
      <canvas ref={canvas} width={size} height={size} className="block rounded-[17px]" />
      <div className="flex h-13 items-center gap-2 px-2">
        <span className="size-7 shrink-0 rounded-full ring-1 ring-white/40" style={{ background: hex }} />
        <div className="min-w-0 leading-tight tabular-nums">
          <div className="text-[13px] font-semibold">{hex}</div>
          <div className="text-[10.5px] text-white/60">{r}, {g}, {b}</div>
        </div>
      </div>
    </div>
  );
}
