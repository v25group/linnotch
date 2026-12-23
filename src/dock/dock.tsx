// The desktop dock (src-tauri/src/dock.rs): small tiles along the bottom of the screen. Start, search
// and your apps in the middle; in the right corner network, sound, battery and the clock.
// It has a window of its own, so it doesn't share state with the island.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { AnimatePresence, motion } from "motion/react";
import { Icon } from "../components/icons";
import { BIN_KEY, LOOK_KEY, storedBin, storedLook } from "../features/settings/dock";

type App = { key: string; name: string; icon: string | null; windows: number; active: boolean };
type Preview = { window: number; title: string; image: string | null };
type Taskbar = { pins: App[]; search: boolean; tasks: boolean };
type Battery = { percent: number; plugged: boolean } | null;
type Volume = { percent: number; muted: boolean };
type Status = { network: "wifi" | "wired" | "none"; bars: number };

const TILE = 36; // px; smaller when many apps are open
const GAP = 5;
const MARGIN = 7; // between the tiles and the screen's edges
const LIFT = 10; // room above for a tile lifted by the mouse

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const run = (command: string, args?: Record<string, unknown>) => invoke(command, args).catch(() => {});

/** The Windows taskbar's pinned apps in its order, then the other open ones. */
function useApps() {
  const [open, setOpen] = useState<App[]>([]);
  const [bar, setBar] = useState<Taskbar>({ pins: [], search: false, tasks: false });
  useEffect(() => {
    const offs = [listen<App[]>("dock-apps", (e) => setOpen(e.payload)), listen<Taskbar>("dock-taskbar", (e) => setBar(e.payload))];
    Promise.all(offs).then(() => run("dock_refresh"));
    return () => offs.forEach((off) => off.then((f) => f()));
  }, []);
  const apps = [
    ...bar.pins.map((p) => open.find((a) => same(a.key, p.key)) ?? p),
    ...open.filter((a) => !bar.pins.some((p) => same(p.key, a.key))),
  ];
  return { apps, search: bar.search, tasks: bar.tasks };
}

