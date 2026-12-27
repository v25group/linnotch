// The Controls tab: volume, brightness, sound output, microphone, keep awake and Do Not Disturb in one
// place (src-tauri/src/controls.rs), and the modes that set several at once (modes.tsx). Ctrl+Alt+M mutes the microphone from anywhere.
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Round } from "../../components/controls";
import { BLUE, Dial, Now, Panel, YELLOW, atText, type Tone } from "../../components/dial";
import { Icon, type IconName } from "../../components/icons";
import { useTip } from "../../components/tooltip";
import { ModeButtons, ModeEditor, type Modes } from "./modes";

type Volume = { percent: number; muted: boolean };
type Output = { id: string; name: string; on: boolean };
type Controls = { volume: Volume | null; brightness: number | null; mic_muted: boolean | null; outputs: Output[] };

const EVERY = 1500;
const GREY: Tone = ["#6b6b70", "#b8b8be"];

/** Keeping the PC awake: until when (0 is until it's turned off), or null. */
export function useAwake() {
  const [until, setUntil] = useState<number | null>(null);
  useEffect(() => void invoke<number | null>("awake_now").then(setUntil).catch(() => {}), []);
  useEffect(() => {
    if (!until) return;
    const id = setTimeout(() => setUntil(null), Math.max(0, until - Date.now()));
    return () => clearTimeout(id);
  }, [until]);
  const set = useCallback((minutes: number | null) => invoke<number | null>("awake_set", { minutes }).then(setUntil), []);
  return { until, set };
}
export type Awake = ReturnType<typeof useAwake>;

/** A value being dragged: shown at once, sent one at a time with the latest always last. */
function useLevel(actual: number, send: (v: number) => Promise<unknown>, onError: (e: string) => void) {
  const [mine, setMine] = useState<number | null>(null);
  const next = useRef<number | null>(null), busy = useRef(false), settle = useRef(0);
  useEffect(() => () => clearTimeout(settle.current), []);
  const pump = async () => {
    if (busy.current) return;
    busy.current = true;
    while (next.current !== null) {
      const v = next.current;
      next.current = null;
      await send(v).catch((e) => onError(String(e)));
    }
    busy.current = false;
    // Windows reports the new value a moment later; until then, what was asked for.
    clearTimeout(settle.current);
    settle.current = window.setTimeout(() => setMine(null), 700);
  };
  const set = (v: number) => {
    clearTimeout(settle.current);
    const value = Math.min(100, Math.max(0, Math.round(v)));
    next.current = value;
    setMine(value);
    void pump();
  };
  return [mine ?? actual, set] as const;
}

function Slider({ label, icon, value, tone, onChange, button }: {
  label: string; icon: IconName; value: number; tone: Tone; onChange: (v: number) => void; button?: { label: string; onClick: () => void };
}) {
  const tip = useTip(button?.label);
  return (
    <div className="relative h-8 overflow-hidden rounded-full bg-white/10 has-focus-visible:ring-2 has-focus-visible:ring-white/50" onWheel={(e) => onChange(value + (e.deltaY < 0 ? 4 : -4))}>
      <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: `calc(2rem + (100% - 2rem) * ${value / 100})`, background: `linear-gradient(to right, ${tone[0]}, color-mix(in srgb, ${tone[1]} 55%, ${tone[0]}))` }} />
      <span className="absolute inset-y-0 right-3 grid place-items-center text-[11.5px] font-semibold tabular-nums" style={{ textShadow: "0 0 4px rgb(0 0 0 / 0.55)" }}>{value}%</span>
      <input type="range" min={0} max={100} value={value} aria-label={label} onChange={(e) => onChange(Number(e.target.value))}
        className="absolute inset-0 size-full cursor-pointer opacity-0" />
      {button ? (
        <button onClick={button.onClick} aria-label={button.label} {...tip} className="absolute inset-y-0 left-0 grid w-8 place-items-center rounded-full text-white hover:bg-black/15"><Icon name={icon} size={15} /></button>
      ) : <span className="pointer-events-none absolute inset-y-0 left-0 grid w-8 place-items-center text-white"><Icon name={icon} size={15} /></span>}
    </div>
  );
}

function Tile({ icon, label, state, on, color, disabled, onClick }: {
  icon: IconName; label: string; state: string; on: boolean; color: string; disabled?: boolean; onClick: () => void;
}) {
  return (
    <button onClick={onClick} disabled={disabled} aria-pressed={on} aria-label={`${label}: ${state}`}
      className="flex h-13 min-w-0 items-center gap-1.5 rounded-2xl bg-white/6 px-1.5 text-left transition-colors hover:bg-white/10 active:scale-[0.98] disabled:opacity-40">
      <span className="grid size-7.5 shrink-0 place-items-center rounded-full transition-colors" style={{ background: on ? color : "rgb(255 255 255 / 0.1)" }}><Icon name={icon} size={15} /></span>
      <span className="min-w-0">
        <span className="block truncate text-[11px] font-semibold tracking-tight">{label}</span>
        <span className="block truncate text-[10.5px] text-white/50">{state}</span>
      </span>
    </button>
  );
}

