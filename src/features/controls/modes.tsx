// Modes: one click sets several things (Do Not Disturb, sound, brightness, keep awake, a timer, apps),
// and turning the mode off puts them back (plan.ts). They live in the Controls tab. What was there
// before is saved, so a mode can still be ended properly after linnotch restarted.
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { Round, Sure, Switch } from "../../components/controls";
import { Icon, type IconName } from "../../components/icons";
import { useTip } from "../../components/tooltip";
import type { Flash } from "../../island/system";
import { load, save } from "../../lib/storage";
import type { Pin } from "../pins/pins";
import type { Tools } from "../timer/timer";
import type { Awake } from "./controls";
import { plan, type State, type Values } from "./plan";

export type Mode = {
  id: string; name: string; icon: IconName; color: string;
  dnd?: boolean; awake?: boolean; mute?: boolean; pause?: boolean;
  volume?: number; brightness?: number;
  /** Minutes of a timer that starts with it. */
  timer?: number;
  apps: Pin[];
};
type Running = { id: string; before: Values; set: Values; /** The label of the timer it started. */ timer?: string };

const KEY = "island.modes";
const RUNNING = "island.mode";
export const MAX_MODES = 8;
const MAX_APPS = 6;
const COLORS = ["#2f7df6", "#e8930c", "#1fa971", "#7a5cff", "#e0457b", "#0f9fb5"];
const ICONS: IconName[] = ["work", "video", "study", "moon", "game", "sofa", "code", "headphones", "coffee", "target"];
const TIMERS = [25, 50, 90];
const FIRST: Mode[] = [
  { id: "work", name: "Work", icon: "work", color: COLORS[0], dnd: true, awake: true, apps: [] },
  { id: "meeting", name: "Meeting", icon: "video", color: COLORS[2], dnd: true, awake: true, pause: true, apps: [] },
  { id: "study", name: "Study", icon: "study", color: COLORS[1], dnd: true, timer: 25, apps: [] },
  { id: "night", name: "Night", icon: "moon", color: COLORS[3], dnd: true, volume: 20, brightness: 20, apps: [] },
];

function read<T>(key: string, ok: (v: unknown) => boolean, fallback: T): T {
  try {
    const v = JSON.parse(load(key) ?? "null");
    return ok(v) ? (v as T) : fallback;
  } catch {
    return fallback;
  }
}
const isMode = (m: Partial<Mode> | null) => !!m && typeof m.id === "string" && typeof m.name === "string" && ICONS.includes(m.icon!) && Array.isArray(m.apps);
const stored = () => read<Mode[]>(KEY, (v) => Array.isArray(v) && v.every(isMode), FIRST);

/** "Do Not Disturb, keeps awake, 25 min timer": what it does, for its tooltip. */
export function says(m: Mode) {
  const parts = [
    m.dnd && "Do Not Disturb", m.awake && "keeps the PC awake", m.pause && "pauses the music", m.mute && "mutes the microphone",
    m.volume !== undefined && `volume ${m.volume}%`, m.brightness !== undefined && `brightness ${m.brightness}%`,
    m.timer && `${m.timer} min timer`, m.apps.length > 0 && `opens ${m.apps.map((a) => a.name).join(", ")}`,
  ].filter(Boolean) as string[];
  const lines = parts.reduce<string[]>((all, p) => {
    const last = all[all.length - 1];
    return last && last.length + p.length < 44 ? [...all.slice(0, -1), `${last}, ${p}`] : [...all, p];
  }, []);
  const text = lines.join(",\n");
  return text ? text[0].toUpperCase() + text.slice(1) : "Does nothing yet";
}

