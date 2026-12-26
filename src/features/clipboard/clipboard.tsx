// Clipboard history (src-tauri/src/clipboard.rs) as cards: click one to paste it where you were
// working, or pin, copy, open or remove it with its buttons. Kept in memory only, except what's
// pinned; private copies are never recorded.
import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { AnimatePresence, motion } from "motion/react";
import { Round, SearchBox, Sure } from "../../components/controls";
import { Now, Sections } from "../../components/dial";
import { Icon, type IconName } from "../../components/icons";
import { ago, useNow } from "../../island/system";
import { kindOf, linkParts, smart } from "./smart";
import { Kit } from "../../island/kit";

export type Clip = {
  id: number; text: string | null; image: string | null; width: number; height: number; at: number;
  /** Looks like an API key or token (src-tauri/src/clipboard.rs): shown masked, gone after a minute. */
  secret: string | null;
  /** When it was pinned, or null. */
  pinned: number | null;
};

export function useClipboard() {
  const [clips, setClips] = useState<Clip[]>([]);
  useEffect(() => {
    const off = listen<Clip[]>("clipboard", (e) => setClips(e.payload));
    invoke<Clip[]>("clipboard_list").then(setClips).catch(() => {});
    return () => void off.then((f) => f());
  }, []);
  return clips;
}

type Filter = "all" | "text" | "link" | "image" | "colour";
const FILTERS: { id: Filter; label: string; icon: IconName; none: string }[] = [
  { id: "all", label: "Everything", icon: "all", none: "Nothing copied yet." },
  { id: "text", label: "Text", icon: "text", none: "No text copied." },
  { id: "link", label: "Links", icon: "link", none: "No links copied." },
  { id: "image", label: "Images", icon: "image", none: "No images copied." },
  { id: "colour", label: "Colours", icon: "colour", none: "No colours copied." },
];
const typeOf = (c: Clip): Filter => (c.text === null ? "image" : c.secret ? "text" : kindOf(c.text));

type Done = "pasted" | "copied" | "failed";
const DONE: Record<Done, string> = { pasted: "Pasted", copied: "Copied", failed: "Couldn't do that" };

function Card({ clip, now, onError }: { clip: Clip; now: number; onError: (e: string) => void }) {
  const [done, setDone] = useState<Done | null>(null);
  useEffect(() => {
    if (!done) return;
    const id = setTimeout(() => setDone(null), 1400);
    return () => clearTimeout(id);
  }, [done]);
  const run = (command: string, args: Record<string, unknown>, then?: Done) =>
    invoke(command, args).then(() => then && setDone(then)).catch((e) => (setDone("failed"), onError(String(e))));
  const type = typeOf(clip);
  const text = clip.text ?? "";
  // JSON, tokens, timestamps...: what it is, and its converted forms one click away.
  const dev = useMemo(() => (clip.text && !clip.secret ? smart(clip.text) : null), [clip.text, clip.secret]);
  const [host, path] = type === "link" ? linkParts(text) : ["", ""];
  // Room for the conversion buttons.
  const wide = !!dev?.copy.length && type !== "colour";
  const label = clip.secret ?? dev?.label ?? (type === "image" ? `${clip.width}×${clip.height}` : null);

  return (
    <motion.div layout initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.94 }} transition={{ duration: 0.16 }}
      className={`group relative flex h-17 min-w-0 overflow-hidden rounded-2xl bg-white/6 transition-colors hover:bg-white/10 ${wide ? "col-span-2" : ""}`}>
      <button onClick={() => run("clipboard_paste", { id: clip.id }, "pasted")} aria-label={`Paste ${clip.secret ?? (text.slice(0, 60) || "image")}`} className="absolute inset-0 rounded-2xl" />
      {type === "colour" && <span className="pointer-events-none relative w-11 shrink-0" style={{ background: text.trim() }} />}
      {clip.image && <img src={clip.image} alt="" className="pointer-events-none absolute inset-0 size-full object-cover" draggable={false} />}
      {clip.image && <span className="pointer-events-none absolute inset-x-0 bottom-0 h-11 bg-linear-to-t from-black/85 to-transparent" />}

      <div className="pointer-events-none relative flex min-w-0 flex-1 flex-col justify-between px-2.5 pt-1.5 pb-1">
        {clip.secret ? (
          <div className="font-mono text-[12px] text-white/85">{"•".repeat(12)}{text.trim().slice(-4)}</div>
        ) : type === "link" ? (
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#8fd0ff]"><Icon name="link" size={12} /><span className="truncate">{host}</span></div>
            <div className="truncate text-[11px] text-white/50">{path}</div>
          </div>
        ) : clip.text !== null ? (
          <div className="line-clamp-2 text-[12px] leading-[1.35] text-white/85 [overflow-wrap:anywhere]">{text.trim().replace(/\s+/g, " ").slice(0, 300)}</div>
        ) : <span />}

        <div className="flex h-6 items-center gap-1">
          {clip.pinned && <span className="text-[#ffb35c]"><Icon name="pin" size={11} /></span>}
          <div className={`min-w-0 flex-1 truncate text-[10.5px] ${clip.image ? "text-white/80" : "text-white/40"}`}>
            {done ? <span className={`font-medium ${done === "failed" ? "text-[#ff8a80]" : "text-[#7df0b5]"}`}>{DONE[done]}</span>
              : clip.secret ? <span className="text-[#ffa04d]">{clip.secret} · gone in {Math.max(0, Math.ceil((clip.at + 60_000 - now) / 1000))} s</span>
              : <>{label && <span className={dev ? "font-medium text-[#8fd0ff]" : ""}>{label} · </span>}{dev?.note && `${dev.note} · `}{ago(clip.at, now)}</>}
          </div>
          {dev && type !== "link" && !done && dev.copy.map((c) => (
            <button key={c.label} aria-label={`Copy ${c.label}`} onClick={() => run("clipboard_write", { text: c.text }, "copied")}
              className={`pointer-events-auto h-5 shrink-0 rounded-full bg-white/10 px-2 text-[10.5px] font-medium text-white/80 hover:bg-white/20 ${type === "colour" ? "group-hover:hidden" : ""}`}>
              {c.label}
            </button>
          ))}
          <div className="pointer-events-auto hidden shrink-0 group-focus-within:flex group-hover:flex">
            {!clip.secret && <Action icon="pin" label={clip.pinned ? "Unpin" : "Pin"} on={!!clip.pinned} onClick={() => run("clipboard_pin", { id: clip.id, on: !clip.pinned })} />}
            {type === "link" && <Action icon="external" label="Open in the browser" onClick={() => run("clipboard_open", { id: clip.id })} />}
            <Action icon="copy" label="Copy only" onClick={() => run("clipboard_copy", { id: clip.id }, "copied")} />
            {!clip.pinned && <Action icon="trash" label="Remove" onClick={() => run("clipboard_remove", { id: clip.id })} />}
          </div>
        </div>
      </div>
    </motion.div>
  );
}

