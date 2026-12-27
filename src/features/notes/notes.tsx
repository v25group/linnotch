// Quick note (src-tauri/src/notes.rs): plain-text files in Documents\linnotch\Notes, edited here or in
// Notepad, plus text files dropped on the island (edited in place). The tab shows them as cards;
// opening one shows its page. Typing saves a moment later; Ctrl+S saves now, Ctrl+N starts a new
// note. Edits made in Notepad show up here.
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AnimatePresence, motion } from "motion/react";
import { Round, SearchBox, Sure } from "../../components/controls";
import { Now } from "../../components/dial";
import { Icon } from "../../components/icons";
import { ago, useNow } from "../../island/system";
import { Kit, KitCheers } from "../../island/kit";
import { item, plain } from "./checklist";
import { Editor, type EditorHandle } from "./editor";
import { finished } from "../../island/companion";
import { COLORS, tint, useMarks, type Color, type Mark } from "./marks";

type Note = { path: string; name: string; text: string; modified: number; external: boolean };
/** `lines`: the first few that aren't empty. `done` of `total`: its checklist. */
type NoteInfo = { path: string; name: string; lines: string[]; done: number; total: number; modified: number };

/** The note that was open when the tab closed: coming back soon goes on with it. */
let last: { path: string; at: number } | null = null;
const BACK_SOON = 10 * 60_000;

/** "24 Oct 12.18": the new note's file name. */
const stamp = () => {
  const d = new Date();
  return `${d.toLocaleDateString([], { day: "numeric", month: "short" })} ${String(d.getHours()).padStart(2, "0")}.${String(d.getMinutes()).padStart(2, "0")}`;
};
const firstLine = (text: string) => text.split("\n").map((l) => plain(l).trim()).find(Boolean)?.slice(0, 40) ?? "";
const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** Checklists Kit already celebrated: unticking and ticking again is not another one. */
const finishedLists = new Set<string>();

