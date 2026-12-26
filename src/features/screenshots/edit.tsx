// The screenshot editor: crop, draw, point at things and hide what others shouldn't see. The
// original is never changed: saving makes a new file next to it.
import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Round } from "../../components/controls";
import { Sections } from "../../components/dial";
import { Icon, type IconName } from "../../components/icons";
import { rectOf, render, toPng, viewOf, whole, type Mark, type Point, type Tool } from "./draw";
import { shotSrc, type Shot } from "./shelf";

const TOOLS: { id: Tool; label: string; icon: IconName }[] = [
  { id: "crop", label: "Crop", icon: "crop" },
  { id: "pen", label: "Draw", icon: "pen" },
  { id: "arrow", label: "Arrow", icon: "arrow" },
  { id: "box", label: "Box", icon: "box" },
  { id: "hide", label: "Hide a part", icon: "hide" },
];
const HINT: Record<Tool, string> = {
  crop: "Drag over the part to keep", pen: "Draw on the picture", arrow: "Drag towards what you mean", box: "Drag a box around it", hide: "Drag over what to hide",
};
const COLORS = ["#ff453a", "#ffd60a", "#30d158", "#0a84ff", "#ffffff", "#000000"];
const AREA = { width: 408, height: 216 };
const LINE = 3; // px on screen

/** Marks not saved yet, kept if something else takes over the island for a moment. */
let unsaved: { path: string; marks: Mark[] } | null = null;

const png = (bytes: Uint8Array, command: string, from: string) =>
  invoke<Shot | null>(command, bytes, { headers: { "x-from": btoa(String.fromCharCode(...new TextEncoder().encode(from))) } });