/** Whether to show the Recycle Bin, from Settings → Dock (the island's window; both share one storage). */
function useBin() {
  const [on, setOn] = useState(storedBin);
  useEffect(() => {
    const changed = (e: StorageEvent) => e.key === BIN_KEY && setOn(storedBin());
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, []);
  return on;
}

/** Light tiles or dark ones, from Settings → Dock; "auto" follows the system. */
function useDark() {
  const system = window.matchMedia("(prefers-color-scheme: dark)");
  const read = () => {
    const look = storedLook();
    return look === "auto" ? system.matches : look === "dark";
  };
  const [dark, setDark] = useState(read);
  useEffect(() => {
    const update = () => setDark(read());
    // Settings is in the island's window; both share one storage.
    const changed = (e: StorageEvent) => e.key === LOOK_KEY && update();
    window.addEventListener("storage", changed);
    system.addEventListener("change", update);
    return () => {
      window.removeEventListener("storage", changed);
      system.removeEventListener("change", update);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return dark;
}

const LIGHT = { "--tile": "rgb(255 255 255 / 0.96)", "--ink": "#1b1b1f", "--dim": "rgb(27 27 31 / 0.58)", "--edge": "rgb(0 0 0 / 0.08)", "--hover": "rgb(0 0 0 / 0.06)" };
const DARK = { "--tile": "rgb(38 38 42 / 0.97)", "--ink": "#f5f5f7", "--dim": "rgb(245 245 247 / 0.6)", "--edge": "rgb(255 255 255 / 0.12)", "--hover": "rgb(255 255 255 / 0.1)" };
const surface = "bg-(--tile) text-(--ink) ring-1 ring-(--edge) shadow-[0_2px_8px_rgb(0_0_0/0.18)]";

/** Opens one of Windows' own menus above the tile; false if Windows hasn't got it. */
const windowsMenu = (target: string, x: number, key?: string) => invoke("dock_menu", { target, key, x }).then(() => true, () => false);

/** One tile: rises a little under the mouse, with its name above it. */
function Tile({ size, wide, label, align = "center", onClick, onMenu, onAnother, onHover, onWheel, children, quiet }: {
  size: number; wide?: boolean; label: string; align?: "center" | "right"; onClick: (x: number) => void; onMenu?: (x: number, part?: string) => void;
  onAnother?: () => void; onHover?: (x: number | null) => void; onWheel?: (e: React.WheelEvent) => void; children: React.ReactNode; quiet?: boolean;
}) {
  const [hovered, setHovered] = useState(false);
  const middle = (e: { currentTarget: Element }) => {
    const box = e.currentTarget.getBoundingClientRect();
    return box.left + box.width / 2;
  };
  return (
    <motion.button aria-label={label} onWheel={onWheel}
      onClick={(e) => (e.stopPropagation(), setHovered(false), e.shiftKey && onAnother ? onAnother() : onClick(middle(e)))}
      onAuxClick={(e) => e.button === 1 && onAnother?.()}
      whileHover={{ y: -4, scale: wide ? 1.03 : 1.1 }} whileTap={{ scale: 0.94 }} transition={{ type: "spring", stiffness: 520, damping: 26 }}
      onPointerEnter={(e) => (setHovered(true), onHover?.(middle(e)))} onPointerLeave={() => (setHovered(false), onHover?.(null))}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setHovered(false); // the name would cover the menu
        const part = (e.target as Element).closest<HTMLElement>("[data-menu]");
        onMenu?.(part ? middle({ currentTarget: part }) : middle(e), part?.dataset.menu);
      }}
      className={`relative flex shrink-0 items-center justify-center outline-none ${surface} ${wide ? "gap-2 px-2.5" : ""}`}
      style={{ height: size, width: wide ? undefined : size, borderRadius: size * 0.29 }}>
      {children}
      <AnimatePresence>
        {hovered && !quiet && (
          <motion.span initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.12 }}
            className={`pointer-events-none absolute bottom-full mb-2.5 max-w-72 truncate rounded-lg px-2.5 py-1 text-[11.5px] font-medium whitespace-nowrap ${surface} ${align === "right" ? "right-0" : "left-1/2 -translate-x-1/2"}`}>
            {label}
          </motion.span>
        )}
      </AnimatePresence>
    </motion.button>
  );
}

function AppIcon({ app, opening }: { app: App; opening: boolean }) {
  return (
    <>
      <motion.span className="grid size-full place-items-center"
        animate={opening ? { y: [0, -5, 0] } : { y: 0 }} transition={opening ? { repeat: Infinity, duration: 0.6, ease: "easeInOut" } : { duration: 0.15 }}>
        {app.icon ? <img src={app.icon} alt="" className="size-[64%] object-contain" draggable={false} />
          : <span className="text-[14px] font-semibold text-(--dim)">{app.name.slice(0, 1).toUpperCase()}</span>}
      </motion.span>
      {app.windows > 0 && (
        <span className={`absolute bottom-[2px] left-1/2 h-[2.5px] -translate-x-1/2 rounded-full transition-all ${app.active ? "w-3 bg-[#2f8cff]" : "w-[5px] bg-(--dim)"}`} />
      )}
    </>
  );
}

const Glyph = ({ children, size = 17 }: { children: React.ReactNode; size?: number }) => (
  <svg viewBox="0 0 20 20" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" className="shrink-0">{children}</svg>
);

function NetworkGlyph({ status }: { status: Status | null }) {
  if (status?.network === "wired") return <Glyph><rect x="3" y="3.5" width="14" height="9.5" rx="1.6" /><path d="M10 13v3.5M6.5 16.5h7" /></Glyph>;
  const bars = status?.network === "wifi" ? status.bars : 0;
  const lit = (n: number) => ({ opacity: bars >= n ? 1 : 0.28 });
  return (
    <Glyph>
      <path d="M2.2 7.6a11.2 11.2 0 0 1 15.6 0" style={lit(4)} />
      <path d="M4.9 10.5a7.3 7.3 0 0 1 10.2 0" style={lit(3)} />
      <path d="M7.5 13.3a3.6 3.6 0 0 1 5 0" style={lit(2)} />
      <circle cx="10" cy="15.9" r="0.6" fill="currentColor" style={lit(1)} />
      {status?.network === "none" && <path d="M3.5 3.5l13 13" />}
    </Glyph>
  );
}

