// The Tray: drop files on the notch, go to where they're needed, and drag them out again. It keeps
// where the files are, not copies: the originals are never moved, and what's dragged out is a copy.
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { motion } from "motion/react";
import { Round, Sure } from "../../components/controls";
import { Now } from "../../components/dial";
import { Icon, type IconName } from "../../components/icons";
import { useTip } from "../../components/tooltip";
import { Kit } from "../../island/kit";
import { load, save } from "../../lib/storage";
import { formatSize } from "../../lib/size";
import { useDragOrClick } from "../screenshots/shelf";

type Kind = "app" | "folder" | "file";
type Info = { path: string; name: string; kind: Kind; icon: string | null; size: number | null };
/** `gone`: moved, deleted, or on a drive that isn't connected now. It stays, as it may come back. */
export type TrayItem = Info & { gone?: boolean };

const KEY = "island.tray";
const MAX = 60;
const FALLBACK: Record<Kind, IconName> = { app: "bolt", folder: "folder", file: "file" };
const nameOf = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function stored(): string[] {
  try {
    const list = JSON.parse(load(KEY) ?? "[]");
    return Array.isArray(list) ? list.filter((p) => typeof p === "string") : [];
  } catch {
    return [];
  }
}

const look = (path: string): Promise<TrayItem> =>
  invoke<Info>("pin_info", { path }).catch(() => ({ path, name: nameOf(path), kind: "file", icon: null, size: null, gone: true }));

export function useTray() {
  const [items, setItems] = useState<TrayItem[]>([]);
  const [full, setFull] = useState(false);
  const paths = useRef(stored());
  const keep = useCallback((next: string[]) => {
    paths.current = next;
    save(KEY, JSON.stringify(next));
    setItems((list) => list.filter((i) => next.includes(i.path)));
  }, []);
  /** Looks at the files again: they can change or go while they're in the tray. */
  const refresh = useCallback(async () => {
    const found = await Promise.all(paths.current.map(look));
    // Some may have been added or taken out meanwhile.
    setItems((list) => paths.current.flatMap((p) => found.find((f) => f.path === p) ?? list.find((i) => i.path === p) ?? []));
  }, []);
  const add = useCallback((dropped: string[]) => {
    const fresh = dropped.filter((p, i) => dropped.findIndex((q) => same(p, q)) === i && !paths.current.some((q) => same(p, q)));
    const room = MAX - paths.current.length;
    setFull(fresh.length > room);
    keep([...fresh.slice(0, room), ...paths.current]);
    return refresh();
  }, [keep, refresh]);
  const remove = useCallback((path: string) => {
    setFull(false);
    keep(paths.current.filter((p) => p !== path));
  }, [keep]);
  const clear = useCallback(() => {
    setFull(false);
    keep([]);
  }, [keep]);
  useEffect(() => void refresh(), [refresh]);
  return { items, full, add, remove, clear, refresh };
}
export type Tray = ReturnType<typeof useTray>;

function Picture({ item }: { item: TrayItem }) {
  if (!item.icon) return <span className="grid size-11 place-items-center text-white/70"><Icon name={FALLBACK[item.kind]} size={26} /></span>;
  return <img src={item.icon} alt="" draggable={false} className={item.kind === "file" ? "size-11 rounded-lg object-contain" : "size-11 p-1"} />;
}

function Tile({ item, onRemove, onError }: { item: TrayItem; onRemove: () => void; onError: (e: string) => void }) {
  const openIt = () => {
    invoke("pin_open", { path: item.path }).catch((e) => onError(`${item.name}: ${e}`));
  };
  const drag = useDragOrClick(item.gone ? [] : [item.path], openIt, item.icon, () => onError(`${item.name} can't be dragged. Was it moved or deleted?`));
  const tip = useTip(item.gone ? `${item.name}\nIt was moved or deleted, or its drive isn't connected` : `${item.name}${item.size === null ? "" : `\n${formatSize(item.size)}`}`);
  return (
    <div className="group relative">
      {/* Both the tooltip and dragging listen to the pointer. */}
      <button {...tip} {...drag} onKeyDown={(e) => e.key === "Enter" && openIt()} aria-label={item.name}
        onPointerDown={(e) => (tip.onPointerDown?.(), drag.onPointerDown(e))} onPointerLeave={() => (tip.onPointerLeave?.(), drag.onPointerLeave())}
        className={`flex w-full flex-col items-center gap-1 rounded-2xl px-1 pt-2 pb-1.5 transition-colors hover:bg-white/8 ${item.gone ? "opacity-40" : "cursor-grab active:cursor-grabbing"}`}>
        <Picture item={item} />
        <span className={`w-full truncate text-center text-[11px] text-white/80 ${item.gone ? "line-through" : ""}`}>{item.name}</span>
      </button>
      <button onClick={onRemove} aria-label={`Take ${item.name} out of the tray`}
        className="absolute top-0.5 right-0.5 grid size-5 place-items-center rounded-full bg-[#3a3a3c] text-white/80 opacity-0 transition-opacity group-hover:opacity-100 hover:text-white focus-visible:opacity-100">
        <Icon name="close" size={10} />
      </button>
    </div>
  );
}

