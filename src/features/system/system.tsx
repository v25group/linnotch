// The System tab: what the PC is doing right now (src-tauri/src/stats.rs). Pick a row and the dial
// shows it, with the part it's about and the apps using it most underneath. Only measured while open.
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { motion } from "motion/react";
import { BLUE, Dial, GREEN, Now, PURPLE, Panel, WARM, YELLOW, type Tone } from "../../components/dial";
import { Icon, type IconName } from "../../components/icons";
import { useTip } from "../../components/tooltip";
import { load, save } from "../../lib/storage";

type Top = { name: string; value: number };
type Reading = {
  cpu: number; ram_used: number; ram_total: number; gpu: number | null; drives: { name: string; used: number; total: number }[];
  battery: { percent: number; plugged: boolean; left: number | null } | null; down: number; up: number; uptime: number; top_cpu: Top[]; top_ram: Top[];
};
type About = { name: string; windows: string; cpu: string; threads: number; gpus: string[] };
type Id = "cpu" | "ram" | "gpu" | "drive" | "battery";
type Row = { id: Id; label: string; short: string; icon: IconName; tone: Tone; percent: number; title: string; detail: string };

const EVERY = 1500;
const KEY = "island.systemRow";
const RED: Tone = ["#ff3b30", "#ff8a80"];

/** 1610612736 -> "1.5 GB". */
const size = (bytes: number) => {
  const gb = bytes / 1024 ** 3;
  if (gb >= 1000) return `${(gb / 1024).toFixed(1)} TB`;
  return gb >= 1 ? `${gb.toFixed(gb < 100 ? 1 : 0)} GB` : `${Math.round(bytes / 1024 ** 2)} MB`;
};
const speed = (bytes: number) => (bytes >= 1024 ** 2 ? `${(bytes / 1024 ** 2).toFixed(1)} MB/s` : `${Math.round(bytes / 1024)} KB/s`);
/** 200000 -> "2 d 7 h". */
const span = (seconds: number) => {
  const [d, h, m] = [Math.floor(seconds / 86400), Math.floor((seconds % 86400) / 3600), Math.floor((seconds % 3600) / 60)];
  return d ? `${d} d ${h} h` : h ? `${h} h ${m} min` : `${m} min`;
};
/** "13th Gen Intel(R) Core(TM) i7-13700H" -> "13th Gen Intel Core i7-13700H", without the clock speed some names end in. */
const plain = (name: string) => name.replace(/\((R|TM|C)\)/gi, "").replace(/\s+(CPU\b|@|\d+-Core Processor|Processor).*$/i, "").replace(/\s+/g, " ").trim();
const tops = (list: Top[], text: (v: number) => string) => list.map((t) => `${t.name} ${text(t.value)}`).join("  ·  ");

function useReading() {
  const [reading, setReading] = useState<Reading | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true, timer = 0;
    // One at a time: the next look waits for this one. The second comes sooner, because the
    // percentages and speeds need two.
    const look = async (n: number) => {
      const r = await invoke<Reading>("system_now").catch(() => null);
      if (!live) return;
      if (r) setReading(r);
      setFailed(!r);
      timer = window.setTimeout(look, n ? EVERY : 350, n + 1);
    };
    look(0);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, []);
  return { reading, failed };
}

function rowsOf(r: Reading, about: About | null): Row[] {
  const [main] = r.drives;
  const used = (100 * r.ram_used) / (r.ram_total || 1);
  const b = r.battery;
  const list: (Row | null)[] = [
    { id: "cpu", label: "Processor", short: "CPU", icon: "cpu", tone: WARM, percent: r.cpu,
      title: about ? [plain(about.cpu), about.threads && `${about.threads} threads`].filter(Boolean).join(" · ") : "Processor", detail: tops(r.top_cpu, (v) => `${Math.round(v)}%`) || "Nothing is using it much" },
    { id: "ram", label: "Memory", short: "Memory", icon: "ram", tone: BLUE, percent: used,
      title: `${size(r.ram_used)} of ${size(r.ram_total)} in use`, detail: tops(r.top_ram, size) },
    r.gpu === null ? null : { id: "gpu", label: "Graphics", short: "GPU", icon: "gpu", tone: PURPLE, percent: r.gpu,
      title: about?.gpus[0] ? plain(about.gpus[0]) : "Graphics", detail: about?.gpus.slice(1).map(plain).join("  ·  ") || (r.gpu < 1 ? "Idle" : "In use") },
    !main ? null : { id: "drive", label: "Storage", short: `Drive ${main.name}`, icon: "drive", tone: YELLOW, percent: (100 * main.used) / main.total,
      title: `${size(main.total - main.used)} free of ${size(main.total)}`,
      detail: r.drives.slice(1).map((d) => `${d.name} ${size(d.total - d.used)} free`).join("  ·  ") || `${size(main.used)} used on ${main.name}` },
    !b ? null : { id: "battery", label: "Battery", short: "Battery", icon: "battery", tone: b.percent <= 20 && !b.plugged ? RED : GREEN, percent: b.percent,
      title: b.plugged ? (b.percent >= 100 ? "Full, plugged in" : "Plugged in") : "On battery", detail: b.left ? `About ${span(b.left)} left` : b.plugged ? "Running on mains power" : "Windows is working out how long it lasts" },
  ];
  return list.filter((x) => x !== null);
}

