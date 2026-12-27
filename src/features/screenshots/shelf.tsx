// Screenshots (src-tauri/src/screenshots.rs): new ones pop up in the notch, and the tab shows the
// recent ones big, to drag into any app, copy, take the text out of, edit (edit.tsx) or delete.
import { useEffect, useRef, useState } from "react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { startDrag } from "@crabnebula/tauri-plugin-drag";
import { motion } from "motion/react";
import { Round, Sure } from "../../components/controls";
import { Now } from "../../components/dial";
import { Icon, type IconName } from "../../components/icons";
import { useTip } from "../../components/tooltip";
import { ago, useNow, type Tool } from "../../island/system";
import { Kit } from "../../island/kit";
import { ShotEditor } from "./edit";

export type Shot = { path: string; at: number };

/** True while we're dragging a file out of the island, so our own drop target ignores it. */
export const draggingOut = { current: false };

/** Drags files into another app as copies, with `icon` (a file or a PNG data: URL) under the cursor. */
export function dragOut(paths: string[], icon = paths[0], onError?: () => void) {
  draggingOut.current = true;
  const done = () => (draggingOut.current = false);
  startDrag({ item: paths, icon }, done).catch(() => (done(), onError?.()));
}

/** Starts a drag once the pointer has moved a few px with the button held; a plain click calls onClick. */
export function useDragOrClick(paths: string[], onClick?: () => void, icon?: string | null, onError?: () => void) {
  const start = useRef<{ x: number; y: number } | null>(null);
  return {
    onPointerDown: (e: React.PointerEvent) => (start.current = { x: e.clientX, y: e.clientY }),
    onPointerMove: (e: React.PointerEvent) => {
      if (start.current && Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) > 5) {
        start.current = null;
        if (paths.length) dragOut(paths, icon ?? paths[0], onError);
      }
    },
    onPointerUp: () => {
      if (start.current) onClick?.();
      start.current = null;
    },
    onPointerLeave: () => (start.current = null),
    draggable: false,
  };
}

export function useShelf(onNew: (shot: Shot) => void) {
  const [shots, setShots] = useState<Shot[]>([]);
  const announce = useRef(onNew);
  announce.current = onNew;
  useEffect(() => {
    invoke<Shot[]>("screenshots").then(setShots).catch(() => {});
    const offs = [
      // The whole list whenever the folder changes, also from outside; then the new one, if there is one.
      listen<Shot[]>("screenshots", (e) => setShots(e.payload)),
      listen<Shot>("screenshot", (e) => announce.current(e.payload)),
    ];
    return () => offs.forEach((off) => void off.then((f) => f()));
  }, []);
  return shots;
}

// The file can be re-saved under the same name; the timestamp keeps the preview fresh.
export const shotSrc = (s: Shot) => `${convertFileSrc(s.path)}?t=${s.at}`;

const copyShot = (s: Shot) => invoke("screenshot_copy", { path: s.path });
// The file may be gone by the time it's clicked; there's nothing to open then.
const openShot = (s: Shot) => invoke("screenshot_open", { path: s.path }).catch(() => {});
const revealShot = (s: Shot) => invoke("reveal", { path: s.path }).catch(() => {});

/** Something to do with one screenshot as soon as the tab opens (asked for on its pop-up). */
export type ShotTask = { shot: Shot; mode: "text" | "edit" };

function Pill({ icon, children, onClick, main }: { icon: IconName; children: React.ReactNode; onClick: () => void; main?: boolean }) {
  return (
    <button onClick={onClick} className={`flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-[12px] active:scale-[0.97] ${main ? "bg-white font-semibold text-black hover:brightness-90" : "bg-white/10 font-medium hover:bg-white/18"}`}>
      <Icon name={icon} size={13} />{children}
    </button>
  );
}

function Small({ icon, label, onClick }: { icon: IconName; label: string; onClick: () => void }) {
  return (
    <button onClick={onClick} aria-label={label.split("\n")[0]} {...useTip(label)} className="grid h-6 w-7.5 place-items-center rounded-full bg-white/8 text-white/65 hover:bg-white/14 hover:text-white">
      <Icon name={icon} size={13} />
    </button>
  );
}

function CopyPill({ shot, main }: { shot: Shot; main?: boolean }) {
  const [state, setState] = useState<"Copied" | "Couldn't copy" | null>(null);
  useEffect(() => {
    if (!state) return;
    const id = setTimeout(() => setState(null), 1400);
    return () => clearTimeout(id);
  }, [state]);
  return <Pill main={main} icon={state === "Copied" ? "check" : "copy"} onClick={() => copyShot(shot).then(() => setState("Copied"), () => setState("Couldn't copy"))}>{state ?? "Copy"}</Pill>;
}

