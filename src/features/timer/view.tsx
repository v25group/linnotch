// The Timer tab: a dial on the left, what you can do with it on the right, the same for all five
// modes. Pomodoro also has the thing you're working on and today's sessions underneath.
import { useCallback, useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { Icon, type IconName } from "../../components/icons";
import { BLUE, Dial, GREEN, Now, Panel, WARM, atText, type Tone } from "../../components/dial";
import { useTip } from "../../components/tooltip";
import { load, save } from "../../lib/storage";
import { clockText } from "../../island/system";
import { MIN, parseAlarm, parseDuration } from "./timeparse";
import { POMODORO, lapText, lengthText, stored, type FocusApp, type Phase, type Tools } from "./timer";

type Mode = "pomodoro" | "timer" | "focus" | "stopwatch" | "alarms";
const MODES: { id: Mode; label: string; icon: IconName }[] = [
  { id: "pomodoro", label: "Pomodoro", icon: "target" }, { id: "timer", label: "Timer", icon: "timer" }, { id: "focus", label: "Focus", icon: "dnd" },
  { id: "stopwatch", label: "Stopwatch", icon: "stopwatch" }, { id: "alarms", label: "Alarms", icon: "bell" },
];
const MODE_KEY = "island.timerMode";
const PRESETS = [1, 3, 5, 10, 15, 20, 25, 30, 45, 60];

const PHASES: { id: Phase; label: string; tone: Tone }[] = [
  { id: "focus", label: "Focus", tone: WARM }, { id: "break", label: "Break", tone: GREEN }, { id: "long", label: "Long break", tone: BLUE },
];

/** The big round button, with its ring. */
function Main({ playing, onClick, tip, disabled, tone = WARM }: { playing: boolean; onClick: () => void; tip: string; disabled?: boolean; tone?: Tone }) {
  return (
    <motion.button onClick={onClick} disabled={disabled} aria-label={tip} {...useTip(tip)} whileHover={disabled ? undefined : { scale: 1.04 }} whileTap={disabled ? undefined : { scale: 0.94 }}
      className="grid size-12 shrink-0 place-items-center rounded-full text-black/85 disabled:opacity-35"
      style={{
        background: `linear-gradient(160deg, color-mix(in oklab, ${tone[1]} 65%, #fff), ${tone[1]} 45%, color-mix(in oklab, ${tone[1]} 60%, ${tone[0]}))`,
        boxShadow: `0 0 0 3px #000, 0 0 0 4.25px color-mix(in srgb, ${tone[1]} 50%, transparent), 0 4px 16px color-mix(in srgb, ${tone[1]} 28%, transparent)`,
      }}>
      <Icon name={playing ? "pause" : "play"} size={19} />
    </motion.button>
  );
}

function Round({ icon, onClick, tip, disabled, children }: { icon?: IconName; onClick: () => void; tip: string; disabled?: boolean; children?: React.ReactNode }) {
  return (
    <button onClick={onClick} disabled={disabled} aria-label={tip} {...useTip(tip)}
      className="grid size-8 shrink-0 place-items-center rounded-full bg-white/8 text-[10.5px] font-semibold text-white/75 transition-colors hover:bg-white/15 hover:text-white active:scale-95 disabled:opacity-35">
      {icon ? <Icon name={icon} size={14} /> : children}
    </button>
  );
}

function Chip({ onClick, children, tip, active, disabled }: { onClick: () => void; children: React.ReactNode; tip?: string; active?: boolean; disabled?: boolean }) {
  return (
    <button onClick={onClick} disabled={disabled} aria-label={tip} aria-pressed={active} {...useTip(tip)}
      className={`flex h-6.5 min-w-0 shrink-0 items-center justify-center gap-1.5 rounded-full px-2 text-[11.5px] font-medium transition-colors active:scale-[0.96] disabled:opacity-35 ${active ? "bg-[#ff5a3c]/25 text-[#ffb08a]" : "bg-white/8 text-white/80 hover:bg-white/15"}`}>
      {children}
    </button>
  );
}

function Go({ onClick, children, disabled }: { onClick: () => void; children: React.ReactNode; disabled?: boolean }) {
  return (
    <button onClick={onClick} disabled={disabled}
      className="flex h-7 shrink-0 items-center rounded-full bg-[#ffa04d] px-3 text-[12px] font-semibold text-black transition-[filter] hover:brightness-110 active:scale-[0.96] disabled:opacity-35">
      {children}
    </button>
  );
}

function Field({ value, onChange, onEnter, placeholder, className = "" }: {
  value: string; onChange: (v: string) => void; onEnter: () => void; placeholder: string; className?: string;
}) {
  return (
    <input value={value} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => e.key === "Enter" && onEnter()} placeholder={placeholder}
      className={`h-7 min-w-0 rounded-full bg-white/8 px-3 text-[11.5px] text-white outline-none placeholder:text-white/35 focus:bg-white/12 ${className}`} />
  );
}