/** "Speakers (Realtek(R) Audio)" -> "Speakers", "Realtek Audio". */
export function deviceName(name: string) {
  const plain = name.replace(/\((R|TM|C)\)/gi, "").trim();
  const at = plain.indexOf(" (");
  return at > 0 && plain.endsWith(")") ? [plain.slice(0, at), plain.slice(at + 2, -1)] : [plain, ""];
}
const deviceIcon = (name: string): IconName => (/head(phone|set)|ear|buds|pods|hands-free/i.test(name) ? "headphones" : /hdmi|display|monitor|\btv\b/i.test(name) ? "screen" : "speaker");

const LENGTHS = [{ label: "30 min", minutes: 30 }, { label: "1 hour", minutes: 60 }, { label: "2 hours", minutes: 120 }, { label: "Until I turn it off", minutes: 0 }];

/** Restart and shut down, at the right of the header. Both ask first; Cancel takes the place of the
    buttons, so a double click can't answer for you. */
function Power({ onError }: { onError: (e: string) => void }) {
  const [asking, setAsking] = useState<"restart" | "shutdown" | null>(null);
  useEffect(() => {
    if (!asking) return;
    const id = setTimeout(() => setAsking(null), 5000);
    return () => clearTimeout(id);
  }, [asking]);
  const quiet = "size-6 bg-white/8 text-white/60 hover:bg-white/14 hover:text-white";
  return asking ? (
    <div className="flex items-center gap-1">
      <button onClick={() => (setAsking(null), invoke("power", { action: asking }).catch((e) => onError(String(e))))}
        className="h-6 rounded-full bg-[#ff453a] px-2.5 text-[11px] font-semibold text-white hover:brightness-110">{asking === "restart" ? "Restart now" : "Shut down now"}</button>
      <button onClick={() => setAsking(null)} className="h-6 w-14 rounded-full bg-white/8 text-[11px] font-medium text-white/70 hover:bg-white/14 hover:text-white">Cancel</button>
    </div>
  ) : (
    <div className="flex items-center gap-1">
      <Round icon="reset" label="Restart" size={12.5} className={quiet} onClick={() => setAsking("restart")} />
      <Round icon="power" label="Shut down" size={12.5} className={quiet} onClick={() => setAsking("shutdown")} />
    </div>
  );
}

export function ControlsView({ modes, ...rest }: { awake: Awake; dnd: boolean; onDnd: () => void; micUsers: string[]; modes: Modes }) {
  const [editing, setEditing] = useState(false);
  return editing ? <ModeEditor modes={modes} onBack={() => setEditing(false)} /> : <Panels modes={modes} {...rest} onEdit={() => setEditing(true)} />;
}