export function useModes({ dnd, setDnd, awake, tools, pauseMusic, show, hush }: {
  dnd: boolean; setDnd: (on: boolean) => void; awake: Awake; tools: Tools; pauseMusic: () => void; show: (f: Flash) => void;
  /** No volume and brightness pop-ups for a moment: these changes are ours. */
  hush: () => void;
}) {
  const [modes, setModes] = useState<Mode[]>(stored);
  const [running, setRunning] = useState<Running | null>(() => read<Running | null>(RUNNING, (v) => !!v && typeof (v as Running).id === "string" && !!(v as Running).before && !!(v as Running).set, null));
  const [problem, setProblem] = useState<string | null>(null);
  const busy = useRef(false);
  const active = running ? modes.find((m) => m.id === running.id) ?? null : null;

  const keep = (change: (list: Mode[]) => Mode[]) => {
    const next = change(stored());
    save(KEY, JSON.stringify(next));
    setModes(next);
  };
  const remember = (r: Running | null) => {
    save(RUNNING, JSON.stringify(r));
    setRunning(r);
  };

  // Keeping awake ends with the program, so a mode that was on starts it again.
  useEffect(() => {
    if (running?.set.awake) invoke<number | null>("awake_now").then((until) => (until === null ? awake.set(0) : undefined)).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!problem) return;
    const id = setTimeout(() => setProblem(null), 6000);
    return () => clearTimeout(id);
  }, [problem]);

  /** Starts a mode (ending the one that's on), or with null only ends it. */
  const go = async (mode: Mode | null) => {
    if (busy.current) return;
    busy.current = true;
    setProblem(null);
    try {
      type Now = { volume: { percent: number; muted: boolean } | null; brightness: number | null; mic_muted: boolean | null };
      const failed: string[] = [];
      const c = await invoke<Now>("controls_now").catch((e): Now => (failed.push(String(e)), { volume: null, brightness: null, mic_muted: null }));
      const now: State = { dnd, awake: awake.until !== null, mic: c.mic_muted, volume: c.volume && !c.volume.muted ? c.volume.percent : null, brightness: c.brightness };
      const want: Values = mode ? {
        ...(mode.dnd && { dnd: true }), ...(mode.awake && { awake: true }), ...(mode.mute && { mic: true }),
        ...(mode.volume !== undefined && { volume: mode.volume }), ...(mode.brightness !== undefined && { brightness: mode.brightness }),
      } : {};
      const { change, before, set } = plan(now, running, want);
      hush();
      const todo: [keyof State, () => Promise<unknown>][] = [];
      if (change.dnd != null) setDnd(change.dnd);
      if (change.awake != null) todo.push(["awake", () => awake.set(change.awake ? 0 : null)]);
      if (change.mic != null) todo.push(["mic", () => invoke("mic_mute", { on: change.mic })]);
      if (change.volume != null) todo.push(["volume", () => invoke("volume_set", { percent: change.volume })]);
      if (change.brightness != null) todo.push(["brightness", () => invoke("brightness_set", { percent: change.brightness })]);
      await Promise.all(todo.map(([key, run]) => run().catch((e) => {
        failed.push(String(e));
        delete set[key];
        delete before[key];
      })));

      // Its timer goes with it, but never somebody else's.
      const ours = !!running?.timer && tools.tool?.mode === "timer" && tools.tool.label === running.timer;
      if (ours) tools.stop();
      const free = !tools.tool || ours;
      const timer = mode?.timer && free ? mode.name : undefined;
      if (mode?.timer && timer) tools.timer(mode.timer * 60_000, timer);
      else if (mode?.timer) failed.push("Your timer keeps running, so no new one was started");
      remember(mode ? { id: mode.id, before, set, timer } : null);

      if (mode?.pause) pauseMusic();
      for (const app of mode?.apps ?? []) await invoke("pin_open", { path: app.path }).catch((e) => failed.push(`${app.name}: ${e}`));
      const shown = mode ?? active;
      if (shown) show({ kind: "mode", name: shown.name, icon: shown.icon, color: shown.color, on: !!mode });
      if (failed.length) setProblem(failed.join(" · "));
    } finally {
      busy.current = false;
    }
  };

  return {
    modes, active, problem,
    toggle: (m: Mode) => go(running?.id === m.id ? null : m),
    end: () => go(null),
    update: (id: string, change: Partial<Mode> | ((m: Mode) => Partial<Mode>)) => keep((list) => list.map((m) => (m.id === id ? { ...m, ...(typeof change === "function" ? change(m) : change) } : m))),
    /** A new, empty one; returns its id. */
    add: () => {
      const id = `m${Date.now()}`;
      const list = stored();
      const used = (n: string) => list.some((m) => m.name === n);
      let name = "Mode 1";
      for (let i = 2; used(name); i++) name = `Mode ${i}`;
      keep((all) => [...all, { id, name, icon: ICONS.find((i) => !all.some((m) => m.icon === i)) ?? "target", color: COLORS[all.length % COLORS.length], apps: [] }]);
      return id;
    },
    remove: async (id: string) => {
      if (running?.id === id) await go(null);
      keep((list) => list.filter((m) => m.id !== id));
    },
  };
}
export type Modes = ReturnType<typeof useModes>;

