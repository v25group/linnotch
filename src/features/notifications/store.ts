// The notification history. It's kept for a few days in the webview's own storage on this PC, so it
// survives a restart; messages with a one-time code in them are never saved.
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { load, save } from "../../lib/storage";
import { codeIn } from "./code";
import { isMuted } from "./mute";

/** A notification from another app, as Rust sends it (src-tauri/src/system.rs). */
export type Note = { id: number; app: string; aumid: string; icon: string | null; title: string; body: string };
export type StoredNote = Note & {
  key: string;
  at: number;
  code: string | null;
  /** 2: not looked at (counts in the badge), 1: being looked at now (still has its dot), 0: seen. */
  unread: 0 | 1 | 2;
  /** Arrived in an earlier run. Windows may have given its id to another notification since. */
  old?: boolean;
};

const KEY = "island.notifications";
const MAX = 100;
const DAYS = 3;

export const appOf = (n: Pick<Note, "app" | "aumid">) => n.aumid || n.app;
/** One chat: the same app and the same title (who it's from). */
export const sameChat = (a: Note, b: Note) => appOf(a) === appOf(b) && a.title === b.title;

type Saved = { icons: Record<string, string | null>; notes: Omit<StoredNote, "icon" | "code" | "unread" | "old">[] };

function read(): StoredNote[] {
  try {
    const saved: Saved = JSON.parse(load(KEY) ?? "null");
    return (saved?.notes ?? []).filter((n) => n.at > Date.now() - DAYS * 86_400_000)
      .map((n) => ({ ...n, icon: saved.icons[appOf(n)] ?? null, code: null, unread: 0, old: true }));
  } catch {
    return [];
  }
}

function write(notes: StoredNote[]) {
  const kept = notes.filter((n) => !n.code);
  // An app's logo is much bigger than its messages, so it's saved once.
  const icons = Object.fromEntries(kept.map((n) => [appOf(n), n.icon]));
  save(KEY, JSON.stringify({ icons, notes: kept.map(({ id, app, aumid, title, body, key, at }) => ({ id, app, aumid, title, body, key, at })) } satisfies Saved));
}

export function useNotes() {
  const [notes, setNotes] = useState<StoredNote[]>(read);
  const latest = useRef(notes);
  latest.current = notes;
  useEffect(() => write(notes), [notes]);
  const count = useRef(0);

  const add = useCallback((note: Note): StoredNote => {
    const at = Date.now();
    const stored: StoredNote = { ...note, at, key: `${at}-${count.current++}`, code: codeIn(note.title, note.body), unread: isMuted(appOf(note)) ? 0 : 2 };
    setNotes((list) => [stored, ...list].slice(0, MAX));
    return stored;
  }, []);
  /** Removes them here and from the Windows notification centre. */
  const remove = useCallback((keys: string[]) => {
    const gone = new Set(keys);
    latest.current.filter((n) => gone.has(n.key) && !n.old).forEach((n) => invoke("dismiss_notification", { id: n.id }).catch(() => {}));
    setNotes((list) => list.filter((n) => !gone.has(n.key)));
  }, []);
  const mark = useCallback((from: 1 | 2, to: 0 | 1, only?: (n: StoredNote) => boolean) =>
    setNotes((list) => (list.some((n) => n.unread >= from && (!only || only(n))) ? list.map((n) => (n.unread >= from && (!only || only(n)) ? { ...n, unread: to } : n)) : list)), []);
  /** The tab is open: the badge goes, the dots stay until it's left. */
  const markRead = useCallback(() => mark(2, 1), [mark]);
  const settle = useCallback(() => mark(1, 0), [mark]);
  const markChat = useCallback((chat: Note) => mark(1, 0, (n) => sameChat(n, chat)), [mark]);

  return { notes, unread: notes.filter((n) => n.unread === 2).length, add, remove, markRead, settle, markChat };
}
export type Notes = ReturnType<typeof useNotes>;
