// Everything the island shows without being opened: battery, volume, brightness, mic/camera use,
// Bluetooth devices, the next calendar event, notifications, and the timer/stopwatch.
// Rust (src-tauri/src/system.rs, platform.rs) sends the readings as events.
import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { AnimatePresence, motion } from "motion/react";
import { Icon, type IconName } from "../components/icons";
import type { DevFlash } from "../features/developer/dev";
import { ToolChip, type Tools } from "../features/timer/timer";
import { appOf, useNotes, type Note, type StoredNote } from "../features/notifications/store";
import { isMuted } from "../features/notifications/mute";
import { Kit, type Mood } from "./kit";

export type Battery = { percent: number; plugged: boolean };
type Volume = { percent: number; muted: boolean };
type Privacy = { mic: string[]; camera: string[] };
type Device = { name: string; battery: number | null };
type CalEvent = { title: string; start: number; location: string };

/** A short-lived view that opens the notch for a moment, e.g. after the volume changes. */
/** A screen tool: copying text from any part of the screen, or a colour. */
export type Tool = "text" | "colour";

export type Flash =
  | { kind: "power"; battery: Battery; low: boolean }
  | { kind: "volume"; volume: Volume }
  | { kind: "brightness"; percent: number }
  | { kind: "bluetooth"; device: Device; connected: boolean }
  | { kind: "mic"; muted: boolean; error?: string } // the microphone shortcut
  | { kind: "privacy"; what: "mic" | "camera"; app: string }
  | { kind: "notification"; note: StoredNote; more: number } // drawn by src/features/notifications/notifications.tsx
  | { kind: "event"; event: CalEvent }
  | { kind: "timer"; title: string; subtitle: string; alarm?: boolean; cheer?: boolean } // a timer, Pomodoro phase or alarm ended (src/features/timer/timer.tsx)
  | { kind: "focus"; app: string } // a focus session minimised an app; drawn by src/features/timer/timer.tsx
  | { kind: "mode"; name: string; icon: IconName; color: string; on: boolean } // src/features/controls/modes.tsx
  | { kind: "track" } // drawn by src/features/music/media.tsx
  | { kind: "opened"; app: string; error?: string }
  | { kind: "screenshot"; path: string; at: number } // drawn by src/features/screenshots/shelf.tsx
  | { kind: "grab"; what: Tool; text: string; error?: string | null } // the screen tools (src/features/screenshots/grab.tsx)
  | { kind: "download"; path: string; name: string; size: number } // drawn by src/features/downloads/downloads.tsx
  | { kind: "dev"; dev: DevFlash } // drawn by src/features/developer/dev.tsx
  | { kind: "update"; version: string }; // drawn by src/features/settings/settings.tsx

const FLASH_MS: Record<Flash["kind"], number> = {
  power: 2600, volume: 1500, brightness: 1500, bluetooth: 3000, privacy: 3000, mic: 1800, mode: 2200, notification: 5000, event: 6000, timer: 8000, focus: 3000, track: 3000, opened: 2200, screenshot: 5000, grab: 3200, download: 5000, dev: 6000, update: 6000,
};

/** Long enough to read: a longer message stays longer, a one-time code longest. */
const flashMs = (f: Flash) => (f.kind !== "notification" ? FLASH_MS[f.kind]
  : f.note.code ? 10_000 : Math.min(FLASH_MS.notification + Math.max(0, f.note.body.length - 40) * 40, 9000));
/** Quick ones that only borrow the notch from a notification: it comes back after them. */
const BRIEF: Flash["kind"][] = ["volume", "brightness", "track", "power", "mic", "mode"];

export const COLOR = {
  charge: "#4fd18b", low: "#ff6b6b", mic: "#ff9f0a", camera: "#30d158", tool: "#ffb340",
  event: "#bf8bff", bluetooth: "#5ab8ff", brightness: "#ffd60a", white: "#ffffff",
};

export const batteryColor = (b: Battery) => (b.plugged ? COLOR.charge : b.percent <= 20 ? COLOR.low : COLOR.white);