function Panels({ awake, dnd, onDnd, micUsers, modes, onEdit }: { awake: Awake; dnd: boolean; onDnd: () => void; micUsers: string[]; modes: Modes; onEdit: () => void }) {
  const [now, setNow] = useState<Controls | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<"outputs" | "awake" | null>(null);
  const [touched, setTouched] = useState<"sound" | "screen">("sound");
  const refresh = useCallback(() => invoke<Controls>("controls_now").then(setNow, (e) => setError(String(e))), []);
  useEffect(() => {
    void refresh();
    // Volume and brightness come at once; the devices are looked at now and then.
    const id = setInterval(refresh, EVERY);
    const offs = [
      listen<Volume>("volume", (e) => setNow((c) => c && { ...c, volume: e.payload })),
      listen<number>("brightness", (e) => setNow((c) => c && { ...c, brightness: e.payload })),
    ];
    return () => {
      clearInterval(id);
      offs.forEach((off) => void off.then((f) => f()));
    };
  }, [refresh]);
  useEffect(() => {
    if (!error) return;
    const id = setTimeout(() => setError(null), 4000);
    return () => clearTimeout(id);
  }, [error]);

  const [volume, setVolume] = useLevel(now?.volume?.percent ?? 0, (percent) => invoke("volume_set", { percent }), setError);
  const [light, setLight] = useLevel(now?.brightness ?? 0, (percent) => invoke("brightness_set", { percent }), setError);
  const muted = !!now?.volume?.muted;
  const run = (command: string, args: Record<string, unknown>) => invoke(command, args).then(refresh, (e) => setError(String(e)));
  const screen = touched === "screen" && now?.brightness != null;
  const output = now?.outputs.find((o) => o.on);
  const [device, maker] = output ? deviceName(output.name) : ["", ""];
  const many = (now?.outputs.length ?? 0) > 1;
  const mic = now?.mic_muted ?? null;

  return (
    <div className="flex flex-col gap-2.5 px-1">
      <div className="flex h-6 items-center gap-2">
        <div className="text-[13px] font-semibold">Controls</div>
        <div role="status" className="flex min-w-0 flex-1 justify-center">{error ?? modes.problem ? <span className="truncate text-[11px] text-[#ff8a80]">{error ?? modes.problem}</span> : <Now />}</div>
        <Round icon="edit" label="Change the modes" size={12.5} className="size-6 bg-white/8 text-white/60 hover:bg-white/14 hover:text-white" onClick={onEdit} />
        <Power onError={setError} />
      </div>
      <Panel dial={
        <Dial role="img" turns={(screen ? light : muted ? 0 : volume) / 100} time={now && (screen || now.volume) ? `${screen ? light : volume}%` : "–"} caption={screen ? "Brightness" : muted ? "Muted" : "Volume"}
          tone={screen ? YELLOW : muted ? GREY : BLUE} live={!!now} />}>
        {now && !now.volume ? <div className="text-center text-[11.5px] text-white/45">No sound output is connected.</div> : (
          <Slider label="Volume" icon={muted || !volume ? "volumeOff" : volume < 50 ? "volumeLow" : "volumeHigh"} value={volume} tone={muted ? GREY : BLUE}
            onChange={(v) => (setTouched("sound"), setVolume(v))} button={{ label: muted ? "Unmute" : "Mute", onClick: () => (setTouched("sound"), run("volume_mute", { on: !muted })) }} />
        )}
        {now?.brightness != null && <Slider label="Brightness" icon="sun" value={light} tone={YELLOW} onChange={(v) => (setTouched("screen"), setLight(v))} />}
        {output && <button onClick={() => setOpen(open === "outputs" ? null : "outputs")} disabled={!many} aria-expanded={open === "outputs"} aria-label={`Sound output: ${device}`}
          className="flex h-8 items-center gap-2 rounded-full bg-white/6 pr-3 pl-2 text-left enabled:hover:bg-white/10">
          <span className="text-white/60"><Icon name={deviceIcon(output?.name ?? "")} size={15} /></span>
          <span className="min-w-0 flex-1 truncate text-[11.5px]"><span className="font-medium">{device}</span> <span className="text-white/45">{maker}</span></span>
          {many && <span className="text-[10.5px] font-medium text-white/60">{open === "outputs" ? "Close" : "Change"}</span>}
        </button>}
      </Panel>
      {open === "outputs" ? (
        <div className="no-scrollbar flex max-h-26 flex-col gap-1 overflow-y-auto">
          {now?.outputs.map((o) => {
            const [name, by] = deviceName(o.name);
            return (
              <button key={o.id} aria-pressed={o.on} onClick={() => (setOpen(null), !o.on && run("output_set", { id: o.id }))}
                className={`flex h-8 shrink-0 items-center gap-2 rounded-full px-2.5 text-left text-[11.5px] ${o.on ? "bg-[#2f7df6]/30" : "bg-white/6 hover:bg-white/10"}`}>
                <Icon name={deviceIcon(o.name)} size={14} />
                <span className="min-w-0 flex-1 truncate"><span className="font-medium">{name}</span> <span className="text-white/45">{by}</span></span>
                {o.on && <Icon name="check" size={13} />}
              </button>
            );
          })}
        </div>
      ) : open === "awake" ? (
        <div className="flex h-13 items-center gap-1.5">
          <span className="flex-1 truncate pl-1 text-[11.5px] text-white/60">Stay on for</span>
          {LENGTHS.map((l) => (
            <button key={l.minutes} onClick={() => (setOpen(null), awake.set(l.minutes).catch((e) => setError(String(e))))}
              className="h-8 shrink-0 rounded-full bg-white/10 px-2.5 text-[11.5px] font-medium hover:bg-white/18">{l.label}</button>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-1.5">
          <Tile icon={mic ? "micOff" : "mic"} label="Microphone" on={mic === true} color="#ff453a" disabled={mic === null}
            state={mic === null ? "Not connected" : mic ? "Muted" : micUsers[0] ? `${micUsers[0]} uses it` : "On"} onClick={() => run("mic_mute", { on: !mic })} />
          <Tile icon="coffee" label="Keep awake" on={awake.until !== null} color="#e8930c"
            state={awake.until === null ? "Off" : awake.until ? `Until ${atText(awake.until)}` : "On"}
            onClick={() => (awake.until === null ? setOpen("awake") : awake.set(null).catch((e) => setError(String(e))))} />
          <Tile icon="dnd" label="Do Not Disturb" on={dnd} color="#5e5ce6" state={dnd ? "On" : "Off"} onClick={onDnd} />
        </div>
      )}
      {open !== "outputs" && modes.modes.length > 0 && <ModeButtons modes={modes} />}
    </div>
  );
}