function VolumeGlyph({ volume }: { volume: Volume | null }) {
  const level = !volume || volume.muted ? 0 : volume.percent;
  return (
    <Glyph>
      <path d="M3 8v4h2.6L9.4 15V5L5.6 8z" />
      {level === 0 ? <path d="M12.8 8l4 4M16.8 8l-4 4" /> : <path d="M12.2 7.8a3.2 3.2 0 0 1 0 4.4" />}
      {level > 45 && <path d="M14.6 5.6a6.2 6.2 0 0 1 0 8.8" />}
    </Glyph>
  );
}

function BatteryGlyph({ battery }: { battery: NonNullable<Battery> }) {
  const color = battery.plugged ? "#34c759" : battery.percent <= 20 ? "#ff453a" : "currentColor";
  return (
    <svg viewBox="0 0 27 14" width={25} height={13} className="shrink-0">
      <rect x="0.8" y="0.8" width="22" height="12.4" rx="3.6" fill="none" stroke="currentColor" strokeOpacity={0.45} strokeWidth={1.4} />
      <rect x="24.2" y="4.6" width="1.8" height="4.8" rx="0.9" fill="currentColor" fillOpacity={0.45} />
      <rect x="2.6" y="2.6" width={Math.max(2, 18.4 * battery.percent / 100)} height="8.8" rx="2" fill={color} />
      {battery.plugged && <path d="M12.8 1.8L8.4 7.6h2.9l-.7 4.6 4.5-5.9h-3z" fill="var(--ink)" stroke="var(--tile)" strokeWidth={0.9} />}
    </svg>
  );
}

const StartLogo = () => (
  <svg viewBox="0 0 20 20" className="size-[54%]">
    <defs><linearGradient id="start" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#5fd0ff" /><stop offset="1" stopColor="#0a7bea" /></linearGradient></defs>
    <path fill="url(#start)" d="M1.5 1h7.9v8.4H1V1.5a.5.5 0 0 1 .5-.5zM10.6 1h7.9a.5.5 0 0 1 .5.5v7.9h-8.4zM1 10.6h8.4V19H1.5a.5.5 0 0 1-.5-.5zM10.6 10.6H19v7.9a.5.5 0 0 1-.5.5h-7.9z" />
  </svg>
);

/** What the taskbar has in its right corner. */
function Tray({ size, quiet, onMenu }: { size: number; quiet: boolean; onMenu: (x: number) => void }) {
  const [now, setNow] = useState(() => new Date());
  const [battery, setBattery] = useState<Battery>(null);
  const [volume, setVolume] = useState<Volume | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    const offs = [
      listen<Battery>("battery", (e) => setBattery(e.payload)),
      listen<Volume>("volume", (e) => setVolume(e.payload)),
      listen<Status>("dock-status", (e) => setStatus(e.payload)),
    ];
    return () => {
      clearInterval(id);
      offs.forEach((off) => off.then((f) => f()));
    };
  }, []);
  const key = (action: string) => () => run("dock_key", { action });
  const words = [
    status && (status.network === "wifi" ? "Wi-Fi" : status.network === "wired" ? "Connected" : "No internet"),
    volume && (volume.muted ? "Muted" : `Volume ${volume.percent}%`),
    battery && `Battery ${battery.percent}%${battery.plugged ? ", plugged in" : ""}`,
  ].filter(Boolean).join(" · ");
  const tile = { size, quiet, align: "right" as const };
  // Network, volume and battery share a tile, but each has its own menu.
  const part = (menu: string, glyph: React.ReactNode) => <span className="flex h-full items-center" data-menu={menu}>{glyph}</span>;
  return (
    <>
      <Tile {...tile} label="Hidden icons" onMenu={onMenu} onClick={(x) => windowsMenu("hidden", x).then((ok) => ok || run("dock_taskbar"))}>
        <Glyph size={15}><path d="M5 12.5l5-5 5 5" /></Glyph>
      </Tile>
      <Tile {...tile} wide label={words || "Quick settings"} onMenu={(x, part) => windowsMenu(part ?? "network", x)} onClick={key("settings")} onWheel={(e) => run("dock_key", { action: e.deltaY < 0 ? "louder" : "quieter" })}>
        {part("network", <NetworkGlyph status={status} />)}
        {part("volume", <VolumeGlyph volume={volume} />)}
        {battery && part("battery", <BatteryGlyph battery={battery} />)}
      </Tile>
      <Tile {...tile} wide label={now.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long", year: "numeric" })} onMenu={(x) => windowsMenu("clock", x)} onClick={key("calendar")}>
        <span className="flex flex-col items-end leading-[1.2] tabular-nums">
          <span className="text-[12px] font-semibold">{now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span>
          <span className="text-[10px] text-(--dim)">{now.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })}</span>
        </span>
      </Tile>
    </>
  );
}