export function flashColor(f: Flash) {
  switch (f.kind) {
    case "power": return f.low ? COLOR.low : batteryColor(f.battery);
    case "brightness": return COLOR.brightness;
    case "bluetooth": return COLOR.bluetooth;
    case "privacy": return COLOR[f.what];
    case "mic": return f.muted || f.error ? COLOR.low : COLOR.charge;
    case "event": return COLOR.event;
    case "mode": return f.on ? `color-mix(in srgb, ${f.color} 70%, white)` : "#a1a1aa";
    case "timer": case "focus": return COLOR.tool;
    case "dev": return f.dev.color;
    case "update": return COLOR.charge;
    default: return COLOR.white;
  }
}

/** "just now", "5 min ago", "2 h ago", "yesterday", then the date. */
export function ago(at: number, now = Date.now()) {
  const min = Math.floor((now - at) / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ago`;
  return h < 48 ? "yesterday" : new Date(at).toLocaleDateString([], { day: "numeric", month: "short" });
}

/** Date.now(), refreshed every `ms` while `ms` isn't null. */
export function useNow(ms: number | null) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (ms === null) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

export function useSystem() {
  const [battery, setBattery] = useState<Battery | null>(null);
  const [privacy, setPrivacy] = useState<Privacy>({ mic: [], camera: [] });
  const [event, setEvent] = useState<CalEvent | null>(null);
  const [flash, setFlash] = useState<Flash | null>(null);
  const notes = useNotes();
  const timeout = useRef<number | undefined>(undefined);
  // What's up now and until when, and the notification it interrupted.
  const popup = useRef<{ now: { f: Flash; ends: number } | null; waiting: { f: Flash; left: number } | null }>({ now: null, waiting: null });
  const show = useCallback((f: Flash) => {
    clearTimeout(timeout.current);
    const { now, waiting } = popup.current;
    if (BRIEF.includes(f.kind)) {
      if (now?.f.kind === "notification") popup.current.waiting = { f: now.f, left: now.ends - Date.now() };
    } else if (waiting) popup.current.waiting = null;
    const up = (f: Flash, ms: number) => {
      popup.current.now = { f, ends: Date.now() + ms };
      setFlash(f);
      timeout.current = setTimeout(() => {
        const back = popup.current.waiting;
        popup.current = { now: null, waiting: null };
        if (back && back.left > 0) up(back.f, Math.max(back.left, 2000));
        else setFlash(null);
      }, ms);
    };
    up(f, flashMs(f));
  }, []);
  /** Takes a pop-up away: it has been read, so it doesn't come back or count any more. */
  const endFlash = useCallback(() => {
    clearTimeout(timeout.current);
    popup.current = { now: null, waiting: null };
    setFlash(null);
  }, []);
  /** Pops up a notification. If another is still up (or waiting), that one is counted. */
  const notify = useCallback((note: StoredNote) => {
    const { now, waiting } = popup.current;
    const before = now?.f.kind === "notification" ? now.f : waiting?.f;
    show({ kind: "notification", note, more: before?.kind === "notification" ? before.more + 1 : 0 });
  }, [show]);

  // Until when volume and brightness don't pop up: a mode is changing them.
  const quiet = useRef(0);
  const hush = useCallback(() => void (quiet.current = Date.now() + 3000), []);

  // The previous reading of each kind. The first reading is only a baseline and never flashes.
  const last = useRef<{ battery?: Battery; volume?: Volume; brightness?: number; privacy?: Privacy; devices?: Device[] }>({});

  const { add: addNote } = notes;
  useEffect(() => {
    const on = <T,>(name: string, f: (value: T) => void) => listen<T>(name, (e) => f(e.payload));
    const unlisten = [
      on<Battery | null>("battery", (b) => {
        setBattery(b);
        const prev = last.current.battery;
        if (!b) return;
        last.current.battery = b;
        if (!prev) return;
        if (prev.plugged !== b.plugged) show({ kind: "power", battery: b, low: false });
        else if (!b.plugged && [20, 10, 5].some((t) => prev.percent > t && b.percent <= t)) show({ kind: "power", battery: b, low: true });
      }),
      on<Volume>("volume", (v) => {
        const prev = last.current.volume;
        last.current.volume = v;
        if (prev && (prev.percent !== v.percent || prev.muted !== v.muted) && Date.now() > quiet.current) show({ kind: "volume", volume: v });
      }),
      on<number>("brightness", (percent) => {
        const prev = last.current.brightness;
        last.current.brightness = percent;
        if (prev !== undefined && prev !== percent && Date.now() > quiet.current) show({ kind: "brightness", percent });
      }),
      on<Privacy>("privacy", (p) => {
        setPrivacy(p);
        const prev = last.current.privacy;
        last.current.privacy = p;
        if (!prev) return;
        const started = (["camera", "mic"] as const).flatMap((what) => p[what].filter((app) => !prev[what].includes(app)).map((app) => ({ what, app })));
        if (started[0]) show({ kind: "privacy", ...started[0] });
      }),
      on<Device[]>("bluetooth", (d) => {
        const prev = last.current.devices;
        last.current.devices = d;
        if (!prev) return;
        const added = d.find((x) => !prev.some((p) => p.name === x.name));
        const removed = prev.find((p) => !d.some((x) => x.name === p.name));
        if (added) show({ kind: "bluetooth", device: added, connected: true });
        else if (removed) show({ kind: "bluetooth", device: removed, connected: false });
      }),
      on<CalEvent | null>("event", setEvent),
      on<Note>("notification", (note) => {
        const stored = addNote(note);
        if (!isMuted(appOf(note))) notify(stored);
      }),
    ];
    return () => unlisten.forEach((p) => p.then((off) => off()));
  }, [show, notify, addNote]);

  // A heads-up once per event, 5 minutes before it starts.
  const now = useNow(event ? 15_000 : null);
  const warned = useRef("");
  useEffect(() => {
    if (!event) return;
    const left = event.start - Date.now();
    const key = event.title + event.start;
    if (left > 0 && left <= 5 * 60_000 && warned.current !== key) {
      warned.current = key;
      show({ kind: "event", event });
    }
  }, [event, now, show]);

  return { battery, privacy, event, flash, show, endFlash, hush, notes };
}

let audio: AudioContext | null = null;

/** When a timer or alarm ends: three rounds of a rising two-note beep, about 2 s, loud enough to
    hear over music. */
export async function chime() {
  audio ??= new AudioContext();
  // Without a recent click WebView2 can hand out a suspended context (autoplay rules), which plays
  // silence; tauri.conf.json lifts that rule too.
  await audio.resume().catch(() => {});
  const ctx = audio;
  const t0 = ctx.currentTime + 0.05;
  for (let round = 0; round < 3; round++) {
    for (const [at, hz] of [[0, 880], [0.16, 1320]]) {
      const start = t0 + round * 0.7 + at;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.value = hz;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.5, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.15);
      osc.connect(gain).connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.16);
    }
  }
}

/** m:ss, or h:mm:ss from an hour up. A countdown rounds up so it reads 0:01 until it's done. */
export function clockText(ms: number, countdown = false) {
  const s = countdown ? Math.ceil(ms / 1000) : Math.floor(ms / 1000);
  const [h, m, sec] = [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60];
  const pad = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

function untilText(start: number, now = Date.now()) {
  const min = Math.round((start - now) / 60_000);
  if (min < 1) return "now";
  return min < 60 ? `in ${min} min` : `in ${Math.floor(min / 60)} h ${min % 60} min`;
}

/** A battery outline whose fill follows the level, with a bolt while plugged in. */
export function BatteryGauge({ battery, width = 24, height = 12 }: { battery: Battery; width?: number; height?: number }) {
  const color = batteryColor(battery);
  return (
    <div className="flex items-center" style={{ width, height }}>
      <div className="relative h-full flex-1 rounded-sm p-0.5" style={{ boxShadow: "inset 0 0 0 1px rgb(255 255 255 / 0.35)" }}>
        <motion.div className="h-full rounded-xs" style={{ background: color }} initial={false}
          animate={{ width: `${Math.max(battery.percent, 4)}%` }} transition={{ type: "spring", stiffness: 120, damping: 20 }} />
        <AnimatePresence>
          {battery.plugged && (
            <motion.div key="bolt" className="absolute inset-0 grid place-items-center text-black"
              initial={{ scale: 0, rotate: -30 }} animate={{ scale: 1, rotate: 0 }} exit={{ scale: 0 }}
              transition={{ type: "spring", stiffness: 500, damping: 18 }}>
              <Icon name="bolt" size={height - 2} />
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <div className="ml-px h-1/3 w-0.5 rounded-r-full bg-white/35" />
    </div>
  );
}

export function Ring({ progress, color, size = 16 }: { progress: number; color: string; size?: number }) {
  const r = (size - 3) / 2;
  const c = 2 * Math.PI * r;
  return (
    <svg width={size} height={size} className="shrink-0 -rotate-90">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgb(255 255 255 / 0.15)" strokeWidth={2.5} />
      <motion.circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={2.5} strokeLinecap="round"
        strokeDasharray={c} initial={false} animate={{ strokeDashoffset: c * (1 - Math.min(Math.max(progress, 0), 1)) }} />
    </svg>
  );
}

function Bar({ percent, color }: { percent: number; color: string }) {
  return (
    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/15">
      <motion.div className="h-full rounded-full" style={{ background: color }} initial={false}
        animate={{ width: `${percent}%` }} transition={{ type: "spring", stiffness: 400, damping: 35 }} />
    </div>
  );
}

function Dot({ color }: { color: string }) {
  return (
    <motion.span className="size-1.5 rounded-full" style={{ background: color, boxShadow: `0 0 6px ${color}` }}
      initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} />
  );
}

const pop = { initial: { opacity: 0, scale: 0.6 }, animate: { opacity: 1, scale: 1 }, exit: { opacity: 0, scale: 0.6 } };

/** What Kit shows: asleep late at night when nothing's going on, worried on a low battery. */
export function faceOf(mood: Mood, battery: Battery | null, now: number): Mood {
  const h = new Date(now).getHours();
  if (mood === "idle" && (h >= 23 || h < 6)) return "sleep";
  return battery && !battery.plugged && battery.percent <= 20 ? "worried" : mood;
}

/** The resting notch: Kit, plus a small chip only for what's going on right now (music bars, a
    timer, a conversion, a task, an event within the hour). Battery only when low or charging; the
    mic/camera dots always, since they're a privacy signal. Its width follows the content. */
export function Collapsed({ ref, mood, accent, battery, privacy, event, tools, conversion, bars, dev, modeChip }: {
  ref?: React.Ref<HTMLDivElement>;
  /** What Kit shows; "idle" turns sleepy at night. */
  mood: Mood;
  /** The song's colour, for Kit's headphones. */
  accent?: string;
  battery: Battery | null; privacy: Privacy; event: CalEvent | null; tools: Tools;
  conversion: { progress: number | null; color: string } | null;
  /** Level bars while music plays. */
  bars?: React.ReactNode;
  /** A running `notch` task or an agent waiting for you (src/features/developer/dev.tsx). */
  dev?: React.ReactNode;
  /** The mode that's on (src/features/controls/modes.tsx). */
  modeChip?: React.ReactNode;
}) {
  const now = useNow(60_000);
  const soon = event && event.start - now <= 60 * 60_000 ? event : null;
  const charging = !!battery?.plugged && battery.percent < 100;
  const low = !!battery && !battery.plugged && battery.percent <= 20;
  return (
    <div ref={ref} className="mx-auto flex h-8.5 w-max min-w-22 items-center justify-center gap-2.5 px-3.5 text-[12.5px] font-medium whitespace-nowrap tabular-nums">
      <Kit mood={faceOf(mood, battery, now)} accent={accent} />
      {modeChip}
      {bars}
      <ToolChip tools={tools} />
      <AnimatePresence>
        {conversion && (
          <motion.span key="conversion" {...pop} className="flex items-center gap-1.5" style={{ color: conversion.color }}>
            <Ring progress={conversion.progress ?? 0} color={conversion.color} size={14} />
            {conversion.progress === null ? "…" : `${Math.round(conversion.progress * 100)}%`}
          </motion.span>
        )}
      </AnimatePresence>
      {dev}
      <AnimatePresence>
        {(privacy.camera.length > 0 || privacy.mic.length > 0) && (
          <motion.span key="privacy" {...pop} className="flex items-center gap-1">
            {privacy.camera.length > 0 && <Dot color={COLOR.camera} />}
            {privacy.mic.length > 0 && <Dot color={COLOR.mic} />}
          </motion.span>
        )}
        {soon && (
          <motion.span key="event" {...pop} className="flex items-center gap-1.5" style={{ color: COLOR.event }}>
            <Icon name="calendar" size={14} />
            {untilText(soon.start, now)}
          </motion.span>
        )}
        {battery && (charging || low) && (
          <motion.span key="battery" {...pop} className="flex items-center gap-1.5">
            <BatteryGauge battery={battery} />
            <span style={{ color: batteryColor(battery) }}>{battery.percent}%</span>
          </motion.span>
        )}
      </AnimatePresence>
    </div>
  );
}

function FlashTile({ icon, color, pulse }: { icon: IconName; color: string; pulse?: boolean }) {
  return (
    <motion.div className="grid size-9 shrink-0 place-items-center" style={{ color }}
      initial={pulse ? false : { scale: 0.4, opacity: 0 }}
      animate={pulse ? { scale: [1, 1.12, 1] } : { scale: [0.4, 1.15, 1], opacity: 1 }}
      transition={pulse ? { repeat: Infinity, duration: 1 } : { duration: 0.45 }}>
      <Icon name={icon} size={24} />
    </motion.div>
  );
}

/** A pop-up: centred like the download one (icon beside the title, the detail under it), or, with
    `right` (battery and Bluetooth levels), a row with that value on the right. `pulse` wiggles the icon. */
export function FlashRow({ icon, color, title, subtitle, right, pulse }: {
  icon: IconName; color: string; title: string; subtitle?: string; right?: React.ReactNode; pulse?: boolean;
}) {
  if (!right) return (
    <div className="flex h-15 flex-col items-center justify-center gap-0.5 px-5 text-center">
      <div className="flex max-w-full items-center gap-1.5 text-[13.5px] font-semibold">
        <motion.span className="grid shrink-0 place-items-center" style={{ color }}
          initial={{ scale: 0.4, opacity: 0 }}
          animate={pulse ? { scale: 1, opacity: 1, rotate: [0, -14, 14, -10, 10, 0] } : { scale: 1, opacity: 1 }}
          transition={pulse ? { rotate: { repeat: Infinity, duration: 0.9, repeatDelay: 0.7 }, default: { type: "spring", stiffness: 400, damping: 18 } } : { type: "spring", stiffness: 400, damping: 18 }}>
          <Icon name={icon} size={16} />
        </motion.span>
        <span className="truncate">{title}</span>
      </div>
      {subtitle && <div className="max-w-full truncate text-[11.5px] text-white/55">{subtitle}</div>}
    </div>
  );
  return (
    <div className="flex h-14 items-center gap-3 px-3.5">
      <FlashTile icon={icon} color={color} pulse={pulse} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[14px] font-medium">{title}</div>
        {subtitle && <div className="truncate text-[12px] text-white/55">{subtitle}</div>}
      </div>
      {right}
    </div>
  );
}

/** A finished focus session: Kit celebrates beside the title. */
function CheerRow({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div className="flex h-15 items-center justify-center gap-3.5 px-5">
      <Kit mood="happy" size={28} />
      <div className="min-w-0">
        <div className="truncate text-[13.5px] font-semibold">{title}</div>
        <div className="truncate text-[11.5px] text-white/55">{subtitle}</div>
      </div>
    </div>
  );
}

export function FlashView({ flash }: { flash: Flash }) {
  const color = flashColor(flash);
  switch (flash.kind) {
    case "power": {
      const b = flash.battery;
      return (
        <FlashRow icon={flash.low ? "batteryLow" : "bolt"} color={color} pulse={flash.low}
          title={flash.low ? "Low battery" : b.plugged ? "Charging" : "On battery"}
          subtitle={flash.low ? "Plug in your charger" : undefined}
          right={
            <div className="flex items-center gap-2.5 pr-1.5">
              <span className="text-[20px] font-semibold tabular-nums" style={{ color }}>{b.percent}%</span>
              <BatteryGauge battery={b} width={38} height={18} />
            </div>
          } />
      );
    }
    case "volume":
    case "brightness": {
      const percent = flash.kind === "volume" ? (flash.volume.muted ? 0 : flash.volume.percent) : flash.percent;
      const icon: IconName = flash.kind === "brightness" ? "sun" : percent === 0 ? "volumeOff" : percent < 50 ? "volumeLow" : "volumeHigh";
      return (
        <div className="flex h-10 items-center gap-3 px-4">
          <span style={{ color }}><Icon name={icon} size={18} /></span>
          <Bar percent={percent} color={color} />
          <span className="w-10 text-right text-[13px] font-semibold tabular-nums">
            {flash.kind === "volume" && flash.volume.muted ? "Muted" : percent}
          </span>
        </div>
      );
    }
    case "bluetooth":
      return (
        <FlashRow icon="headphones" color={flash.connected ? color : "#a1a1aa"} title={flash.device.name}
          subtitle={flash.connected ? "Connected" : "Disconnected"}
          right={flash.connected && flash.device.battery !== null && (
            <span className="pr-1.5 text-[18px] font-semibold tabular-nums" style={{ color }}>{flash.device.battery}%</span>
          )} />
      );
    case "mic":
      return <FlashRow icon={flash.muted ? "micOff" : "mic"} color={color} title={flash.error ? "Microphone not changed" : flash.muted ? "Microphone muted" : "Microphone on"}
        subtitle={flash.error ?? (flash.muted ? "No app can hear you" : "Apps can hear you")} />;
    case "grab": {
      const icon: IconName = flash.what === "text" ? "scanText" : "picker";
      if (flash.error) return <FlashRow icon="alert" color={COLOR.low} title={flash.what === "text" ? "Couldn't copy the text" : "Couldn't pick a colour"} subtitle={flash.error} />;
      if (!flash.text.trim()) return <FlashRow icon={icon} color={COLOR.white} title="No text found there" subtitle="Nothing was copied" />;
      if (flash.what === "text") return <FlashRow icon={icon} color={COLOR.charge} title="Text copied" subtitle={flash.text.slice(0, 200).replace(/\s+/g, " ")} />;
      return <FlashRow icon={icon} color={COLOR.white} title={flash.text} subtitle="Colour copied"
        right={<span className="mr-1.5 h-8 w-12 rounded-xl ring-1 ring-white/30" style={{ background: flash.text }} />} />;
    }
    case "mode":
      return <FlashRow icon={flash.icon} color={color} title={`${flash.name} is ${flash.on ? "on" : "off"}`} subtitle={flash.on ? undefined : "Things are back as they were"} />;
    case "privacy":
      return <FlashRow icon={flash.what} color={color} title={flash.app} subtitle={`is using your ${flash.what === "mic" ? "microphone" : "camera"}`} />;
    case "event":
      return (
        <FlashRow icon="calendar" color={color} title={flash.event.title}
          subtitle={[untilText(flash.event.start), flash.event.location].filter(Boolean).join(" · ")} />
      );
    case "timer":
      return flash.cheer ? <CheerRow title={flash.title} subtitle={flash.subtitle} /> : <FlashRow icon={flash.alarm ? "bell" : "timer"} color={color} pulse title={flash.title} subtitle={flash.subtitle} />;
    case "notification":
    case "track":
    case "screenshot":
    case "download":
    case "dev":
    case "update":
      return null;
    case "opened":
      return flash.error
        ? <FlashRow icon="alert" color={COLOR.low} title={`Couldn't open in ${flash.app}`} subtitle={flash.error} />
        : <FlashRow icon="check" color={COLOR.charge} title={`Opened in ${flash.app}`} />;
  }
}
