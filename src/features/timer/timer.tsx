// The timers themselves; the Timer tab that shows them is view.tsx. A countdown (presets or any length you type, with a label), Pomodoro, a focus session
// (only the apps you pick may be in front, src-tauri/src/focus.rs), a stopwatch with laps, and
// alarms at a time of day. Everything runs on wall-clock timestamps and is kept in
// localStorage, so it survives the island restarting.
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Icon } from "../../components/icons";
import { atText } from "../../components/dial";
import { load, save } from "../../lib/storage";
import { COLOR, Ring, clockText, useNow } from "../../island/system";
import { MIN } from "./timeparse";
import { Kit } from "../../island/kit";

export type Phase = "focus" | "break" | "long";
type Step = { phase: Phase; round: number }; // where a Pomodoro is: which phase of which session
type Countdown = { total: number; end: number; left: number | null }; // `left` is set while paused
export type Tool =
  | ({ mode: "timer"; label: string } & Countdown)
  | ({ mode: "pomodoro" } & Step & Countdown)
  | ({ mode: "focus"; apps: FocusApp[] } & Countdown)
  | { mode: "stopwatch"; start: number; elapsed: number | null; laps: number[] }; // `elapsed` while paused; laps: total ms at each lap
export type Alarm = { id: number; at: number; label: string };
/** What the island says when something ends. `ring`: a timer or alarm, which pauses the music while
    it rings (a Pomodoro moving on doesn't). `cheer`: a focus session was finished. */
export type Ding = { title: string; subtitle: string; alarm?: boolean; ring?: boolean; cheer?: boolean };
export type FocusApp = { exe: string; name: string; icon?: string | null };

const TOOL_KEY = "island.timer";
const ALARMS_KEY = "island.alarms";
const STEP_KEY = "island.pomodoro";
const TODO_KEY = "island.todo";
const SESSIONS_KEY = "island.sessions";
export const POMODORO = { focus: 25 * MIN, break: 5 * MIN, long: 15 * MIN, rounds: 4 };

export function stored<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(load(key) ?? "") ?? fallback;
  } catch {
    return fallback;
  }
}

/** The phase after this one: a break after each focus, a long one after the last, then from the start. */
const after = ({ phase, round }: Step): Step =>
  phase === "focus" ? { phase: round % POMODORO.rounds === 0 ? "long" : "break", round } : { phase: "focus", round: phase === "long" ? 1 : round + 1 };

/** Finished focus sessions of one day, each as its length in ms. */
type Sessions = { day: string; done: number[] };
const dayOf = (at: number) => new Date(at).toDateString();

const countdown = (total: number): Countdown => ({ total, end: Date.now() + total, left: null });

/** 5000 -> "5 s", 1500000 -> "25 min", 4800000 -> "1 h 20 min". */
export const lengthText = (ms: number) => {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const [h, m, rest] = [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60];
  return [h && `${h} h`, m && `${m} min`, rest && `${rest} s`].filter(Boolean).join(" ");
};
export const lapText = (ms: number) => `${clockText(ms)}.${Math.floor((ms % 1000) / 100)}`;

/** The running timer/Pomodoro/focus/stopwatch and the alarms. `onDing` fires when one ends,
    `onBlocked` with an app's name when a focus session minimised it. */