/** A row that scrolls sideways with the wheel. */
function Row({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div ref={ref} className="no-scrollbar flex gap-1.5 overflow-x-auto" onWheel={(e) => ref.current && (ref.current.scrollLeft += e.deltaY + e.deltaX)}>
      {children}
    </div>
  );
}

const Hint = ({ children, error }: { children: React.ReactNode; error?: boolean }) =>
  <div className={`px-1 text-[11px] leading-snug ${error ? "text-[#ff8a80]" : "text-white/40"}`}>{children}</div>;

export function TimerView({ tools, bars }: { tools: Tools; bars?: React.ReactNode }) {
  const { tool } = tools;
  const [mode, setMode] = useState<Mode>(() => {
    const last = load(MODE_KEY);
    return tool?.mode ?? MODES.find((m) => m.id === last)?.id ?? "pomodoro";
  });
  const pick = (m: Mode) => (save(MODE_KEY, m), setMode(m));
  // Only one runs at a time; starting another waits until that one is stopped.
  const busy = tool && mode !== "alarms" && tool.mode !== mode ? tool : null;
  return (
    <div className="flex flex-col gap-2.5 px-1">
      <div className="flex h-6 items-center gap-2">
        <div className="text-[13px] font-semibold">{MODES.find((m) => m.id === mode)!.label}</div>
        <div className="flex min-w-0 flex-1 items-center justify-center gap-2.5"><Now />{bars}</div>
        <div className="flex gap-0.5 rounded-full bg-white/6 p-0.5">
          {MODES.map((m) => <ModeButton key={m.id} {...m} on={mode === m.id} count={m.id === "alarms" ? tools.alarms.length : 0} onClick={() => pick(m.id)} />)}
        </div>
      </div>
      {mode === "pomodoro" ? <Pomodoro tools={tools} busy={!!busy} /> : mode === "timer" ? <Countdown tools={tools} busy={!!busy} />
        : mode === "focus" ? (tool?.mode === "focus" ? <Running tools={tools} /> : <FocusSetup tools={tools} busy={!!busy} />)
        : mode === "stopwatch" ? <Stopwatch tools={tools} busy={!!busy} /> : <Alarms tools={tools} />}
      {busy && (
        <button onClick={() => pick(busy.mode)} className="flex h-7 items-center gap-2 rounded-full bg-white/6 px-3 text-left text-[11px] text-white/55 hover:bg-white/10">
          <span className="min-w-0 flex-1 truncate">{tools.label} is running. Stop it to start something else.</span>
          <span className="font-semibold text-[#ffb08a] tabular-nums">{clockText(tools.ms, tools.countdown)}</span>
        </button>
      )}
    </div>
  );
}

function ModeButton({ label, icon, on, count, onClick }: { label: string; icon: IconName; on: boolean; count: number; onClick: () => void }) {
  return (
    <button onClick={onClick} aria-label={label} aria-pressed={on} {...useTip(label)}
      className={`relative grid h-5 w-6.5 place-items-center rounded-full transition-colors ${on ? "text-white" : "text-white/45 hover:text-white/85"}`}>
      {on && <motion.span layoutId="timer-mode" className="absolute inset-0 rounded-full bg-white/16" transition={{ type: "spring", stiffness: 500, damping: 36 }} />}
      <span className="relative"><Icon name={icon} size={12.5} /></span>
      {count > 0 && <span className="absolute top-0.5 right-1 size-1.5 rounded-full bg-[#ffa04d]" />}
    </button>
  );
}