/** The text in a screenshot, read by Windows on this PC. It can be corrected before copying. */
function TextView({ shot, onBack }: { shot: Shot; onBack: () => void }) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let live = true;
    invoke<string>("screenshot_text", { path: shot.path }).then((t) => live && setText(t), (e) => live && setError(String(e)));
    return () => void (live = false);
  }, [shot]);
  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), 1400);
    return () => clearTimeout(id);
  }, [copied]);
  return (
    <div className="flex flex-col gap-2.5">
      {text ? (
        <textarea value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} aria-label="Text in the picture"
          className="no-scrollbar h-46 w-full resize-none rounded-2xl bg-white/6 px-3 py-2.5 text-[12.5px] leading-relaxed text-white/90 outline-none select-text focus:bg-white/9" />
      ) : (
        <div className="flex h-46 flex-col items-center justify-center gap-1.5 rounded-2xl bg-white/5 px-6 text-center text-[12.5px] text-white/50">
          {error ?? (text === null ? "Reading the text…" : "No text found in this picture.")}
        </div>
      )}
      <div className="flex items-center gap-1.5">
        <Pill icon="back" onClick={onBack}>Back</Pill>
        <span className="flex-1" />
        {text && <Pill main icon={copied ? "check" : "copy"} onClick={() => invoke("clipboard_write", { text }).then(() => setCopied(true), () => setError("Couldn't copy the text."))}>{copied ? "Copied" : "Copy all"}</Pill>}
      </div>
    </div>
  );
}

function Preview({ shot, now }: { shot: Shot; now: number }) {
  const [size, setSize] = useState("");
  const [gone, setGone] = useState(false);
  const url = shotSrc(shot);
  const drag = useDragOrClick([shot.path], () => openShot(shot));
  if (gone) return <div className="grid h-46 place-items-center rounded-2xl bg-white/5 text-[12.5px] text-white/50">This picture can't be shown.</div>;
  return (
    <div {...drag} role="img" aria-label="Screenshot: drag it into any app, or click to open it" className="group relative h-46 cursor-grab overflow-hidden rounded-2xl bg-white/5 active:cursor-grabbing">
      <img src={url} alt="" className="absolute inset-0 size-full scale-110 object-cover opacity-35 blur-xl" draggable={false} />
      <motion.img key={url} src={url} alt="" className="absolute inset-0 size-full object-contain" draggable={false}
        onLoad={(e) => setSize(`${e.currentTarget.naturalWidth}×${e.currentTarget.naturalHeight}`)} onError={() => setGone(true)}
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.16 }} />
      <span className="absolute bottom-2 left-2 rounded-full bg-black/65 px-2 py-0.5 text-[10.5px] text-white/85 tabular-nums">{ago(shot.at, now)}{size && ` · ${size}`}</span>
      <span className="absolute right-2 bottom-2 rounded-full bg-black/65 px-2 py-0.5 text-[10.5px] text-white/85 opacity-0 transition-opacity group-hover:opacity-100">Drag into any app · click to open</span>
    </div>
  );
}