export function TrayView({ tray }: { tray: Tray }) {
  const { items, refresh } = tray;
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => void refresh(), [refresh]);
  useEffect(() => {
    if (!error && !copied) return;
    const id = setTimeout(() => (setError(null), setCopied(false)), copied ? 1400 : 4000);
    return () => clearTimeout(id);
  }, [error, copied]);

  const here = items.filter((i) => !i.gone);
  const paths = here.map((i) => i.path);
  const bytes = here.reduce((sum, i) => sum + (i.size ?? 0), 0);
  const failed = (e: string) => (setError(e), void refresh());
  const all = useDragOrClick(paths, undefined, here[0]?.icon, () => failed("They can't be dragged. Was one of them moved or deleted?"));
  const pick = async () => {
    const picked = await open({ multiple: true, title: "Add files to the tray" }).catch(() => null);
    if (picked?.length) tray.add(Array.isArray(picked) ? picked : [picked]);
  };
  const note = error ?? (tray.full ? `Full: only ${MAX} items fit.` : null);

  return (
    <div className="flex flex-col gap-2.5 px-1">
      <div className="flex h-6 items-center gap-2">
        <div className="text-[13px] font-semibold">Tray</div>
        <div className="flex min-w-0 flex-1 justify-center"><Now /></div>
        <button onClick={pick} className="flex h-6 items-center gap-1.5 rounded-full bg-white/8 px-2.5 text-[11px] font-medium text-white/60 hover:bg-white/14 hover:text-white">
          <Icon name="plus" size={12} />Add
        </button>
      </div>
      {items.length === 0 ? (
        <div className="flex h-28 flex-col items-center justify-center gap-1 rounded-2xl border border-dashed border-white/15 text-center text-[12.5px] text-white/50">
          <Kit mood="idle" size={26} />
          <div>Drop files on the notch to keep them here.</div>
          <div className="text-[11.5px] text-white/35">Then drag them out wherever you need them.</div>
        </div>
      ) : (
        <>
          <div className="no-scrollbar -mx-1 grid max-h-54 grid-cols-5 gap-1 overflow-y-auto">
            {items.map((i) => <Tile key={i.path} item={i} onRemove={() => tray.remove(i.path)} onError={failed} />)}
          </div>
          <div className="flex items-center gap-1.5">
            {here.length > 0 && (
              <>
                <button {...all} aria-label="Drag everything out of here"
                  className="flex h-8 shrink-0 cursor-grab items-center gap-1.5 rounded-full bg-white px-3 text-[12px] font-semibold text-black hover:brightness-90 active:cursor-grabbing">
                  <Icon name="drag" size={13} />{here.length > 1 ? `Drag all ${here.length}` : "Drag it out"}
                </button>
                <button onClick={() => invoke("tray_copy", { paths }).then(() => setCopied(true), () => failed("Couldn't copy the files."))}
                  className="flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-white/10 px-3 text-[12px] font-medium hover:bg-white/18">
                  <Icon name={copied ? "check" : "copy"} size={13} />{copied ? "Copied" : "Copy"}
                </button>
              </>
            )}
            <span role="status" className={`min-w-0 flex-1 truncate px-1 text-[11px] ${note ? "text-[#ff8a80]" : "text-white/40"}`}>
              {note ?? `${items.length} ${items.length === 1 ? "item" : "items"}${bytes ? ` · ${formatSize(bytes)}` : ""}`}
            </span>
            {here.length === 1 && <Round icon="folder" label="Show in folder" onClick={() => invoke("reveal", { path: paths[0] }).catch(() => failed("It was moved or deleted."))} />}
            <Sure label="Empty the tray (your files stay)" question="Empty it?" onClick={tray.clear} />
          </div>
        </>
      )}
    </div>
  );
}

/** Where a file held over the island goes unless it's dropped on an app. */
export function TrayTarget({ count, hot }: { count: number; hot: boolean }) {
  return (
    <motion.div animate={{ scale: hot ? 1.015 : 1 }} transition={{ type: "spring", stiffness: 500, damping: 28 }}
      className={`flex h-15 items-center justify-center gap-3 rounded-2xl border border-dashed transition-colors ${hot ? "border-white/50 bg-white/12" : "border-white/18 bg-white/4"}`}>
      <span className={hot ? "text-white" : "text-white/60"}><Icon name="tray" size={22} /></span>
      <div>
        <div className="text-[13px] font-semibold">Keep {count > 1 ? `these ${count}` : "it"} in the tray</div>
        <div className="text-[11px] text-white/45">Drag {count > 1 ? "them" : "it"} out later, wherever you need {count > 1 ? "them" : "it"}</div>
      </div>
    </motion.div>
  );
}