function Pomodoro({ tools, busy }: { tools: Tools; busy: boolean }) {
  const running = tools.tool?.mode === "pomodoro";
  const { phase, round } = tools.step;
  const { label, tone } = PHASES.find((p) => p.id === phase)!;
  const turns = running ? 1 - (tools.progress ?? 1) : 0;
  const active = running && !tools.paused;
  // How much of each of the four sessions is done: a break belongs to the session before it.
  const filled = (n: number) => (n < round || (n === round && phase !== "focus") ? 1 : n === round ? turns : 0);
  return (
    <>
      <Panel dial={<Dial turns={turns} time={clockText(running ? tools.ms : POMODORO[phase], true)} caption={running && tools.paused ? "Paused" : label} tone={tone} live={active} />}>
        <div className="flex rounded-full bg-white/6 p-0.5">
          {PHASES.map((p) => (
            <button key={p.id} onClick={() => p.id !== phase && tools.pickPhase(p.id)} aria-pressed={p.id === phase}
              className={`relative h-6 flex-auto rounded-full px-2 text-[11.5px] font-medium whitespace-nowrap transition-colors ${p.id === phase ? "" : "text-white/50 hover:text-white/85"}`}
              style={p.id === phase ? { color: p.tone[1] } : undefined}>
              {p.id === phase && <motion.span layoutId="timer-phase" className="absolute inset-0 rounded-full" style={{ background: `color-mix(in srgb, ${p.tone[0]} 26%, transparent)` }} transition={{ type: "spring", stiffness: 500, damping: 36 }} />}
              <span className="relative">{p.label}</span>
            </button>
          ))}
        </div>
        <div className="flex items-center justify-center gap-3.5">
          <Round icon="reset" onClick={tools.reset} disabled={!running && phase === "focus" && round === 1} tip={running ? "Stop and start this over" : "Back to session 1"} />
          <Main playing={active} disabled={busy} tone={tone} onClick={running ? tools.toggle : tools.pomodoro} tip={active ? "Pause" : running ? "Resume" : "Start"} />
          <Round icon="next" onClick={tools.skip} tip="Skip to the next one" />
        </div>
        <div className="flex items-center gap-2.5">
          <span className="text-[10.5px] whitespace-nowrap text-white/50">Session {round} of {POMODORO.rounds}</span>
          <div className="flex flex-1 gap-1">
            {Array.from({ length: POMODORO.rounds }, (_, i) => (
              <div key={i} className="h-1 flex-1 overflow-hidden rounded-full bg-white/12">
                <div className="h-full rounded-full bg-linear-to-r from-[#ff5a3c] to-[#ffa04d] transition-[width] duration-300" style={{ width: `${filled(i + 1) * 100}%` }} />
              </div>
            ))}
          </div>
        </div>
      </Panel>
      <div className="flex items-center gap-3">
        <Todo todo={tools.todo} onChange={tools.setTodo} />
        <Today done={tools.today} />
      </div>
    </>
  );
}

/** The one thing you're working on. Its check mark clears it. */
function Todo({ todo, onChange }: { todo: string; onChange: (text: string) => void }) {
  const [text, setText] = useState("");
  const [done, setDone] = useState(false);
  const doneTip = useTip("Done"), changeTip = useTip("Change");
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  const finish = () => {
    setDone(true);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => (onChange(""), setDone(false)), 650);
  };
  if (todo) return (
    <div className="flex h-7.5 min-w-0 flex-1 items-center gap-2 rounded-full bg-white/6 pr-1.5 pl-2">
      <button onClick={finish} disabled={done} aria-label="Done" {...doneTip}
        className={`grid size-4.5 shrink-0 place-items-center rounded-full transition-colors ${done ? "bg-[#4fd18b] text-black" : "text-transparent ring-[1.5px] ring-[#ffa04d]/70 ring-inset hover:text-[#ffa04d]"}`}>
        <Icon name="check" size={12} />
      </button>
      <span className={`min-w-0 flex-1 truncate text-[12px] transition-colors ${done ? "text-white/40 line-through" : "text-white/90"}`}>{todo}</span>
      <button onClick={() => { setText(todo); onChange(""); }} aria-label="Change" {...changeTip}
        className="grid size-6 shrink-0 place-items-center rounded-full text-white/40 hover:bg-white/12 hover:text-white">
        <Icon name="close" size={11} />
      </button>
    </div>
  );
  return (
    <label className="flex h-7.5 min-w-0 flex-1 items-center gap-2 rounded-full bg-white/6 px-2.5 focus-within:bg-white/10">
      <span className="text-[#ffa04d]"><Icon name="target" size={15} /></span>
      <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Add a to-do to focus on it" aria-label="To-do"
        onKeyDown={(e) => e.key === "Enter" && text.trim() && (onChange(text), setText(""))}
        className="h-full min-w-0 flex-1 bg-transparent text-[12px] outline-none placeholder:text-white/35" />
    </label>
  );
}