const Action = ({ icon, label, onClick, on }: { icon: IconName; label: string; onClick: () => void; on?: boolean }) =>
  <Round icon={icon} label={label} onClick={onClick} size={12.5} className={`size-6 hover:bg-white/15 ${on ? "text-[#ffb35c]" : "text-white/70 hover:text-white"}`} />;

export function ClipboardView({ clips }: { clips: Clip[] }) {
  // Tick every second while a secret is counting down to being removed.
  const now = useNow(clips.some((c) => c.secret) ? 1000 : 30_000);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!error) return;
    const id = setTimeout(() => setError(null), 4000);
    return () => clearTimeout(id);
  }, [error]);
  const q = query.trim().toLowerCase();
  const shown = clips.filter((c) => (filter === "all" || typeOf(c) === filter)
    // A hidden key isn't found by what's in it, only by what it is.
    && (!q || (c.secret ?? c.text ?? `image ${c.width}×${c.height}`).toLowerCase().includes(q)));
  // Pins keep their place; pasting one doesn't move it.
  const pinned = shown.filter((c) => c.pinned).sort((a, b) => b.pinned! - a.pinned!);
  const recent = shown.filter((c) => !c.pinned);
  const first = pinned[0] ?? recent[0];
  const picked = FILTERS.find((f) => f.id === filter)!;
  const group = (title: string, list: Clip[]) => list.length > 0 && (
    <div className="flex flex-col gap-1.5">
      {pinned.length > 0 && <div className="px-1 text-[10.5px] font-medium text-white/40">{title}</div>}
      <div className="grid grid-flow-dense grid-cols-2 gap-1.5">
        <AnimatePresence initial={false} mode="popLayout">{list.map((c) => <Card key={c.id} clip={c} now={now} onError={setError} />)}</AnimatePresence>
      </div>
    </div>
  );

  return (
    <div className="flex flex-col gap-2.5 px-1">
      <div className="flex h-6 items-center gap-2">
        <div className="text-[13px] font-semibold">Clipboard</div>
        <div className="flex min-w-0 flex-1 justify-center"><Now /></div>
        <Sections id="clipboard-filter" items={FILTERS} value={filter} onPick={setFilter} />
      </div>
      {clips.length > 0 && (
        <div className="flex items-center gap-1.5">
          <SearchBox value={query} onChange={setQuery} placeholder={`Search ${clips.length} item${clips.length === 1 ? "" : "s"}`}
            onEnter={() => q && first && invoke("clipboard_paste", { id: first.id }).catch((e) => setError(String(e)))} />
          {clips.some((c) => !c.pinned) && <Sure label="Clear all but the pinned" question="Clear?" onClick={() => invoke("clipboard_clear").catch(() => {})} />}
        </div>
      )}
      {first ? (
        <div className={`no-scrollbar flex flex-col gap-2 overflow-y-auto rounded-2xl ${error ? "max-h-52" : "max-h-60"}`} onWheel={(e) => e.stopPropagation()}>
          {group("Pinned", pinned)}
          {group("Recent", recent)}
        </div>
      ) : (
        <div className="flex h-24 flex-col items-center justify-center gap-1 text-center text-[12.5px] text-white/50">
          <Kit mood="idle" size={26} />
          <div>{q ? `No matches for “${query.trim()}”` : picked.none}</div>
          {!clips.length && <div className="text-[11.5px] text-white/35">Copy something and it shows up here. Click it to paste it. Passwords are never kept.</div>}
        </div>
      )}
      {error && <div role="status" className="px-1 text-[11px] text-[#ff8a80]">{error}</div>}
    </div>
  );
}
