// Notifications from other apps: the pop-up when one arrives, the card it turns into under the cursor,
// and the tab with their history. Click one to open its app; removing it here also removes it from the
// Windows notification centre.
import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AnimatePresence, motion } from "motion/react";
import { Round, SearchBox, Sure } from "../../components/controls";
import { Now, atText } from "../../components/dial";
import { Icon } from "../../components/icons";
import { useTip } from "../../components/tooltip";
import { ago, useNow } from "../../island/system";
import { Kit } from "../../island/kit";
import { artColor } from "../music/media";
import { setMute, useMutes, type Mute } from "./mute";
import { appOf, sameChat, type Note, type Notes, type StoredNote } from "./store";

const HOUR = 3600_000;
const openApp = (n: Note) => invoke("open_app", { aumid: n.aumid });
/** "482913" -> "482 913". */
const spaced = (code: string) => (code.length === 6 || code.length === 8 ? `${code.slice(0, code.length / 2)} ${code.slice(code.length / 2)}` : code);

const colors = new Map<string, string>();
/** The main colour of an app's logo, for the glow behind its pop-up; white for a grey or missing one. */
export function useNoteColor(note: Note | null) {
  const [, redraw] = useState(0);
  const id = note && appOf(note);
  useEffect(() => {
    if (!note?.icon || !id || colors.has(id)) return;
    artColor(note.icon, "#ffffff").then((c) => (colors.set(id, c), redraw((n) => n + 1)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  return (id && colors.get(id)) || "#ffffff";
}

export function AppLogo({ note, size, pop }: { note: Note; size: number; pop?: boolean }) {
  return note.icon ? (
    <motion.img src={note.icon} alt="" className="shrink-0 object-contain" style={{ width: size, height: size }} draggable={false}
      initial={pop ? { scale: 0.4, opacity: 0 } : false} animate={pop ? { scale: [0.4, 1.12, 1], opacity: 1 } : undefined} transition={{ duration: 0.45 }} />
  ) : (
    <span className="grid shrink-0 place-items-center text-white/80" style={{ width: size, height: size }}><Icon name="bell" size={size * 0.65} /></span>
  );
}

/** The pop-up: the app's own logo, who it's from and the message. A one-time code is shown big.
    `count`: how many cards are in the stack (stack.tsx). */
export function NoteFlash({ note, count }: { note: StoredNote; count: number }) {
  return (
    <div className="flex min-h-15 items-center gap-3 px-4 py-2.5">
      <AppLogo note={note} size={36} pop />
      <motion.div key={note.key} className="min-w-0 flex-1" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }}>
        <div className="flex items-baseline gap-2">
          <span className="truncate text-[14px] font-semibold">{note.title || note.app}</span>
          {note.title && <span className="max-w-28 shrink-0 truncate text-[11px] text-white/45">{note.app}</span>}
        </div>
        {note.body && <div className={`text-[12.5px] leading-snug text-white/75 [overflow-wrap:anywhere] ${note.code ? "truncate" : "line-clamp-2"}`}>{note.body.replace(/\s*\n+\s*/g, " · ")}</div>}
      </motion.div>
      {note.code && <span className="shrink-0 text-[20px] font-semibold tracking-wide tabular-nums">{spaced(note.code)}</span>}
      {count > 1 && (
        <motion.span key={count} initial={{ scale: 0.6 }} animate={{ scale: 1 }} aria-label={`${count} notifications`}
          className="grid h-5.5 min-w-5.5 shrink-0 place-items-center rounded-full bg-white/15 px-1.5 text-[11px] font-semibold tabular-nums">{count}</motion.span>
      )}
    </div>
  );
}

function CopyCode({ code, className }: { code: string; className: string }) {
  const [state, setState] = useState<"copied" | "failed" | null>(null);
  useEffect(() => {
    if (!state) return;
    const id = setTimeout(() => setState(null), 1600);
    return () => clearTimeout(id);
  }, [state]);
  return (
    // Marked private: a one-time code has no place in a clipboard history.
    <button onClick={(e) => (e.stopPropagation(), invoke("clipboard_write", { text: code, private: true }).then(() => setState("copied"), () => setState("failed")))}
      className={`flex items-center justify-center gap-1.5 rounded-full bg-white font-semibold text-black tabular-nums transition-[filter] hover:brightness-90 active:scale-[0.98] ${className}`}>
      <Icon name={state === "copied" ? "check" : "copy"} size={13} />{state === "copied" ? "Copied" : state === "failed" ? "Couldn't copy" : `Copy ${spaced(code)}`}
    </button>
  );
}

const Choice = ({ children, onClick }: { children: React.ReactNode; onClick: () => void }) =>
  <button onClick={onClick} className="h-6 shrink-0 rounded-full bg-white/12 px-2.5 text-[11px] font-medium text-white/85 hover:bg-white/20">{children}</button>;

function MuteChoices({ note, onDone }: { note: Note; onDone: () => void }) {
  const mute = (ms: number) => (setMute(appOf(note), note.app, ms), onDone());
  return (
    <span className="flex shrink-0 items-center gap-1">
      <span className="text-[11px] text-white/50">Mute</span>
      <Choice onClick={() => mute(HOUR)}>1 hour</Choice>
      <Choice onClick={() => mute(8 * HOUR)}>8 hours</Choice>
      <Choice onClick={() => mute(0)}>Always</Choice>
    </span>
  );
}

/** Going through the stack without dragging. */
export type Pager = { at: number; of: number; back: () => void; next: () => void };

function PagerButtons({ pager }: { pager: Pager }) {
  const look = "size-6 text-white/50 hover:bg-white/12 hover:text-white";
  return (
    <span className="flex shrink-0 items-center">
      <Round icon="back" label="Previous" size={13} onClick={pager.back} className={look} />
      <span className="min-w-7 text-center text-[11px] font-medium text-white/55 tabular-nums">{pager.at}/{pager.of}</span>
      <Round icon="back" label="Next" size={13} onClick={pager.next} className={`rotate-180 ${look}`} />
    </span>
  );
}

/** What a pop-up turns into under the cursor: the last messages of that chat, new ones included, and
    what to do next. Windows doesn't let other apps answer a notification, so "Open" goes to the app. */
export function NoteCard({ note, notes, front, pager, onDone }: { note: StoredNote; notes: Notes; front: boolean; pager?: Pager; onDone: () => void }) {
  const [muting, setMuting] = useState(false);
  const [failed, setFailed] = useState(false);
  const chat = notes.notes.filter((n) => sameChat(n, note) && n.at > note.at - 10 * 60_000);
  const lines = (chat.length ? chat : [note]).slice(0, 3).reverse();
  const code = [...lines].reverse().find((n) => n.code)?.code;
  const { markChat } = notes;
  // Only what's in front has been read.
  useEffect(() => {
    if (front) markChat(note);
  }, [front, markChat, note, chat.length]);
  return (
    <div className="flex flex-col gap-3 p-4">
      <div className="flex items-start gap-3">
        <AppLogo note={note} size={40} />
        <div className="min-w-0 flex-1">
          <div className="flex h-6 items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-[11px] text-white/45">{note.app}{chat.length > 3 && ` · ${chat.length} messages`}</span>
            {!muting && pager && <PagerButtons pager={pager} />}
            {muting ? <MuteChoices note={note} onDone={onDone} /> : (
              <Round icon="dnd" label={`Mute ${note.app}`} size={12.5} onClick={() => setMuting(true)} className="size-6 text-white/50 hover:bg-white/12 hover:text-white" />
            )}
          </div>
          <div className="truncate text-[14.5px] font-semibold">{note.title || note.app}</div>
          {lines.map((n) => n.body && (
            // The padding is on the outside: a clamped box shows the next line's top in its own.
            <div key={n.key} className={`mt-1 text-[13px] leading-snug whitespace-pre-line text-white/80 [overflow-wrap:anywhere] ${lines.length > 1 ? "rounded-xl bg-white/7 px-2.5 py-1.5" : ""}`}>
              <div className={lines.length > 1 ? "line-clamp-2" : "line-clamp-6"}>{n.body}</div>
            </div>
          ))}
        </div>
      </div>
      {failed && <div role="status" className="text-[11px] text-[#ff8a80]">Couldn't open {note.app}.</div>}
      <div className="flex gap-2">
        {code && <CopyCode code={code} className="h-8 flex-1 text-[12.5px]" />}
        {note.aumid && (
          <button onClick={() => openApp(note).then(onDone, () => setFailed(true))}
            className={`flex h-8 min-w-0 flex-1 items-center justify-center rounded-full px-3 text-[12.5px] font-semibold transition-[filter,background-color] active:scale-[0.98] ${code ? "bg-white/12 hover:bg-white/20" : "bg-white text-black hover:brightness-90"}`}>
            <span className="truncate">Open {note.app || "app"}</span>
          </button>
        )}
        <button onClick={() => (notes.remove(lines.map((n) => n.key)), onDone())}
          className="flex h-8 items-center rounded-full bg-white/10 px-4 text-[12.5px] font-medium transition-colors hover:bg-white/18">
          Dismiss
        </button>
      </div>
    </div>
  );
}

const untilText = (m: Mute) => (m.until ? `until ${atText(m.until)}` : "until you unmute it");

export function NotificationsView({ store, dnd, onDnd }: { store: Notes; dnd: boolean; onDnd: () => void }) {
  const { notes, remove, settle } = store;
  const now = useNow(30_000);
  const mutes = useMutes(now);
  const [query, setQuery] = useState("");
  // Dots go once the tab is left. (React's strict mode mounts twice while developing: not a visit.)
  useEffect(() => {
    const since = Date.now();
    return () => void (Date.now() - since > 200 && settle());
  }, [settle]);
  const q = query.trim().toLowerCase();
  // Apps in the order of their newest notification.
  const groups = useMemo(() => {
    const byApp = new Map<string, StoredNote[]>();
    for (const n of notes) {
      if (q && !`${n.app} ${n.title} ${n.body}`.toLowerCase().includes(q)) continue;
      const list = byApp.get(appOf(n));
      if (list) list.push(n);
      else byApp.set(appOf(n), [n]);
    }
    return [...byApp];
  }, [notes, q]);
  const muted = Object.entries(mutes);

  return (
    <div className="flex flex-col gap-2.5 px-1">
      <div className="flex h-6 items-center gap-2">
        <div className="text-[13px] font-semibold">Notifications</div>
        <div className="flex min-w-0 flex-1 justify-center"><Now /></div>
        <button onClick={onDnd} aria-pressed={dnd} aria-label="Do Not Disturb" {...useTip(dnd ? "On: no pop-ups, they collect here" : "Turn off the pop-ups")}
          className={`flex h-6 items-center gap-1.5 rounded-full px-2.5 text-[11px] font-medium transition-colors ${dnd ? "bg-[#5e5ce6] text-white" : "bg-white/8 text-white/60 hover:bg-white/14 hover:text-white"}`}>
          <Icon name="dnd" size={12} />Do Not Disturb
        </button>
      </div>
      {notes.length > 0 && (
        <div className="flex items-center gap-1.5">
          <SearchBox value={query} onChange={setQuery} placeholder={`Search ${notes.length} notification${notes.length === 1 ? "" : "s"}`} />
          <Sure label="Clear all" question="Clear?" onClick={() => remove(notes.map((n) => n.key))} />
        </div>
      )}
      {groups.length === 0 ? (
        <div className="flex h-24 flex-col items-center justify-center gap-1 text-center text-[12.5px] text-white/50">
          <Kit mood="idle" size={26} />
          <div>{q ? `No matches for “${query.trim()}”` : "You're all caught up."}</div>
          {!q && <div className="text-[11.5px] text-white/35">Messages from WhatsApp, Teams, mail and others collect here.</div>}
        </div>
      ) : (
        <div className="no-scrollbar flex flex-col gap-1.5 overflow-y-auto rounded-2xl" style={{ maxHeight: muted.length ? 206 : 240 }} onWheel={(e) => e.stopPropagation()}>
          <AnimatePresence initial={false} mode="popLayout">
            {groups.map(([id, list]) => <Group key={id} list={list} now={now} mute={mutes[id]} all={!!q} onRemove={remove} />)}
          </AnimatePresence>
        </div>
      )}
      {muted.length > 0 && (
        <div className="no-scrollbar flex h-6 items-center gap-1.5 overflow-x-auto" onWheel={(e) => (e.currentTarget.scrollLeft += e.deltaY + e.deltaX)}>
          <span className="shrink-0 text-[11px] text-white/45">Muted</span>
          {muted.map(([id, m]) => <Muted key={id} mute={m} onClick={() => setMute(id, m.name, null)} />)}
        </div>
      )}
    </div>
  );
}

function Muted({ mute, onClick }: { mute: Mute; onClick: () => void }) {
  return (
    <button onClick={onClick} aria-label={`Unmute ${mute.name}`} {...useTip(`Muted ${untilText(mute)}. Click to unmute`)}
      className="flex h-6 shrink-0 items-center gap-1 rounded-full bg-white/8 pr-1.5 pl-2.5 text-[11px] text-white/75 hover:bg-white/14">
      {mute.name}<Icon name="close" size={10} />
    </button>
  );
}

/** One app: its newest notification, and the others behind a click. Searching shows them all. */
function Group({ ref, list, now, mute, all, onRemove }: {
  ref?: React.Ref<HTMLDivElement>; list: StoredNote[]; now: number; mute?: Mute; all: boolean; onRemove: (keys: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [muting, setMuting] = useState(false);
  const [first] = list;
  // Never hides one you haven't seen.
  const least = Math.max(1, Math.min(list.filter((n) => n.unread).length, 3));
  const shown = open || all ? list : list.slice(0, least);
  const hidden = list.length - shown.length;
  const quiet = "size-6 text-white/55 hover:bg-white/12 hover:text-white";
  return (
    <motion.div ref={ref} layout="position" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }}
      className="group/app shrink-0 rounded-2xl bg-white/6 p-1.5">
      <div className="flex h-6 items-center gap-2 pr-0.5 pl-1.5">
        <AppLogo note={first} size={16} />
        <span className="min-w-0 flex-1 truncate text-[11.5px] font-medium text-white/60">{first.app}{mute && <span className="font-normal text-white/35"> · muted {untilText(mute)}</span>}</span>
        {muting ? <MuteChoices note={first} onDone={() => setMuting(false)} /> : (
          <span className="flex opacity-0 transition-opacity group-focus-within/app:opacity-100 group-hover/app:opacity-100">
            {!mute && <Round icon="dnd" label={`Mute ${first.app}`} size={12} onClick={() => setMuting(true)} className={quiet} />}
            <Round icon="trash" label={`Clear ${first.app}`} size={12} onClick={() => onRemove(list.map((n) => n.key))} className={quiet} />
          </span>
        )}
      </div>
      {shown.map((n) => <Row key={n.key} note={n} now={now} onRemove={() => onRemove([n.key])} />)}
      {(hidden > 0 || (open && !all && list.length > least)) && (
        <button onClick={() => setOpen(!open)} className="h-6 w-full rounded-lg px-1.5 text-left text-[11px] font-medium text-white/45 hover:text-white/80">
          {open ? "Show less" : `${hidden} more`}
        </button>
      )}
    </motion.div>
  );
}

function Row({ note: n, now, onRemove }: { note: StoredNote; now: number; onRemove: () => void }) {
  const [state, setState] = useState<string | null>(null);
  useEffect(() => {
    if (!state) return;
    const id = setTimeout(() => setState(null), 1600);
    return () => clearTimeout(id);
  }, [state]);
  const copy = () => invoke("clipboard_write", { text: n.body || n.title }).then(() => setState("Copied"), () => setState("Couldn't copy"));
  return (
    <div className="group relative flex items-start gap-1.5 rounded-xl px-1.5 py-1.5 transition-colors hover:bg-white/6">
      <button onClick={() => openApp(n).catch(() => setState("Couldn't open it"))} aria-label={`Open ${n.app}: ${n.title}`} className="absolute inset-0 rounded-xl" />
      <div className="pointer-events-none relative min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          {n.unread > 0 && <span aria-label="New" className="size-1.5 shrink-0 -translate-y-0.5 rounded-full bg-[#ff6b61]" />}
          <span className="truncate text-[12.5px] font-semibold">{n.title || n.app}</span>
          <span className="shrink-0 text-[10.5px] text-white/35">{state ?? ago(n.at, now)}</span>
        </div>
        {n.body && <div className="line-clamp-2 text-[12px] leading-snug whitespace-pre-line text-white/65 [overflow-wrap:anywhere]">{n.body}</div>}
      </div>
      {n.code && <span className="relative shrink-0 self-center"><CopyCode code={n.code} className="h-6 px-2.5 text-[11px]" /></span>}
      <span className="relative flex shrink-0 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
        {!n.code && <Round icon="copy" label="Copy the message" size={12} onClick={copy} className="size-6 text-white/55 hover:bg-white/12 hover:text-white" />}
        <Round icon="close" label="Remove" size={12} onClick={onRemove} className="size-6 text-white/55 hover:bg-white/12 hover:text-white" />
      </span>
    </div>
  );
}