function ModeButton({ mode, on, onClick }: { mode: Mode; on: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick} aria-pressed={on} aria-label={`${mode.name} mode: ${on ? "on" : "off"}`} {...useTip(on ? "Turn off, and put things back" : says(mode))}
      className={`flex h-9 min-w-0 items-center gap-1.5 rounded-full pr-2.5 pl-1.5 text-left transition-colors active:scale-[0.97] ${on ? "text-white" : "bg-white/6 hover:bg-white/10"}`}
      style={on ? { background: mode.color } : undefined}>
      <span className="grid size-6 shrink-0 place-items-center rounded-full" style={on ? { background: "rgb(255 255 255 / 0.22)" } : { background: `color-mix(in srgb, ${mode.color} 32%, transparent)`, color: `color-mix(in srgb, ${mode.color} 55%, white)` }}><Icon name={mode.icon} size={13} /></span>
      <span className="truncate text-[11.5px] font-semibold tracking-tight">{mode.name}</span>
    </button>
  );
}

/** The buttons, in the Controls tab. */
export function ModeButtons({ modes }: { modes: Modes }) {
  return (
    <div role="group" aria-label="Modes" className="grid grid-cols-4 gap-1.5">
      {modes.modes.map((m) => <ModeButton key={m.id} mode={m} on={modes.active?.id === m.id} onClick={() => void modes.toggle(m)} />)}
    </div>
  );
}

/** Resting notch: the mode that's on. */
export function ModeChip({ mode }: { mode: Mode | null }) {
  return mode && <span className="grid size-5 place-items-center rounded-full text-white" style={{ background: mode.color }} role="img" aria-label={`${mode.name} mode is on`}><Icon name={mode.icon} size={12} /></span>;
}

function Pick({ mode, on, onClick }: { mode: Mode; on: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick} aria-pressed={on} aria-label={`Edit ${mode.name}`} {...useTip(mode.name)}
      className={`grid h-8 min-w-0 max-w-14 flex-1 place-items-center rounded-full transition-colors ${on ? "text-white" : "bg-white/6 text-white/55 hover:bg-white/12 hover:text-white"}`} style={on ? { background: mode.color } : undefined}>
      <Icon name={mode.icon} size={15} />
    </button>
  );
}

function Toggle({ icon, label, on, onClick }: { icon: IconName; label: string; on: boolean; onClick: () => void }) {
  return (
    <div className="flex h-8 items-center gap-2 rounded-full bg-white/6 pr-2 pl-3">
      <span className="text-white/55"><Icon name={icon} size={14} /></span>
      <span className="min-w-0 flex-1 truncate text-[11.5px] font-medium">{label}</span>
      <Switch on={on} onClick={onClick} label={label} />
    </div>
  );
}