export function useTools(onDing: (d: Ding) => void, onBlocked: (app: string) => void) {
  const [tool, setTool] = useState<Tool | null>(() => {
    const t = stored<Tool | null>(TOOL_KEY, null);
    // A countdown that ran out while the island was closed is simply gone.
    return t && t.mode !== "stopwatch" && t.left === null && t.end < Date.now() ? null : t;
  });
  const [alarms, setAlarms] = useState<Alarm[]>(() => stored<Alarm[]>(ALARMS_KEY, []).filter((a) => a.at > Date.now()));
  // Where the Pomodoro is while it isn't running, what you're working on, and today's finished sessions.
  const [step, setStep] = useState<Step>(() => stored<Step>(STEP_KEY, { phase: "focus", round: 1 }));
  const [todo, setTodo] = useState(() => load(TODO_KEY) ?? "");
  const [sessions, setSessions] = useState<Sessions>(() => stored<Sessions>(SESSIONS_KEY, { day: "", done: [] }));
  const now = useNow(tool || alarms.length ? 250 : null);
  const ding = useRef(onDing);
  ding.current = onDing;
  const blocked = useRef(onBlocked);
  blocked.current = onBlocked;

  useEffect(() => save(TOOL_KEY, JSON.stringify(tool)), [tool]);
  useEffect(() => save(ALARMS_KEY, JSON.stringify(alarms)), [alarms]);
  useEffect(() => save(STEP_KEY, JSON.stringify(step)), [step]);
  useEffect(() => save(TODO_KEY, todo), [todo]);
  useEffect(() => save(SESSIONS_KEY, JSON.stringify(sessions)), [sessions]);

  const isCountdown = tool?.mode === "timer" || tool?.mode === "pomodoro" || tool?.mode === "focus";
  const paused = !tool ? false : tool.mode === "stopwatch" ? tool.elapsed !== null : tool.left !== null;
  const ms = !tool ? 0 : tool.mode === "stopwatch" ? (tool.elapsed ?? now - tool.start) : (tool.left ?? Math.max(tool.end - now, 0));

  // Countdowns ending; a Pomodoro moves on to its next phase by itself.
  useEffect(() => {
    if (!tool || tool.mode === "stopwatch" || tool.left !== null || tool.end > now) return;
    if (tool.mode === "timer") {
      setTool(null);
      ding.current({ title: tool.label ? `${tool.label} · time's up` : "Time's up", subtitle: `Your ${lengthText(tool.total)} timer has finished`, ring: true });
      return;
    }
    if (tool.mode === "focus") {
      setTool(null);
      ding.current({ title: "Focus done", subtitle: `${lengthText(tool.total)} of focus · every app is back`, cheer: true });
      return;
    }
    if (tool.phase === "focus") {
      const day = dayOf(tool.end);
      setSessions((s) => ({ day, done: [...(s.day === day ? s.done : []), tool.total] }));
    }
    const next = after(tool);
    setStep(next);
    setTool({ mode: "pomodoro", ...next, ...countdown(POMODORO[next.phase]) });
    ding.current(next.phase === "focus"
      ? { title: "Back to focus", subtitle: todo || `Session ${next.round} of ${POMODORO.rounds} · 25 minutes` }
      : { title: next.phase === "long" ? "Long break" : "Take a break", subtitle: `${next.phase === "long" ? 15 : 5} minutes · session ${tool.round} done`, cheer: true });
  }, [tool, now, todo]);

  useEffect(() => {
    const due = alarms.filter((a) => a.at <= now);
    if (!due.length) return;
    setAlarms((list) => list.filter((a) => a.at > now));
    due.forEach((a) => ding.current({ title: a.label || "Alarm", subtitle: `It's ${atText(a.at)}`, alarm: true, ring: true }));
  }, [alarms, now]);

  // A running (not paused) focus session keeps other apps out; the backend does the watching.
  const focusApps = tool?.mode === "focus" && tool.left === null ? tool.apps.map((a) => a.exe).join("|") : "";
  useEffect(() => {
    (focusApps ? invoke("focus_set", { apps: focusApps.split("|") }) : invoke("focus_clear")).catch(() => {});
  }, [focusApps]);
  useEffect(() => {
    const off = listen<string>("focus-blocked", (e) => blocked.current(e.payload));
    return () => void off.then((f) => f());
  }, []);

  /** Goes to a step: running, paused at its full length, or just ready, like the Pomodoro was. */
  const go = (to: Step) => {
    setStep(to);
    setTool((t) => (t?.mode !== "pomodoro" ? t : { mode: "pomodoro", ...to, ...countdown(POMODORO[to.phase]), left: t.left === null ? null : POMODORO[to.phase] }));
  };
  const at: Step = tool?.mode === "pomodoro" ? tool : step;

  const nextAlarm = alarms.length ? alarms.reduce((a, b) => (a.at < b.at ? a : b)) : null;

  return {
    tool, ms, paused, alarms, nextAlarm, now,
    countdown: isCountdown,
    progress: tool && tool.mode !== "stopwatch" ? ms / tool.total : null,
    /** What it is, for the notch and the card: "Tea", "Focus 2/4", "Stopwatch". */
    label: !tool ? "" : tool.mode === "timer" ? tool.label || "Timer" : tool.mode === "stopwatch" ? "Stopwatch"
      : tool.mode === "focus" ? `Focus · ${tool.apps.map((a) => a.name).join(", ")}`
      : tool.phase === "focus" ? `Focus ${tool.round}/${POMODORO.rounds}` : tool.phase === "long" ? "Long break" : "Break",
    timer: (total: number, label = "") => setTool({ mode: "timer", label: label.trim().slice(0, 40), ...countdown(total) }),
    /** Where the Pomodoro is, running or not. */
    step: at,
    pomodoro: () => setTool({ mode: "pomodoro", ...at, ...countdown(POMODORO[at.phase]) }),
    pickPhase: (phase: Phase) => go({ ...at, phase }),
    /** Pomodoro: end this phase now and go to the next. It doesn't count as a finished session. */
    skip: () => go(after(at)),
    /** Stops the Pomodoro at the start of its phase; when it's already there, back to session 1. */
    reset: () => {
      setStep(tool?.mode === "pomodoro" ? { phase: at.phase, round: at.round } : { phase: "focus", round: 1 });
      setTool((t) => (t?.mode === "pomodoro" ? null : t));
    },
    todo, setTodo: (text: string) => setTodo(text.trim().slice(0, 80)),
    /** Lengths of the focus sessions finished today. */
    today: sessions.day === dayOf(Date.now()) ? sessions.done : [],
    focus: (total: number, apps: FocusApp[]) => setTool({ mode: "focus", apps: apps.map(({ exe, name }) => ({ exe, name })), ...countdown(total) }),
    stopwatch: () => setTool({ mode: "stopwatch", start: Date.now(), elapsed: null, laps: [] }),
    toggle: () =>
      setTool((t) => {
        if (!t) return t;
        if (t.mode === "stopwatch") return t.elapsed === null ? { ...t, elapsed: Date.now() - t.start } : { ...t, start: Date.now() - t.elapsed, elapsed: null };
        return t.left === null ? { ...t, left: Math.max(t.end - Date.now(), 0) } : { ...t, end: Date.now() + t.left, left: null };
      }),
    addMinute: () =>
      setTool((t) => (!t || t.mode === "stopwatch" ? t : { ...t, total: t.total + MIN, ...(t.left === null ? { end: t.end + MIN } : { left: t.left + MIN }) })),
    lap: () => setTool((t) => (t?.mode === "stopwatch" && t.elapsed === null ? { ...t, laps: [...t.laps, Date.now() - t.start] } : t)),
    stop: () => setTool(null),
    addAlarm: (at: number, label: string) => setAlarms((list) => [...list, { id: Date.now(), at, label: label.trim().slice(0, 40) }].sort((a, b) => a.at - b.at)),
    removeAlarm: (id: number) => setAlarms((list) => list.filter((a) => a.id !== id)),
  };
}