export function NotesView({ open, onOpened }: { open: { path: string; nonce: number } | null; onOpened: () => void }) {
  const [list, setList] = useState<NoteInfo[] | null>(null);
  const [query, setQuery] = useState("");
  const [coloring, setColoring] = useState(false);
  const { marks, mark } = useMarks();
  const [note, setNote] = useState<Note | null>(null);
  const [text, setText] = useState("");
  const [status, setStatus] = useState<"saved" | "saving" | "error">("saved");
  const [problem, setProblem] = useState("");
  const [toast, setToast] = useState<string | null>(null);
  const dirty = useRef(false);
  const modified = useRef(0);
  // Saves run one after another, so an older text never lands on top of a newer one.
  const saving = useRef<Promise<boolean>>(Promise.resolve(true));
  const writes = useRef(0);
  // The latest request to show another note; answers to earlier ones are ignored.
  const wanted = useRef(0);
  const area = useRef<EditorHandle>(null);
  const opening = useRef(!!open);
  const state = useRef({ note, text });
  state.current = { note, text };

  const say = useCallback((message: string) => {
    setToast(message);
    setTimeout(() => setToast((t) => (t === message ? null : t)), 2200);
  }, []);
  // Answers to an older search are ignored.
  const asked = useRef("");
  const look = useRef(0);
  const refreshList = useCallback(async () => {
    const turn = ++look.current;
    const found = await invoke<NoteInfo[]>("notes_list", { query: asked.current || null });
    if (turn === look.current) setList(found);
    return found;
  }, []);

  const show = useCallback((n: Note) => {
    last = { path: n.path, at: Date.now() };
    setColoring(false);
    setNote(n);
    setText(n.text);
    modified.current = n.modified;
    dirty.current = false;
    setStatus("saved");
    requestAnimationFrame(() => area.current?.focus());
  }, []);

  /** Writes what's typed now, if anything changed. Resolves once it's on disk. */
  const flush = useCallback(() => {
    const write = async () => {
      const { note, text } = state.current;
      if (!note || !dirty.current) return true;
      setStatus("saving");
      // Cleared before writing: what's typed meanwhile marks it again and gets its own save.
      dirty.current = false;
      writes.current++;
      try {
        modified.current = await invoke<number>("note_write", { path: note.path, text });
        if (!dirty.current) setStatus("saved");
        return true;
      } catch (e) {
        dirty.current = true;
        setProblem(String(e));
        setStatus("error");
        return false;
      }
    };
    return (saving.current = saving.current.then(write));
  }, []);

  /** Saves this note, then shows the one `load` gets. What's typed while it loads is saved too. */
  const change = useCallback(async (load: () => Promise<Note>) => {
    const turn = ++wanted.current;
    if (!(await flush())) throw "Couldn't save this note, so it stays open";
    const next = await load();
    if (turn !== wanted.current) return null;
    if (!(await flush())) throw "Couldn't save this note, so it stays open";
    show(next);
    return next;
  }, [flush, show]);

  const newNote = useCallback(async () => {
    const { note, text } = state.current;
    if (note && !note.external && !text.trim()) {
      area.current?.focus();
      return say("This note is empty: just start typing");
    }
    try {
      await change(() => invoke<Note>("note_new", { stamp: stamp() }));
    } catch (e) {
      say(String(e));
    }
  }, [change, say]);

  const openNote = useCallback(async (path: string) => {
    await change(() => invoke<Note>("note_read", { path })).catch((e) => say(String(e)));
  }, [change, say]);

  const back = useCallback(async () => {
    wanted.current++;
    if (!(await flush())) return say("Couldn't save this note, so it stays open");
    last = null;
    setToast(null);
    setNote(null);
    setText("");
    refreshList().catch((e) => say(String(e)));
  }, [flush, refreshList, say]);

  // The note you just had open, or the cards. With no notes at all, straight to a first one.
  useEffect(() => {
    if (opening.current) return void refreshList().catch(() => {});
    const turn = wanted.current;
    const recent = last && Date.now() - last.at < BACK_SOON ? last.path : null;
    if (recent) invoke<Note>("note_read", { path: recent }).then((n) => turn === wanted.current && show(n)).catch(() => {});
    refreshList().then((found) => {
      if (!found.length && !recent && turn === wanted.current) return change(() => invoke<Note>("note_new", { stamp: stamp() }));
    }).catch((e) => say(String(e)));
  }, [refreshList, change, show, say]);
  useEffect(() => {
    if (asked.current === query.trim()) return;
    const id = setTimeout(() => {
      asked.current = query.trim();
      refreshList().catch((e) => say(String(e)));
    }, 150);
    return () => clearTimeout(id);
  }, [query, refreshList, say]);

  // A text file dropped on the island.
  useEffect(() => {
    if (!open) return;
    change(() => invoke<Note>("note_import", { path: open.path }))
      .then((n) => n && say(`Opened ${fileName(n.path)}`))
      .catch((e) => say(String(e)))
      .finally(onOpened);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, change, say]);

  // Save half a second after the last key.
  useEffect(() => {
    if (!dirty.current) return;
    setStatus("saving");
    const id = setTimeout(flush, 600);
    return () => clearTimeout(id);
  }, [text, flush]);

  // Edits made in Notepad (unless you're mid-typing here). Saves what's pending when leaving the tab.
  useEffect(() => {
    const id = setInterval(() => {
      const n = state.current.note;
      if (!n || dirty.current) return;
      const [seen, written] = [modified.current, writes.current];
      invoke<Note>("note_read", { path: n.path }).then((fresh) => {
        // Not if another note is open by now, or this one was typed in or saved while reading.
        if (state.current.note?.path !== n.path || dirty.current || writes.current !== written) return;
        if (modified.current !== seen || fresh.modified === seen) return;
        modified.current = fresh.modified;
        setText(fresh.text);
        say("Updated from Notepad");
      }).catch(() => {});
    }, 2000);
    return () => {
      clearInterval(id);
      if (last) last.at = Date.now();
      flush();
    };
  }, [flush, say]);

  const remove = async () => {
    if (!note) return;
    // A save still waiting would bring the file straight back.
    const unsaved = dirty.current;
    dirty.current = false;
    await saving.current;
    try {
      await invoke("note_delete", { path: note.path });
    } catch (e) {
      dirty.current ||= unsaved;
      return say(String(e));
    }
    dirty.current = false;
    setNote(null);
    setText("");
    mark(note.path, null);
    last = null;
    say("Note deleted");
    refreshList().catch((e) => say(String(e)));
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    const key = e.key.toLowerCase();
    if (key === "s") {
      e.preventDefault();
      flush().then((ok) => say(ok ? "Saved" : "Couldn't save"));
    } else if (key === "n") {
      e.preventDefault();
      newNote();
    }
  };

  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  const m = (note && marks[note.path]) || {};

  return (
    <div className="relative flex flex-col gap-2.5 px-1" onKeyDown={onKey}>
      {note ? (
        <>
          <div className="flex h-6 items-center gap-2">
            <Round icon="back" label="All notes" size={12} className="size-6 bg-white/8 text-white/70 hover:bg-white/14 hover:text-white" onClick={back} />
            <div className="min-w-0 flex-1 truncate text-[13px] font-semibold">{note.external ? fileName(note.path) : firstLine(text) || "New note"}</div>
            <KitCheers />
            <div role="status" className={`max-w-52 shrink-0 truncate text-[11px] ${status === "error" ? "text-[#ff8a80]" : "text-white/40"}`}>
              {status === "error" ? `Couldn't save: ${problem}` : status === "saving" ? "Saving…" : `Saved · ${words} word${words === 1 ? "" : "s"}`}
            </div>
          </div>
          <Editor key={note.path} ref={area} text={text} plain={note.external} disabled={!note} background={tint(m.color, 16)}
            onDone={() => {
              if (finishedLists.has(note.path)) return;
              finishedLists.add(note.path);
              const got = finished("lists");
              if (got) say(`Kit earned something to wear: ${got.label.toLowerCase()}`);
            }}
            onChange={(t) => {
              dirty.current = true;
              setText(t);
            }} />
          <div className="flex h-8 items-center gap-1.5">
            {coloring ? <Swatches value={m.color} onPick={(color) => (mark(note.path, { color }), setColoring(false))} /> : (
              <>
                {!note.external && (
                  <>
                    <button onClick={() => area.current?.toggleList()} className="flex h-8 items-center gap-1.5 rounded-full bg-white/10 px-3 text-[12px] font-medium hover:bg-white/18">
                      <Icon name="passed" size={13} />Checklist
                    </button>
                    <Round icon="colour" label="Colour" onClick={() => setColoring(true)} />
                    <Round icon="pin" label={m.pin ? "Unpin" : "Pin to the top"} className={m.pin ? "size-8 bg-white text-black" : undefined} onClick={() => mark(note.path, { pin: !m.pin })} />
                  </>
                )}
                <Round icon="external" label="Open in Notepad" onClick={() => flush().then((ok) => ok ? invoke("note_open", { path: note.path }) : say("Couldn't save, so it wasn't opened")).catch((e) => say(String(e)))} />
                <span className="flex-1" />
                {!note.external && <Sure key={note.path} label="Delete this note" question="Delete?" onClick={remove} />}
                <button onClick={newNote} aria-label="New note (Ctrl+N)" className="flex h-8 items-center gap-1.5 rounded-full bg-white px-3 text-[12px] font-semibold text-black hover:brightness-90">
                  <Icon name="plus" size={13} />New
                </button>
              </>
            )}
          </div>
        </>
      ) : <Cards list={list} marks={marks} query={query} onQuery={setQuery} onOpen={openNote} onNew={newNote} />}
      <AnimatePresence>
        {toast && (
          <motion.div key={toast} initial={{ opacity: 0, y: 8, scale: 0.95 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 4 }}
            transition={{ type: "spring", stiffness: 500, damping: 32 }}
            className="pointer-events-none absolute right-3.5 bottom-13 max-w-[85%] truncate rounded-full bg-white px-3 py-1 text-[11.5px] font-medium text-black shadow-lg">
            {toast}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function Swatches({ value, onPick }: { value?: Color; onPick: (c: Color | undefined) => void }) {
  return (
    <div className="flex flex-1 items-center justify-center gap-2.5">
      {[undefined, ...(Object.keys(COLORS) as Color[])].map((c) => (
        <button key={c ?? "none"} aria-label={c ?? "No colour"} aria-pressed={c === value} onClick={() => onPick(c)}
          className="grid size-7 place-items-center rounded-full text-white/70 hover:brightness-115" style={{ background: c ? COLORS[c] : "#2c2c2e", boxShadow: c === value ? "0 0 0 2px #000, 0 0 0 3.5px #fff" : undefined }}>
          {!c && <Icon name="close" size={12} />}
        </button>
      ))}
    </div>
  );
}

function Cards({ list, marks, query, onQuery, onOpen, onNew }: {
  list: NoteInfo[] | null; marks: Record<string, Mark>; query: string; onQuery: (q: string) => void; onOpen: (path: string) => void; onNew: () => void;
}) {
  const now = useNow(30_000);
  // Notes started and left empty aren't worth a card.
  const shown = (list ?? []).filter((n) => n.lines.length);
  const sorted = [...shown.filter((n) => marks[n.path]?.pin), ...shown.filter((n) => !marks[n.path]?.pin)];
  return (
    <>
      <div className="flex h-6 items-center gap-2">
        <div className="text-[13px] font-semibold">Quick note</div>
        <div className="flex min-w-0 flex-1 justify-center"><Now /></div>
        <button onClick={onNew} className="flex h-6 items-center gap-1.5 rounded-full bg-white px-2.5 text-[11px] font-semibold text-black hover:brightness-90">
          <Icon name="plus" size={12} />New
        </button>
      </div>
      <div className="flex"><SearchBox value={query} onChange={onQuery} placeholder="Search your notes" onEnter={() => sorted[0] && onOpen(sorted[0].path)} /></div>
      {list && !sorted.length ? (
        <div className="flex h-28 flex-col items-center justify-center gap-1 text-center text-[12.5px] text-white/50">
          <Kit mood="idle" size={26} />
          <div>{query ? "No note has that in it." : "No notes yet."}</div>
          {!query && <div className="text-[11.5px] text-white/35">Press New or Ctrl+N and start typing.</div>}
        </div>
      ) : (
        <div className="no-scrollbar grid max-h-55 min-h-28 auto-rows-min grid-cols-2 gap-1.5 overflow-y-auto">
          {sorted.map((n) => <Card key={n.path} note={n} mark={marks[n.path] ?? {}} when={ago(n.modified, now)} onClick={() => onOpen(n.path)} />)}
        </div>
      )}
    </>
  );
}

function Card({ note, mark, when, onClick }: { note: NoteInfo; mark: Mark; when: string; onClick: () => void }) {
  const [title, ...rest] = note.lines;
  return (
    <button onClick={onClick} aria-label={`Open note: ${plain(title)}`} style={{ background: tint(mark.color, 24) }}
      className="flex h-25 min-w-0 flex-col rounded-2xl bg-white/7 px-3 py-2.5 text-left transition-[filter,background-color] hover:brightness-125 active:scale-[0.98]">
      <span className="flex w-full items-center gap-1.5">
        <span className="min-w-0 flex-1 truncate text-[12.5px] font-semibold">{plain(title)}</span>
        {mark.pin && <span className="text-white/70" aria-label="Pinned"><Icon name="pin" size={11} /></span>}
      </span>
      <span className="mt-0.5 flex w-full min-h-0 flex-1 flex-col text-[11.5px] leading-[1.45] text-white/60">
        {rest.slice(0, 2).map((l, i) => {
          const it = item(l);
          return (
            <span key={i} className="flex items-center gap-1.5">
              {it && <span className={`grid size-2.5 shrink-0 place-items-center rounded-[3px] border ${it.done ? "border-(--tint) bg-(--tint)" : "border-white/45"}`} />}
              <span className={`truncate ${it?.done ? "text-white/40 line-through" : ""}`}>{plain(l)}</span>
            </span>
          );
        })}
      </span>
      <span className="flex w-full items-center text-[10.5px] text-white/40 tabular-nums">
        <span className="flex-1">{when}</span>
        {note.total > 0 && <span className={note.done === note.total ? "text-(--tint)" : ""}>{note.done}/{note.total} done</span>}
      </span>
    </button>
  );
}