/** Today's finished focus sessions: a dot for each. */
function Today({ done }: { done: number[] }) {
  const total = done.reduce((a, b) => a + b, 0);
  return (
    <div className="flex w-31 shrink-0 flex-col items-end gap-1">
      <span className="text-[10.5px] whitespace-nowrap text-white/50">{done.length ? `${done.length} today · ${lengthText(total)}` : "No sessions yet today"}</span>
      <div className="flex gap-1">
        {Array.from({ length: 8 }, (_, i) => <span key={i} className={`size-1 rounded-full ${i < done.length ? "bg-[#ffa04d]" : "bg-white/15"}`} />)}
      </div>
    </div>
  );
}

/** A running timer or focus session. */
function Running({ tools }: { tools: Tools }) {
  const active = !tools.paused;
  return (
    <Panel dial={<Dial turns={1 - (tools.progress ?? 1)} time={clockText(tools.ms, true)} caption={active ? "Left" : "Paused"} live={active} />}>
      <div className="px-1 text-center">
        <div className="truncate text-[13.5px] font-semibold">{tools.label}</div>
        <div className="mt-0.5 text-[11.5px] text-white/45">{active ? `Ends at ${atText(tools.now + tools.ms)}` : "Paused"}</div>
      </div>
      <div className="flex items-center justify-center gap-3.5">
        <Round icon="stop" onClick={tools.stop} tip="Stop" />
        <Main playing={active} onClick={tools.toggle} tip={active ? "Pause" : "Resume"} />
        <Round onClick={tools.addMinute} tip="Add a minute">+1m</Round>
      </div>
    </Panel>
  );
}

function Countdown({ tools, busy }: { tools: Tools; busy: boolean }) {
  const [length, setLength] = useState("");
  const [label, setLabel] = useState("");
  const [error, setError] = useState(false);
  const typed = parseDuration(length);
  if (tools.tool?.mode === "timer") return <Running tools={tools} />;
  const start = () => {
    if (busy) return;
    if (!typed) return setError(true);
    tools.timer(typed, label);
    setLength("");
    setLabel("");
  };
  return (
    <Panel dial={<Dial turns={0} time={clockText(typed ?? 0, true)} caption={label.trim() || "Ready"} live={false} />}>
      <div className="grid grid-cols-5 gap-1.5">
        {PRESETS.map((m) => <Chip key={m} disabled={busy} onClick={() => tools.timer(m * MIN, label)} tip={`Start ${m} minutes`}>{m < 60 ? `${m}m` : "1h"}</Chip>)}
      </div>
      <div className="flex gap-1.5">
        <Field value={length} onChange={(v) => { setLength(v); setError(false); }} onEnter={start} placeholder="7, 1:30, 1h" className="w-23" />
        <Field value={label} onChange={setLabel} onEnter={start} placeholder="Label" className="flex-1" />
        <Go onClick={start} disabled={busy}>Start</Go>
      </div>
      {error && <Hint error>Try 7, 1:30, 90s or 1h20</Hint>}
    </Panel>
  );
}