/** The width of an element, kept up to date. */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const watcher = new ResizeObserver(() => setWidth(el.offsetWidth));
    watcher.observe(el);
    return () => watcher.disconnect();
  }, []);
  return [ref, width] as const;
}

/** What's open above the dock: its own menu, an app's (when Windows has none), or an app's windows.
 *  `stays`: opened by a click, so the mouse may leave it. */
type Panel = { kind: "dock" | "app" | "windows"; x: number; key: string; stays: boolean; previews: Preview[] };

const previewsOf = (key: string) => invoke<Preview[]>("dock_windows", { key }).catch((): Preview[] => []);

/** An app's open windows, to choose from. */
function Previews({ app, first, onPick }: { app: App; first: Preview[]; onPick: () => void }) {
  const [list, setList] = useState(first);
  const had = useRef(app.windows);
  useEffect(() => {
    if (had.current === app.windows) return;
    had.current = app.windows; // one was opened or closed
    let gone = false;
    previewsOf(app.key).then((l) => gone || setList(l));
    return () => void (gone = true);
  }, [app.key, app.windows]);
  const shut = (window: number) => run("dock_shut", { key: app.key, window });
  return (
    <div className="flex max-h-[268px] max-w-[860px] flex-wrap justify-center gap-1 overflow-y-auto">
      {list.map((w) => (
        <div key={w.window} role="button" aria-label={w.title} className="group relative w-[164px] rounded-lg p-1.5 hover:bg-(--hover)"
          onClick={() => (onPick(), run("dock_show", { key: app.key, window: w.window }))} onAuxClick={(e) => e.button === 1 && shut(w.window)}>
          <div className="mb-1 flex h-[18px] items-center gap-1.5 text-[11px]">
            {app.icon && <img src={app.icon} alt="" className="size-3.5 shrink-0" draggable={false} />}
            <span className="min-w-0 flex-1 truncate">{w.title}</span>
            <button aria-label={`Close ${w.title}`} onClick={(e) => (e.stopPropagation(), shut(w.window))}
              className="grid size-[18px] shrink-0 place-items-center rounded-md opacity-0 group-hover:opacity-100 hover:bg-[#e5484d] hover:text-white">
              <Glyph size={11}><path d="M4 4l12 12M16 4L4 16" /></Glyph>
            </button>
          </div>
          <div className="grid h-[94px] place-items-center overflow-hidden rounded-md bg-(--hover)">
            {w.image ? <img src={w.image} alt="" className="max-h-full max-w-full object-contain" draggable={false} />
              : app.icon && <img src={app.icon} alt="" className="size-9 opacity-80" draggable={false} />}
          </div>
        </div>
      ))}
    </div>
  );
}