/** Off: the mode leaves it alone. */
function Level({ icon, label, value, onChange }: { icon: IconName; label: string; value: number | undefined; onChange: (v: number | undefined) => void }) {
  return (
    <div className="flex h-8 items-center gap-2 rounded-full bg-white/6 pr-2 pl-3">
      <span className="text-white/55"><Icon name={icon} size={14} /></span>
      {value === undefined ? <span className="min-w-0 flex-1 truncate text-[11.5px] font-medium">{label}</span> : (
        <>
          <input type="range" min={0} max={100} step={5} value={value} aria-label={label} onChange={(e) => onChange(Number(e.target.value))} className="h-1 min-w-0 flex-1 cursor-pointer accent-(--tint)" />
          <span className="w-7 text-right text-[11px] font-semibold tabular-nums">{value}%</span>
        </>
      )}
      <Switch on={value !== undefined} onClick={() => onChange(value === undefined ? 30 : undefined)} label={`Set the ${label.toLowerCase()}`} />
    </div>
  );
}

function AppIcon({ app, onRemove }: { app: Pin; onRemove: () => void }) {
  return (
    <button onClick={onRemove} aria-label={`Don't open ${app.name}`} {...useTip(`${app.name}\nClick to take it out`)} className="group relative grid size-7 shrink-0 place-items-center rounded-lg hover:bg-white/10">
      {app.icon ? <img src={app.icon} alt="" draggable={false} className="size-5 object-contain group-hover:opacity-30" /> : <Icon name={app.kind === "folder" ? "folder" : "file"} size={16} />}
      <span className="absolute inset-0 hidden place-items-center group-hover:grid"><Icon name="close" size={13} /></span>
    </button>
  );
}