export function ShelfView({ shots, task, onTaskDone, onEditing, onGrab }: {
  shots: Shot[]; task: ShotTask | null; onTaskDone: () => void;
  /** Keeps the island open while a picture is being edited, wherever the mouse goes. */
  onEditing: (on: boolean) => void;
  onGrab: (tool: Tool) => void;
}) {
  const now = useNow(30_000);
  const row = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState<Shot | null>(null);
  const [mode, setMode] = useState<"view" | "text" | "edit">("view");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!task) return;
    setPicked(task.shot);
    setMode(task.mode);
    onTaskDone();
  }, [task, onTaskDone]);
  useEffect(() => {
    onEditing(mode === "edit");
    return () => onEditing(false);
  }, [mode, onEditing]);
  useEffect(() => {
    if (!error) return;
    const id = setTimeout(() => setError(null), 4000);
    return () => clearTimeout(id);
  }, [error]);
  // The one being worked on stays even if it has left the list.
  const shot = (picked && (shots.find((s) => s.path === picked.path) ?? (mode === "view" ? null : picked))) || shots[0];

  if (mode === "edit" && shot) return (
    <div className="px-1">
      <ShotEditor key={shot.path} shot={shot} onDone={(saved) => (saved && setPicked(saved), setMode("view"))} />
    </div>
  );
  return (
    <div className="flex flex-col gap-2.5 px-1">
      <div className="flex h-6 items-center gap-2">
        <div className="text-[13px] font-semibold">{mode === "text" ? "Text in the picture" : "Screenshots"}</div>
        <div className="flex min-w-0 flex-1 justify-center"><Now /></div>
        {mode === "view" && shot && (
          <div className="flex gap-1">
            <Small icon="scanText" label={"Copy text from the screen\nCtrl+Alt+X"} onClick={() => onGrab("text")} />
            <Small icon="picker" label={"Pick a colour from the screen\nCtrl+Alt+P"} onClick={() => onGrab("colour")} />
            <Small icon="folder" label="Show in folder" onClick={() => revealShot(shot)} />
          </div>
        )}
      </div>
      {!shot ? (
        <div className="flex h-34 flex-col items-center justify-center gap-1 text-center text-[12.5px] text-white/50">
          <Kit mood="idle" size={26} />
          <div>No screenshots yet.</div>
          <div className="text-[11.5px] text-white/35">Press Win+Shift+S or Win+PrtScn and they land here.</div>
          <div className="mt-2 flex gap-1.5">
            <Pill icon="scanText" onClick={() => onGrab("text")}>Copy text from the screen</Pill>
            <Pill icon="picker" onClick={() => onGrab("colour")}>Pick a colour</Pill>
          </div>
        </div>
      ) : mode === "text" ? <TextView key={shot.path} shot={shot} onBack={() => setMode("view")} /> : (
        <>
          <Preview key={shot.path + shot.at} shot={shot} now={now} />
          <div className="flex items-center gap-1.5">
            <CopyPill main shot={shot} />
            <Pill icon="text" onClick={() => setMode("text")}>Get text</Pill>
            <Pill icon="pen" onClick={() => setMode("edit")}>Edit</Pill>
            <span role="status" className="min-w-0 flex-1 truncate text-[11px] text-[#ff8a80]">{error}</span>
            <Round icon="external" label="Open" onClick={() => openShot(shot)} />
            <Sure key={shot.path} label="Move to the Recycle Bin" question="Delete?" onClick={() => {
              const next = shots[shots.findIndex((s) => s.path === shot.path) + 1] ?? null;
              invoke("screenshot_delete", { path: shot.path }).then(() => setPicked(next), (e) => setError(String(e)));
            }} />
          </div>
          {shots.length > 1 && (
            <div ref={row} className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto p-1" onWheel={(e) => row.current && (row.current.scrollLeft += e.deltaY + e.deltaX)}>
              {shots.map((s) => <Thumb key={s.path + s.at} shot={s} on={s.path === shot.path} label={ago(s.at, now)} onPick={() => setPicked(s)} />)}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Thumb({ shot, on, label, onPick }: { shot: Shot; on: boolean; label: string; onPick: () => void }) {
  return (
    <button {...useDragOrClick([shot.path], onPick)} onKeyDown={(e) => e.key === "Enter" && onPick()} aria-label={`Screenshot, ${label}`} aria-pressed={on}
      className={`h-10 w-16 shrink-0 overflow-hidden rounded-[10px] bg-white/5 transition-[opacity,box-shadow] ${on ? "" : "opacity-55 hover:opacity-100"}`}
      style={{ boxShadow: on ? "0 0 0 2px rgb(255 255 255 / 0.85)" : undefined }}>
      <img src={shotSrc(shot)} alt="" loading="lazy" decoding="async" className="size-full object-cover" draggable={false} />
    </button>
  );
}

/** The pop-up for a new screenshot. */
export function ShotFlash({ shot }: { shot: Shot }) {
  return (
    <div className="flex h-16 items-center gap-3 px-3">
      <motion.img src={shotSrc(shot)} alt="" className="h-11 w-18 shrink-0 rounded-lg object-cover" draggable={false}
        initial={{ scale: 1.6, opacity: 0, rotate: -4 }} animate={{ scale: 1, opacity: 1, rotate: 0 }} transition={{ type: "spring", stiffness: 300, damping: 22 }} />
      <div className="min-w-0 flex-1">
        <div className="text-[14px] font-semibold">Screenshot saved</div>
        <div className="truncate text-[12px] text-white/55">Move here to copy, get its text or edit it</div>
      </div>
    </div>
  );
}

/** What that pop-up turns into under the cursor: a big, draggable preview with its actions. */
export function ShotCard({ shot, onTask }: { shot: Shot; onTask: (t: ShotTask) => void }) {
  const now = useNow(30_000);
  return (
    <div className="flex flex-col gap-2.5 p-3.5">
      <Preview shot={shot} now={now} />
      <div className="flex items-center gap-1.5">
        <CopyPill main shot={shot} />
        <Pill icon="text" onClick={() => onTask({ shot, mode: "text" })}>Get text</Pill>
        <Pill icon="pen" onClick={() => onTask({ shot, mode: "edit" })}>Edit</Pill>
        <span className="flex-1" />
        <Round icon="external" label="Open" onClick={() => openShot(shot)} />
        <Round icon="folder" label="Show in folder" onClick={() => revealShot(shot)} />
      </div>
    </div>
  );
}