export function SystemView() {
  const { reading: r, failed } = useReading();
  const [about, setAbout] = useState<About | null>(null);
  const [picked, setPicked] = useState(() => load(KEY));
  useEffect(() => void invoke<About>("system_about").then(setAbout).catch(() => {}), []);
  const rows = r ? rowsOf(r, about) : [];
  const row = rows.find((x) => x.id === picked) ?? rows[0];
  const pick = (id: Id) => (save(KEY, id), setPicked(id));
  return (
    <div className="flex flex-col gap-2.5 px-1">
      <div className="flex h-6 items-center gap-2">
        <div className="text-[13px] font-semibold">System</div>
        <div className="flex min-w-0 flex-1 justify-center"><Now /></div>
        <div className="max-w-40 truncate text-[10.5px] text-white/45">{about?.windows}</div>
      </div>
      <Panel dial={<Dial role="img" turns={Math.min((row?.percent ?? 0) / 100, 1)} time={row ? `${Math.round(row.percent)}%` : "–"} caption={row?.short ?? "System"} tone={row?.tone} live={!!row} />}>
        <div className="flex flex-col gap-0.5">
          {rows.length ? rows.map((x) => <Meter key={x.id} row={x} on={x.id === row?.id} onClick={() => pick(x.id)} />)
            : <div className="text-center text-[11.5px] text-white/40">{failed ? "Couldn't read the system" : "Looking at your PC…"}</div>}
        </div>
      </Panel>
      <div className="flex h-8 items-center gap-3">
        <div className="flex h-full min-w-0 flex-1 flex-col justify-center rounded-2xl bg-white/6 px-3">
          <div className="truncate text-[11px] leading-tight font-medium text-white/85">{row?.title}</div>
          <div className="truncate text-[10px] leading-tight text-white/45">{row?.detail}</div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1 text-[10.5px] leading-none text-white/50 tabular-nums">
          <div className="flex items-center gap-1.5">
            <Small icon="incoming" text={speed(r?.down ?? 0)} tip="Download" />
            <Small icon="upload" text={speed(r?.up ?? 0)} tip="Upload" />
          </div>
          <Small icon="clock" text={`On for ${span(r?.uptime ?? 0)}`} tip={about?.name ? `${about.name}: since Windows started` : "Since Windows started"} />
        </div>
      </div>
    </div>
  );
}

function Small({ icon, text, tip }: { icon: IconName; text: string; tip: string }) {
  return <span {...useTip(tip)} className="flex items-center gap-0.5 whitespace-nowrap"><span className="text-white/35"><Icon name={icon} size={10.5} /></span>{text}</span>;
}

function Meter({ row, on, onClick }: { row: Row; on: boolean; onClick: () => void }) {
  const percent = Math.min(row.percent, 100);
  return (
    <button onClick={onClick} aria-pressed={on} aria-label={`${row.label} ${Math.round(percent)}%`}
      className="relative flex h-6 items-center gap-2 rounded-full px-2 text-left text-[11.5px] transition-colors hover:bg-white/5">
      {on && <motion.span layoutId="system-row" className="absolute inset-0 rounded-full" style={{ background: `color-mix(in srgb, ${row.tone[0]} 22%, transparent)` }} transition={{ type: "spring", stiffness: 500, damping: 36 }} />}
      <span className="relative" style={{ color: row.tone[1] }}><Icon name={row.icon} size={13} /></span>
      <span className={`relative w-16 font-medium ${on ? "text-white" : "text-white/65"}`}>{row.label}</span>
      <span className="relative h-1 flex-1 overflow-hidden rounded-full bg-white/12">
        <span className="block h-full rounded-full transition-[width] duration-500" style={{ width: `${percent}%`, background: `linear-gradient(to right, ${row.tone[0]}, ${row.tone[1]})` }} />
      </span>
      <span className="relative w-8 text-right font-semibold text-white/85 tabular-nums">{Math.round(percent)}%</span>
    </button>
  );
}