function MenuItem({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return <button onClick={onClick} className="block w-full rounded-lg px-2.5 py-1.5 text-left text-[12px] hover:bg-(--hover)">{children}</button>;
}

export default function Dock() {
  const { apps, search, tasks } = useApps();
  const dark = useDark();
  const showBin = useBin();
  const [hidden, setHidden] = useState(false);
  const [over, setOver] = useState(false);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [panelSize, setPanelSize] = useState({ width: 0, height: 0 });
  const panelRef = useRef<HTMLDivElement>(null);
  const hover = useRef(0); // the timer that opens or closes previews
  const asked = useRef(0); // counts what was asked for, so previews that arrive too late don't open
  const clicked = useRef(false); // previews asked for by a click are coming: the mouse may leave
  const [opening, setOpening] = useState<Record<string, number>>({}); // app -> windows it had when clicked
  const [bin, setBin] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [room, setRoom] = useState(window.innerWidth);
  const [appsRef, appsWidth] = useWidth();
  const [trayRef, trayWidth] = useWidth();

  // The apps are centred, so they may grow until they'd meet the tray. Start and the other buttons
  // are tiles too, and there are two gaps between the groups.
  const buttons = 1 + Number(search) + Number(tasks) + Number(showBin);
  const free = room - 2 * ((trayWidth || 260) + 2 * MARGIN) - 4 * GAP;
  const size = Math.max(16, Math.min(TILE, free / (apps.length + buttons) - GAP));

  useEffect(() => {
    // Rust brings the Windows taskbar back when these stop coming.
    const alive = () => run("dock_alive");
    alive();
    const beat = setInterval(alive, 1000);
    const icon = () => invoke<string | null>("dock_bin_icon").then(setBin).catch(() => {});
    icon();
    const binTimer = setInterval(icon, 20_000);
    const resized = () => setRoom(window.innerWidth);
    const pressed = (e: KeyboardEvent) => e.key === "Escape" && setPanel(null);
    window.addEventListener("keydown", pressed);
    window.addEventListener("resize", resized);
    const offs = [
      listen<boolean>("dock-hidden", (e) => setHidden(e.payload)),
      listen<boolean>("dock-over", (e) => setOver(e.payload)),
      listen("dock-dismiss", () => setPanel(null)),
    ];
    return () => {
      clearInterval(beat);
      clearInterval(binTimer);
      window.removeEventListener("resize", resized);
      window.removeEventListener("keydown", pressed);
      offs.forEach((off) => off.then((f) => f()));
    };
  }, []);

  const chosen = panel ? apps.find((a) => a.key === panel.key) : undefined;
  const shown = panel && (panel.kind === "dock" || (chosen && (panel.kind === "app" || chosen.windows > 0))) ? panel : null;
  const after = (ms: number, action: () => void) => {
    clearTimeout(hover.current);
    hover.current = window.setTimeout(action, ms);
  };
  // What a click opened stays until the next click; previews go when the mouse leaves.
  const leave = () => {
    if (!clicked.current) asked.current++;
    after(280, () => setPanel((p) => (p?.stays ? p : null)));
  };
  useEffect(() => {
    if (!over) leave(); // no "pointer left" comes from a window that lets the mouse through
  }, [over]);
  useEffect(() => {
    if (hidden) setPanel(null);
  }, [hidden]);
  useEffect(() => {
    if (panel && !shown) setPanel(null); // its last window closed
  }, [panel, shown]);

  // Rust lets the mouse through everywhere else.
  useEffect(() => {
    if (appsWidth) run("dock_size", { tray: false, width: appsWidth + 8, height: size + MARGIN + LIFT });
  }, [appsWidth, size]);
  useEffect(() => {
    if (trayWidth) run("dock_size", { tray: true, width: trayWidth + MARGIN + 4, height: TILE + MARGIN + LIFT });
  }, [trayWidth]);

  const above = size + MARGIN + 12;
  const half = panelSize.width / 2 + 8;
  const panelX = shown ? Math.min(Math.max(shown.x, half), room - half) : 0;
  // Measured before it's painted: its place depends on its width, and it must not be seen moving there.
  useLayoutEffect(() => {
    const el = panelRef.current;
    if (!el || !shown) return;
    const measure = () => setPanelSize((s) => (s.width === el.offsetWidth && s.height === el.offsetHeight ? s : { width: el.offsetWidth, height: el.offsetHeight }));
    measure();
    const watcher = new ResizeObserver(measure);
    watcher.observe(el);
    return () => watcher.disconnect();
  }, [shown]);
  useEffect(() => {
    run("dock_panel", { area: shown ? [panelX, panelSize.width + 8, panelSize.height + above + 6] : null });
  }, [shown, panelX, panelSize, above]);

  // An app stops bouncing once it has a new window, or after a while if none comes.
  useEffect(() => {
    if (Object.keys(opening).length) setOpening((o) => Object.fromEntries(Object.entries(o).filter(([key, had]) => (apps.find((a) => a.key === key)?.windows ?? 0) <= had)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apps.map((a) => a.windows).join()]);
  const fail = useCallback((e: unknown) => {
    setProblem(String(e));
    setTimeout(() => setProblem(null), 3500);
  }, []);
  const launch = (app: App, command: "dock_click" | "dock_open") => {
    if (command === "dock_open" || !app.windows) {
      setOpening((o) => ({ ...o, [app.key]: app.windows }));
      setTimeout(() => setOpening(({ [app.key]: _, ...rest }) => rest), 6000);
    }
    invoke(command, { key: app.key }).catch((e) => {
      setOpening(({ [app.key]: _, ...rest }) => rest);
      fail(`${app.name}: ${e}`);
    });
  };

  const close = () => (clearTimeout(hover.current), asked.current++, (clicked.current = false), setPanel(null));
  const pick = (action: () => void) => () => (close(), action());
  const openPanel = (kind: Panel["kind"], x: number, key = "", stays = true) => (clearTimeout(hover.current), asked.current++, (clicked.current = false), setPanel({ kind, x, key, stays, previews: [] }));
  // The pictures come first, so it opens at its full size.
  const openPreviews = async (x: number, key: string, stays: boolean) => {
    const mine = ++asked.current;
    clicked.current = stays;
    const previews = await previewsOf(key);
    if (mine !== asked.current) return;
    clicked.current = false;
    if (previews.length) setPanel({ kind: "windows", x, key, stays, previews });
  };
  const dockMenu = (x: number) => openPanel("dock", x);
  const tile = { size, quiet: !!shown, onMenu: dockMenu };
  const key = (action: string) => pick(() => run("dock_key", { action }));
  // As on the taskbar: several windows are a choice, one is shown or minimised.
  const clickApp = (app: App) => (x: number) => {
    if (app.windows < 2) return pick(() => launch(app, "dock_click"))();
    if (shown?.kind === "windows" && shown.stays && shown.key === app.key) return close();
    clearTimeout(hover.current);
    openPreviews(x, app.key, true);
  };
  const hoverApp = (app: App) => (x: number | null) => {
    if (shown?.stays || clicked.current) return;
    if (x === null || !app.windows) return leave();
    after(shown ? 80 : 450, () => openPreviews(x, app.key, false));
  };
  const appMenu = (app: App) => async (x: number) => {
    close();
    if (!(await windowsMenu("app", x, app.key))) openPanel("app", x, app.key);
  };
  const slide = { initial: { y: 90 }, animate: { y: hidden ? 90 : 0 }, transition: { type: "spring", stiffness: 380, damping: 34 } as const };

  return (
    <div className="fixed inset-0" style={(dark ? DARK : LIGHT) as React.CSSProperties} onClick={close} onContextMenu={(e) => e.preventDefault()}>
      <div className="absolute inset-x-0 flex justify-center" style={{ bottom: MARGIN }}>
        <motion.div ref={appsRef} {...slide} onContextMenu={(e) => (e.preventDefault(), dockMenu(e.clientX))} className="flex items-end" style={{ gap: GAP }}>
          <Tile {...tile} label="Start" onClick={key("start")} onMenu={(x) => (close(), windowsMenu("start", x))}><StartLogo /></Tile>
          {search && <Tile {...tile} label="Search" onClick={key("search")}><Icon name="search" size={size * 0.5} /></Tile>}
          {tasks && <Tile {...tile} label="Task view" onClick={key("tasks")}>
            <Glyph size={size * 0.52}><rect x="2.5" y="6.5" width="10.5" height="10.5" rx="2" fill="currentColor" fillOpacity={0.18} /><path d="M7 3.5h7.5a2 2 0 0 1 2 2V13" /></Glyph>
          </Tile>}
          {(search || tasks) && <span style={{ width: GAP }} />}
          {apps.map((app) => (
            <Tile key={app.key.toLowerCase()} {...tile} label={app.windows > 1 ? `${app.name} · ${app.windows} windows` : app.name}
              onClick={clickApp(app)} onMenu={appMenu(app)} onHover={hoverApp(app)} onAnother={pick(() => launch(app, "dock_open"))}>
              <AppIcon app={app} opening={app.key in opening} />
            </Tile>
          ))}
          {showBin && <span style={{ width: GAP }} />}
          {showBin && <Tile {...tile} label="Recycle Bin" onClick={pick(() => run("dock_bin_open"))}>
            {bin ? <img src={bin} alt="" className="size-[66%] object-contain" draggable={false}
              // It's white glass: without an outline it disappears on a light tile.
              style={dark ? undefined : { filter: "drop-shadow(0 0 0.5px rgb(0 0 0 / 0.75)) drop-shadow(0 0 0.5px rgb(0 0 0 / 0.45))" }} /> : <Icon name="trash" size={size * 0.5} />}
          </Tile>}
        </motion.div>
      </div>
      <motion.div ref={trayRef} {...slide} className="absolute flex items-end" style={{ gap: GAP, right: MARGIN, bottom: MARGIN }}>
        <Tray size={TILE} quiet={!!shown} onMenu={dockMenu} />
      </motion.div>

      <AnimatePresence>
        {shown && (
          <motion.div key="panel" ref={panelRef} onPointerEnter={() => clearTimeout(hover.current)} onPointerLeave={leave} initial={{ opacity: 0, y: 6, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.12 }}
            onClick={(e) => e.stopPropagation()} className={`fixed rounded-xl p-1 ${shown.kind === "windows" ? "w-max" : "w-46"} ${surface}`}
            style={{ left: panelX - panelSize.width / 2, bottom: above }}>
            {shown.kind === "windows" && chosen ? <Previews key={chosen.key} app={chosen} first={shown.previews} onPick={close} /> : chosen ? (
              <>
                <div className="truncate px-2.5 pt-1 pb-1 text-[10.5px] text-(--dim)">{chosen.name}</div>
                <MenuItem onClick={pick(() => launch(chosen, "dock_open"))}>{chosen.windows ? "New window" : "Open"}</MenuItem>
                {chosen.windows > 0 && <MenuItem onClick={pick(() => run("dock_close", { key: chosen.key }))}>{chosen.windows > 1 ? `Close all ${chosen.windows} windows` : "Close window"}</MenuItem>}
              </>
            ) : (
              <>
                <MenuItem onClick={key("task-manager")}>Task Manager</MenuItem>
                <MenuItem onClick={key("taskbar-settings")}>Taskbar settings</MenuItem>
                <MenuItem onClick={pick(() => run("dock_taskbar"))}>Show Windows taskbar</MenuItem>
                <MenuItem onClick={pick(() => run("dock_set", { on: false }))}>Turn off the dock</MenuItem>
              </>
            )}
          </motion.div>
        )}
        {problem && (
          <motion.div key="problem" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
            className={`pointer-events-none fixed inset-x-0 mx-auto w-fit max-w-100 truncate rounded-xl px-3 py-1.5 text-[12px] ${surface}`} style={{ bottom: above + 26 }}>
            {problem}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