function Stopwatch({ tools, busy }: { tools: Tools; busy: boolean }) {
  const tool = tools.tool?.mode === "stopwatch" ? tools.tool : null;
  const ms = tool ? tools.ms : 0;
  const active = !!tool && !tools.paused;
  const laps = tool?.laps ?? [];
  return (
    <Panel dial={<Dial turns={ms / MIN} time={lapText(ms)} caption={active ? "Running" : tool ? "Paused" : "Ready"} live={active} />}>
      <div className="flex items-center justify-center gap-3.5">
        <Round icon="reset" onClick={tools.stop} disabled={!tool} tip="Back to zero" />
        <Main playing={active} disabled={busy} onClick={tool ? tools.toggle : tools.stopwatch} tip={active ? "Pause" : tool ? "Resume" : "Start"} />
        <Round onClick={tools.lap} disabled={!active} tip="Mark a lap">Lap</Round>
      </div>
      {laps.length ? (
        <div className="no-scrollbar h-15 overflow-y-auto px-1" onWheel={(e) => e.stopPropagation()}>
          {[...laps].reverse().map((total, i) => {
            const n = laps.length - i;
            return (
              <div key={n} className="flex h-5 items-center text-[11.5px] tabular-nums">
                <span className="w-14 text-white/45">Lap {n}</span>
                <span className="flex-1 font-medium">{lapText(total - (laps[n - 2] ?? 0))}</span>
                <span className="text-white/40">{lapText(total)}</span>
              </div>
            );
          })}
        </div>
      ) : <div className="text-center"><Hint>{active ? "Lap marks the time without stopping." : "Counts up, with laps."}</Hint></div>}
    </Panel>
  );
}