export type Tools = ReturnType<typeof useTools>;

/** For the resting notch: the running one, else an alarm less than an hour away. */
export function ToolChip({ tools }: { tools: Tools }) {
  const { tool, nextAlarm, now } = tools;
  const soon = !tool && nextAlarm && nextAlarm.at - now < 60 * MIN ? nextAlarm : null;
  return (
    <AnimatePresence>
      {(tool || soon) && (
        <motion.span key={tool ? "tool" : "alarm"} initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.6 }}
          className="flex shrink-0 items-center gap-1.5 whitespace-nowrap" style={{ color: tool?.mode === "pomodoro" && tool.phase !== "focus" ? COLOR.charge : COLOR.tool }}>
          {tool ? (
            <>
              {tools.progress !== null ? <Ring progress={tools.progress} color="currentColor" size={14} /> : <Icon name="stopwatch" size={14} />}
              <span className={tools.paused ? "opacity-50" : undefined}>{clockText(tools.ms, tools.countdown)}</span>
            </>
          ) : soon && (
            <>
              <Icon name="bell" size={14} />
              <span>{atText(soon.at)}</span>
            </>
          )}
        </motion.span>
      )}
    </AnimatePresence>
  );
}

/** "Stay focused": centred like the download pop-up, with Kit looking worried beside the title. */
export function FocusFlash({ app }: { app: string }) {
  return (
    <div className="flex h-15 flex-col items-center justify-center gap-0.5 px-5 text-center">
      <div className="flex items-center gap-1.5 text-[13.5px] font-semibold">
        <Kit mood="worried" size={18} />
        Stay focused
      </div>
      <div className="max-w-full truncate text-[11.5px] text-white/55">{app} isn't part of this focus</div>
    </div>
  );
}