/** Takes the place of the Controls tab while modes are being changed. Everything is kept at once. */
export function ModeEditor({ modes, onBack }: { modes: Modes; onBack: () => void }) {
  const [id, setId] = useState(modes.active?.id ?? modes.modes[0]?.id ?? "");
  const mode = modes.modes.find((m) => m.id === id) ?? modes.modes[0];
  const [look, setLook] = useState(false);
  const set = (change: Partial<Mode>) => modes.update(mode.id, change);
  const addApp = async () => {
    const picked = await open({ multiple: true, title: `Open with ${mode.name}` }).catch(() => null);
    const paths = picked === null ? [] : Array.isArray(picked) ? picked : [picked];
    const found = (await Promise.all(paths.map((path) => invoke<Pin>("pin_info", { path }).catch(() => null)))).filter((p): p is Pin => !!p);
    if (found.length) modes.update(mode.id, (m) => ({ apps: [...m.apps, ...found.filter((p) => !m.apps.some((a) => a.path.toLowerCase() === p.path.toLowerCase()))].slice(0, MAX_APPS) }));
  };
  return (
    <div className="flex flex-col gap-2 px-1">
      <div className="flex h-6 items-center gap-2">
        <Round icon="back" label="Back to Controls" size={13} className="size-6 bg-white/8 text-white/70 hover:bg-white/14 hover:text-white" onClick={onBack} />
        <div className="flex-1 text-[13px] font-semibold">Modes</div>
        {modes.modes.length < MAX_MODES && (
          <button onClick={() => (setLook(false), setId(modes.add()))} className="flex h-6 items-center gap-1 rounded-full bg-white px-2.5 text-[11.5px] font-semibold text-black hover:brightness-90"><Icon name="plus" size={12} />New</button>
        )}
      </div>
      {!mode ? <div className="grid h-24 place-items-center text-[12px] text-white/50">No modes. Make one with New.</div> : (
        <>
          <div className="flex gap-1">{modes.modes.map((m) => <Pick key={m.id} mode={m} on={m.id === mode.id} onClick={() => setId(m.id)} />)}</div>
          <div className="flex items-center gap-1.5">
            <button onClick={() => setLook(!look)} aria-expanded={look} aria-label="Icon and colour" className="grid size-8 shrink-0 place-items-center rounded-full text-white" style={{ background: mode.color }}><Icon name={mode.icon} size={15} /></button>
            <input key={mode.id} defaultValue={mode.name} maxLength={14} aria-label="Name" spellCheck={false}
              onChange={(e) => e.target.value.trim() && set({ name: e.target.value.trim() })} onBlur={(e) => !e.target.value.trim() && (e.target.value = mode.name)}
              className="h-8 min-w-0 flex-1 rounded-full bg-white/8 px-3.5 text-[12.5px] font-medium outline-none focus:bg-white/12" />
            <Sure key={`del${mode.id}`} label="Delete this mode" question="Delete it?" onClick={() => void modes.remove(mode.id)} />
          </div>
          {look ? (
            <div className="flex flex-col gap-2 rounded-2xl bg-white/5 p-2.5">
              <div className="flex justify-between">{ICONS.map((i) => (
                <button key={i} onClick={() => set({ icon: i })} aria-label={`Icon: ${i}`} aria-pressed={mode.icon === i} className={`grid size-8 place-items-center rounded-full ${mode.icon === i ? "bg-white text-black" : "text-white/65 hover:bg-white/12 hover:text-white"}`}><Icon name={i} size={16} /></button>
              ))}</div>
              <div className="flex items-center gap-1">{COLORS.map((c, i) => (
                <button key={c} onClick={() => set({ color: c })} aria-label={`Colour ${i + 1}`} aria-pressed={mode.color === c} className="grid size-8 place-items-center rounded-full">
                  <span className="size-5 rounded-full" style={{ background: c, boxShadow: mode.color === c ? "0 0 0 2.5px #121212, 0 0 0 4.5px #fff" : undefined }} />
                </button>
              ))}
                <span className="flex-1" />
                <button onClick={() => setLook(false)} className="h-7 rounded-full bg-white/10 px-3 text-[11.5px] font-medium hover:bg-white/18">Done</button>
              </div>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-1.5">
                <Toggle icon="dnd" label="Do Not Disturb" on={!!mode.dnd} onClick={() => set({ dnd: !mode.dnd })} />
                <Toggle icon="coffee" label="Keep the PC awake" on={!!mode.awake} onClick={() => set({ awake: !mode.awake })} />
                <Toggle icon="pause" label="Pause the music" on={!!mode.pause} onClick={() => set({ pause: !mode.pause })} />
                <Toggle icon="micOff" label="Mute the microphone" on={!!mode.mute} onClick={() => set({ mute: !mode.mute })} />
                <Level icon="volumeLow" label="Volume" value={mode.volume} onChange={(volume) => set({ volume })} />
                <Level icon="sun" label="Brightness" value={mode.brightness} onChange={(brightness) => set({ brightness })} />
              </div>
              <div role="group" aria-label="Timer" className="flex h-9 items-center gap-1 rounded-full bg-white/6 pr-1.5 pl-3">
                <span className="text-white/55"><Icon name="timer" size={14} /></span>
                <span className="ml-1 flex-1 text-[11.5px] font-medium">Start a timer</span>
                {[undefined, ...TIMERS].map((t) => (
                  <button key={t ?? 0} onClick={() => set({ timer: t })} aria-pressed={mode.timer === t} className={`h-6 rounded-full px-2.5 text-[11px] font-medium ${mode.timer === t ? "bg-white text-black" : "text-white/60 hover:bg-white/12 hover:text-white"}`}>{t ? `${t} min` : "No"}</button>
                ))}
              </div>
              <div className="flex h-9 items-center gap-1 rounded-full bg-white/6 pr-1.5 pl-3">
                <span className="text-white/55"><Icon name="external" size={14} /></span>
                <span className="ml-1 min-w-0 flex-1 truncate text-[11.5px] font-medium">Open apps or files</span>
                {mode.apps.map((a) => <AppIcon key={a.path} app={a} onRemove={() => modes.update(mode.id, (m) => ({ apps: m.apps.filter((x) => x.path !== a.path) }))} />)}
                {mode.apps.length < MAX_APPS && <Round icon="plus" label="Add an app or file" size={12} className="size-6 bg-white/10 text-white/80 hover:bg-white/18" onClick={() => void addApp()} />}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