function Alarms({ tools }: { tools: Tools }) {
  const [time, setTime] = useState("");
  const [label, setLabel] = useState("");
  const [error, setError] = useState(false);
  const next = tools.nextAlarm;
  const left = next ? next.at - tools.now : 0;
  const add = useCallback(() => {
    const at = parseAlarm(time);
    if (!at) return setError(true);
    tools.addAlarm(at, label);
    setTime("");
    setLabel("");
  }, [time, label, tools]);
  return (
    <Panel dial={<Dial turns={next ? Math.max(1 - left / (12 * 60 * MIN), 0) : 0} time={next ? atText(next.at) : "–:––"}
      caption={next ? `in ${lengthText(Math.max(Math.ceil(left / MIN), 1) * MIN)}` : "No alarm"} live={!!next} />}>
      <div className="flex gap-1.5">
        <Field value={time} onChange={(v) => { setTime(v); setError(false); }} onEnter={add} placeholder="7:30, 6pm" className="w-21" />
        <Field value={label} onChange={setLabel} onEnter={add} placeholder="Label" className="flex-1" />
        <Go onClick={add}>Add</Go>
      </div>
      {error && <Hint error>Try 7:30, 7:30pm or 19:05</Hint>}
      {tools.alarms.length === 0 ? <Hint>The island rings at that time and shows the label. It's in the notch from an hour before.</Hint> : (
        <div className="no-scrollbar max-h-21 overflow-y-auto" onWheel={(e) => e.stopPropagation()}>
          {tools.alarms.map((a) => (
            <div key={a.id} className="group flex h-7 items-center gap-2 rounded-xl px-1.5 hover:bg-white/6">
              <span className="text-[#ffa04d]"><Icon name="bell" size={14} /></span>
              <span className="text-[12.5px] font-semibold whitespace-nowrap tabular-nums">{atText(a.at)}</span>
              <span className="min-w-0 flex-1 truncate text-[11.5px] text-white/55">
                {[a.label, new Date(a.at).getDate() !== new Date(tools.now).getDate() && "tomorrow"].filter(Boolean).join(" · ")}
              </span>
              <button onClick={() => tools.removeAlarm(a.id)} aria-label="Remove alarm"
                className="grid size-6 shrink-0 place-items-center rounded-full text-white/45 opacity-0 transition-opacity group-hover:opacity-100 hover:bg-white/12 hover:text-white">
                <Icon name="close" size={12} />
              </button>
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}

const FOCUS_PRESETS: [number, string][] = [[25, "25m"], [45, "45m"], [60, "1h"], [90, "1h30"], [120, "2h"]];
const FOCUS_ADDED_KEY = "island.focusApps"; // apps added with "Add app", offered every time
const FOCUS_PICKED_KEY = "island.focusPicked"; // last session's apps, picked again
const START_MENU = String.raw`C:\ProgramData\Microsoft\Windows\Start Menu\Programs`;

/** Pick a length and the apps to work in; everything else is minimised until the time is up. */
function FocusSetup({ tools, busy }: { tools: Tools; busy: boolean }) {
  const [apps, setApps] = useState<FocusApp[] | null>(null);
  const [added, setAdded] = useState<FocusApp[]>(() => stored(FOCUS_ADDED_KEY, []));
  const [picked, setPicked] = useState<string[]>(() => stored(FOCUS_PICKED_KEY, []));
  const [minutes, setMinutes] = useState(25);
  const [length, setLength] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => void invoke<FocusApp[]>("focus_apps").then(setApps).catch(() => setApps([])), []);
  // Added apps first, then the open ones, each app once.
  const all = apps && [...added, ...apps].filter((a, i, list) => list.findIndex((b) => b.exe === a.exe) === i);
  const ms = length ? parseDuration(length) : minutes * MIN;

  const add = async () => {
    const path = await open({ title: "Add an app to focus with", defaultPath: START_MENU, filters: [{ name: "Apps", extensions: ["exe", "lnk"] }] }).catch(() => null);
    if (typeof path !== "string") return;
    try {
      const app = await invoke<FocusApp>("focus_app", { path });
      // Saved straight away: the island closes while the file dialog is open, taking this panel with it.
      const list = [app, ...stored<FocusApp[]>(FOCUS_ADDED_KEY, []).filter((a) => a.exe !== app.exe)];
      const chosen = [...new Set([...stored<string[]>(FOCUS_PICKED_KEY, []), app.exe])];
      save(FOCUS_ADDED_KEY, JSON.stringify(list));
      save(FOCUS_PICKED_KEY, JSON.stringify(chosen));
      setAdded(list);
      setPicked(chosen);
      setError(null);
    } catch (e) {
      setError(String(e));
    }
  };
  const pick = (exe: string) => (setError(null), setPicked((p) => (p.includes(exe) ? p.filter((e) => e !== exe) : [...p, exe])));
  const start = () => {
    if (busy) return;
    if (!ms) return setError("Try 50, 1:30 or 2h");
    const chosen = (all ?? []).filter((a) => picked.includes(a.exe));
    if (!chosen.length) return setError("Pick at least one app to work in");
    save(FOCUS_PICKED_KEY, JSON.stringify(chosen.map((a) => a.exe)));
    tools.focus(ms, chosen);
  };

  return (
    <Panel dial={<Dial turns={0} time={clockText(ms ?? 0, true)} caption="Focus" live={false} />}>
      <div className="grid grid-cols-5 gap-1.5">
        {FOCUS_PRESETS.map(([m, text]) => <Chip key={m} onClick={() => { setMinutes(m); setLength(""); setError(null); }} active={!length && minutes === m}>{text}</Chip>)}
      </div>
      <Row>
        <Chip onClick={add} tip="Add any app, open or not"><Icon name="plus" size={13} />Add app</Chip>
        {all === null ? <span className="self-center px-1 text-[11.5px] whitespace-nowrap text-white/40">Looking at your open apps…</span>
          : all.map((a) => (
            <button key={a.exe} onClick={() => pick(a.exe)} aria-pressed={picked.includes(a.exe)}
              className={`flex h-6.5 shrink-0 items-center gap-1.5 rounded-full pr-2.5 pl-1.5 text-[11.5px] font-medium transition-colors ${picked.includes(a.exe) ? "bg-[#ff5a3c]/25 text-[#ffb08a]" : "bg-white/8 text-white/75 hover:bg-white/15"}`}>
              {a.icon ? <img src={a.icon} alt="" className="size-4" draggable={false} /> : <Icon name="code" size={15} />}
              <span className="max-w-28 truncate">{a.name}</span>
            </button>
          ))}
      </Row>
      <div className="flex gap-1.5">
        <Field value={length} onChange={(v) => { setLength(v); setError(null); }} onEnter={start} placeholder="Other length: 50, 2h" className="flex-1" />
        <Go onClick={start} disabled={busy}>Start</Go>
      </div>
      <Hint error={!!error}>{error ?? "Any other app is minimised until it ends."}</Hint>
    </Panel>
  );
}