export function ShotEditor({ shot, onDone }: { shot: Shot; onDone: (saved?: Shot) => void }) {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [tool, setTool] = useState<Tool>("arrow");
  const [color, setColor] = useState(COLORS[0]);
  const [marks, setMarks] = useState<Mark[]>(() => (unsaved?.path === shot.path ? unsaved.marks : []));
  const [drag, setDrag] = useState<Point[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const i = new Image();
    i.crossOrigin = "anonymous"; // so the canvas can be read back
    i.onload = () => setImg(i);
    i.onerror = () => setNote("This picture can't be opened.");
    i.src = shotSrc(shot);
    return () => void (i.onload = i.onerror = null);
  }, [shot]);
  useEffect(() => void (unsaved = { path: shot.path, marks }), [shot, marks]);
  const close = (saved?: Shot) => {
    unsaved = null;
    onDone(saved);
  };
  useEffect(() => {
    const undo = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key.toLowerCase() === "z") setMarks((m) => m.slice(0, -1));
    };
    window.addEventListener("keydown", undo);
    return () => window.removeEventListener("keydown", undo);
  }, []);
  useEffect(() => {
    if (!note && !leaving) return;
    const id = setTimeout(() => (setNote(null), setLeaving(false)), 3000);
    return () => clearTimeout(id);
  }, [note, leaving]);

  const view = useMemo(() => viewOf(marks, img?.naturalWidth ?? 1, img?.naturalHeight ?? 1), [marks, img]);
  // As big as fits; small pictures and crops are enlarged, up to 4x.
  const zoom = Math.min(AREA.width / view.w, AREA.height / view.h, 4);
  const size = { width: Math.max(1, view.w * zoom), height: Math.max(1, view.h * zoom) };
  const width = LINE / zoom;

  const draft = useMemo((): Mark | null => {
    if (!drag) return null;
    const from = drag[0], to = drag[drag.length - 1];
    if (tool === "pen") return { tool, points: drag, color, width };
    // A click without a drag draws nothing.
    if (Math.hypot(to.x - from.x, to.y - from.y) * zoom < 5) return null;
    if (tool === "arrow") return { tool, from, to, color, width };
    const rect = rectOf(from, to);
    if (rect.w * zoom < 3 || rect.h * zoom < 3) return null;
    return tool === "box" ? { tool, rect, color, width } : { tool, rect: whole(rect) };
  }, [drag, tool, color, width, zoom]);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !img) return;
    c.width = Math.round(size.width * devicePixelRatio);
    c.height = Math.round(size.height * devicePixelRatio);
    render(c, img, draft && draft.tool !== "crop" ? [...marks, draft] : marks, view);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [img, marks, draft, view]);

  const at = (e: React.PointerEvent): Point => {
    const r = canvas.current!.getBoundingClientRect();
    const part = (v: number) => Math.min(Math.max(v, 0), 1);
    return { x: view.x + part((e.clientX - r.left) / r.width) * view.w, y: view.y + part((e.clientY - r.top) / r.height) * view.h };
  };
  const finish = () => {
    if (draft) setMarks([...marks, draft]);
    setDrag(null);
  };
  const run = async (command: "screenshot_save" | "screenshot_copy_png") => {
    if (!img || busy) return;
    setBusy(true);
    try {
      const saved = await png(await toPng(img, marks), command, shot.path);
      if (saved) return close(saved);
      setNote("Copied");
    } catch (e) {
      setNote(String((e as Error).message ?? e));
    } finally {
      setBusy(false);
    }
  };
  const crop = draft?.tool === "crop" ? draft.rect : null;

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex h-6 items-center gap-2">
        <Round icon="back" label="Back" size={12} className="size-6 bg-white/8 text-white/70 hover:bg-white/14 hover:text-white" onClick={() => (marks.length && !leaving ? setLeaving(true) : close())} />
        {leaving ? (
          <button onClick={() => close()} className="h-6 rounded-full bg-[#ff453a]/20 px-2.5 text-[11px] font-medium text-[#ff8a80] hover:bg-[#ff453a]/30">Discard your changes?</button>
        ) : <div className="text-[13px] font-semibold">Edit</div>}
        <div role="status" className="min-w-0 flex-1 truncate text-center text-[11px] text-white/45">{note ?? (leaving ? "" : HINT[tool])}</div>
        <Sections id="shot-tool" items={TOOLS} value={tool} onPick={setTool} />
      </div>
      <div className="grid place-items-center overflow-hidden rounded-2xl bg-white/5" style={AREA}>
        <div className="relative" style={size}>
          <canvas ref={canvas} aria-label="The picture" className="size-full cursor-crosshair touch-none"
            onPointerDown={(e) => {
              if (e.button !== 0 || !img) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              setDrag([at(e)]);
            }}
            onPointerMove={(e) => {
              if (!drag) return;
              const p = at(e);
              setDrag((d) => d && (tool === "pen" ? [...d, p] : [d[0], p]));
            }}
            onPointerUp={finish} onPointerCancel={() => setDrag(null)} />
          {crop && (
            <span className="pointer-events-none absolute border border-white" style={{
              left: (crop.x - view.x) * zoom, top: (crop.y - view.y) * zoom, width: crop.w * zoom, height: crop.h * zoom, boxShadow: "0 0 0 999px rgb(0 0 0 / 0.55)" }} />
          )}
        </div>
      </div>
      <div className="flex h-8 items-center gap-1.5">
        {COLORS.map((c) => (
          <button key={c} aria-label={`Colour ${c}`} aria-pressed={c === color} onClick={() => setColor(c)} disabled={tool === "crop" || tool === "hide"}
            className="grid size-6 place-items-center rounded-full transition-opacity disabled:opacity-25" style={{ boxShadow: c === color ? "0 0 0 2px rgb(255 255 255 / 0.85)" : undefined }}>
            <span className="size-4.5 rounded-full" style={{ background: c, boxShadow: "inset 0 0 0 1px rgb(255 255 255 / 0.25)" }} />
          </button>
        ))}
        <span className="flex-1" />
        {marks.length > 0 && <Round icon="undo" label="Undo (Ctrl+Z)" onClick={() => setMarks(marks.slice(0, -1))} />}
        <button onClick={() => run("screenshot_copy_png")} disabled={busy || !img} className="flex h-8 items-center gap-1.5 rounded-full bg-white/10 px-3 text-[12px] font-medium hover:bg-white/18 disabled:opacity-40">
          <Icon name="copy" size={13} />Copy
        </button>
        <button onClick={() => run("screenshot_save")} disabled={busy || !marks.length} className="flex h-8 items-center gap-1.5 rounded-full bg-white px-3.5 text-[12px] font-semibold text-black hover:brightness-90 disabled:opacity-40">
          <Icon name="check" size={13} />Save
        </button>
      </div>
    </div>
  );
}
