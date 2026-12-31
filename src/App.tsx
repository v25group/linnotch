import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { AnimatePresence, motion } from "motion/react";
import { Icon, type IconName } from "./components/icons";
import { TooltipLayer, useTip } from "./components/tooltip";
import { Bars, TrackFlash, useMedia } from "./features/music/media";
import { useLibrary, useLocalPlayer, type Track } from "./features/music/library";
import { SettingsView, UpdateFlash, useUpdater } from "./features/settings/settings";
import { BEND, Bend, EDGE, IslandMenu, menuBox, useTucked, type MenuAt, type MenuItem } from "./island/hide";
import { useRadio } from "./features/music/radio";
import { MusicView, usePlaylists, useRecents, type MusicSection } from "./features/music/view";
import { CONVERT, ConvertView, ISLAND_NOTES, ISLAND_PLAYER, OpenWithView, appAt, looksLikeFile, useOpenWith, withIslandPlayer } from "./features/files/openwith";
import { PILL_HEIGHT, COLOR, Collapsed, FlashView, chime, faceOf, flashColor, useSystem, type Flash, type Tool } from "./island/system";
import { FocusFlash, useTools, type Ding } from "./features/timer/timer";
import { TimerView } from "./features/timer/view";
import { SystemView } from "./features/system/system";
import { ClipboardView, useClipboard } from "./features/clipboard/clipboard";
import { DownloadCard, DownloadFlash, useDownloads, type Download } from "./features/downloads/downloads";
import { forget, load, save } from "./lib/storage";
import { NoteStack, useDeck, useDeckTimer } from "./features/notifications/stack";
import { useDnd } from "./features/notifications/dnd";
import { useLook } from "./features/settings/look";
import { useDockTabs, type HoverTab } from "./features/settings/tabs";
import { PinDropView, PinsView, usePins } from "./features/pins/pins";
import { DROP_GAP, DROP_RING, Drop, DropPill, SPRING, dropWidth } from "./island/drop";
import { Rail, POINT_MS, type RailItem } from "./island/rail";
import { RAIL_WIDTH, railLength } from "./island/railmath";
import { useDwell } from "./lib/dwell";
import { useMeasured } from "./lib/measure";
import { useKitOut } from "./island/out";
import { companion, isOut, useCompanion } from "./island/companion";
import { drawMoving, pauseMoving } from "./island/move";
import { MoodContext, SkinContext, useSkin, type Mood } from "./island/kit";
import { finished } from "./island/companion";
import { NotificationsView } from "./features/notifications/notifications";
import { DevCard, DevChip, DevFlashView, DevView, useDev, useDevEnabled, useGitHub, useMeters } from "./features/developer/dev";
import { ControlsView, useAwake } from "./features/controls/controls";
import { ModeChip, useModes } from "./features/controls/modes";
import { TrayView, useTray } from "./features/tray/tray";
import { formatSize } from "./lib/size";
import { NotesView } from "./features/notes/notes";
import { ShelfView, ShotCard, ShotFlash, draggingOut, useShelf, type Shot, type ShotTask } from "./features/screenshots/shelf";

// Rust (src-tauri/src/convert.rs) owns the format list; these mirror what `inspect` returns.
type Kind = "audio" | "video" | "image";
type Preset = { id: string; label: string; note: string; group: string };
type FileInfo = { kind: Kind | null; size: number; duration: number | null; presets: Preset[] };

type Stage =
  | { kind: "idle" }
  | { kind: "ready"; path: string; info: FileInfo }
  | { kind: "needs"; path: string; info: FileInfo; preset: Preset } // FFmpeg isn't on this PC yet
  | { kind: "converting"; path: string; info: FileInfo; preset: Preset; progress: number | null; getting?: boolean } // `getting`: downloading FFmpeg first
  | { kind: "done"; path: string; info: FileInfo; out: string; size: number }
  | { kind: "error"; message: string; path?: string; info?: FileInfo; again?: Preset }; // `again`: FFmpeg couldn't be downloaded

// The resting notch fits its content (Kit plus what's going on); this is its height, and the width a
// running conversion takes.
const COLLAPSED = { width: 406, height: 34 };
// At rest the notch sits over other apps' title bars and tabs. A cursor coming near makes it slip into
// the top edge, out of the way; touching the edge there grows the bend, and a click on that opens it.
const NEAR = 40; // how close counts, in px around the notch
const NEAR_OUT = 56; // how far away it comes back: a little more, so it can't flicker at the border
const TRAY_GAP = 8;
const TRAY_WIDTH = 488; // notch width + the row's 4px side padding
// Panel widths per view; heights come from measuring the content.
// Never narrower than the resting notch, so opening it only ever grows it.
const PLAYER_WIDTH = 440;
const DOCK_MAX_WIDTH = 448; // room for 11 buttons of 36px with 4px gaps, plus padding
const WIDTH = { openwith: PLAYER_WIDTH, pin: PLAYER_WIDTH, convert: PLAYER_WIDTH, hint: PLAYER_WIDTH, ready: 480, needs: 420, converting: COLLAPSED.width, done: 420, error: 420 };

const RAIL_ROOM = RAIL_WIDTH - 4; // what the dots at the side add to the open island

/** Keeps the tab clear of the dots, and tells it (as CSS variables) how much room they take. */
const railStyle = (side: "left" | "right", length: number, hold: number) => ({
  [side === "left" ? "paddingLeft" : "paddingRight"]: 12 + RAIL_ROOM, minHeight: Math.max(length, hold),
  [`--rail-${side}`]: `${RAIL_ROOM}px`, "--rail-height": `${length}px`,
}) as React.CSSProperties;

/** Changing tab: the new one slides in a little from its side, the old one leaves the other way. */
type Slide = { x: number; y: number };
const TAB_MOVE = {
  from: ({ x, y }: Slide) => ({ opacity: 0, x, y }),
  here: { opacity: 1, x: 0, y: 0, transition: { type: "spring", stiffness: 480, damping: 38, opacity: { duration: 0.18 } } },
  gone: ({ x, y }: Slide) => ({ opacity: 0, x: -x, y: -y, transition: { duration: 0.13 } }),
} as const;

const ACCENT: Record<Kind | "none", string> = { audio: "#ff6b9a", video: "#5ab8ff", image: "#4fd18b", none: "#a1a1aa" };
const ICON: Record<Kind | "none", IconName> = { audio: "audio", video: "video", image: "image", none: "file" };

const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;
const extOf = (path: string) => (fileName(path).includes(".") ? fileName(path).split(".").pop()!.toUpperCase() : "FILE");

function formatDuration(seconds: number) {
  const s = Math.round(seconds);
  const [h, m, sec] = [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60];
  const pad = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

/** What `inspect` says about the file being dragged (its formats), cached per path for the session. */
function useInspect(path: string | null) {
  const [info, setInfo] = useState<{ path: string; info: FileInfo } | null>(null);
  const cache = useRef(new Map<string, FileInfo>());
  useEffect(() => {
    if (!path) return;
    const cached = cache.current.get(path);
    if (cached) return setInfo({ path, info: cached });
    let live = true;
    invoke<FileInfo>("inspect", { path })
      .then((found) => {
        cache.current.set(path, found);
        if (live) setInfo({ path, info: found });
      })
      // Unreadable file: no formats, rather than "finding" forever.
      .catch(() => live && setInfo({ path, info: { kind: null, size: 0, duration: null, presets: [] } }));
    return () => {
      live = false;
    };
  }, [path]);
  // A result for an earlier file never shows for this one.
  return info && info.path === path ? info.info : null;
}

function Tile({ icon, color }: { icon: IconName; color: string }) {
  return (
    <div className="grid size-10 shrink-0 place-items-center" style={{ color }}>
      <Icon name={icon} size={26} />
    </div>
  );
}

function Button({ onClick, children, accent }: { onClick: () => void; children: React.ReactNode; accent?: string }) {
  return (
    <button
      onClick={onClick}
      className="rounded-full px-3.5 py-1.5 text-[13px] font-medium transition-[filter,background-color] hover:brightness-110 active:scale-[0.97]"
      style={accent ? { background: accent, color: "#000" } : { background: "rgb(255 255 255 / 0.1)" }}
    >
      {children}
    </button>
  );
}

function DockButton({ item, index, active, point, onClick }: {
  item: RailItem<HoverTab>; index: number; active: boolean; point: boolean; onClick: () => void;
}) {
  const { busy, badge } = item;
  const tip = useTip(item.label);
  const dwell = useDwell(POINT_MS);
  const ref = useRef<HTMLButtonElement>(null);
  // In a dock that scrolls, the open tab slides into view.
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ inline: "nearest", block: "nearest", behavior: "smooth" });
  }, [active]);
  return (
    <motion.button ref={ref} onClick={() => (dwell.cancel(), onClick())} aria-label={item.label} {...tip}
      onPointerEnter={(e) => (tip.onPointerEnter?.(e), point && !active && dwell.start(onClick))}
      onPointerLeave={() => (tip.onPointerLeave?.(), dwell.cancel())}
      className={`relative grid size-9 shrink-0 place-items-center rounded-[14px] transition-colors ${active ? "text-(--tint)" : "text-white/50 hover:text-white/85"}`}
      style={busy && !active ? { color: COLOR.tool } : undefined}
      initial={{ opacity: 0, y: -6, scale: 0.8 }} animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ type: "spring", stiffness: 500, damping: 30, delay: 0.03 + index * 0.03 }}
      whileHover={{ y: -2, scale: 1.08 }} whileTap={{ scale: 0.9 }}>
      {active && <motion.span layoutId="dock" className="absolute inset-0 rounded-[14px] bg-white/14" transition={{ type: "spring", stiffness: 500, damping: 36 }} />}
      <span className="relative grid"><Icon name={item.icon} size={18} /></span>
      <AnimatePresence>
        {badge > 0 && (
          <motion.span key="badge" initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }}
            className="absolute -top-0.5 -right-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-[#ff453a] px-1 text-[9.5px] font-bold text-white tabular-nums">
            {badge > 9 ? "9+" : badge}
          </motion.span>
        )}
      </AnimatePresence>
    </motion.button>
  );
}

/** The floating bar under the open notch that switches what it shows. As wide as the open island at
    most (room for 11 buttons); more tabs scroll sideways. The mouse wheel goes from tab to tab. */
function Dock({ items, tab, point, onChange }: { items: RailItem<HoverTab>[]; tab: HoverTab; point: boolean; onChange: (t: HoverTab) => void }) {
  const last = useRef(0);
  const turn = (by: number) => {
    if (Math.abs(by) < 8 || Date.now() - last.current < 110) return;
    last.current = Date.now();
    const to = items[items.findIndex((t) => t.id === tab) + Math.sign(by)];
    if (to) onChange(to.id);
  };
  return (
    <div className="rounded-[20px] bg-black p-1" style={{ maxWidth: DOCK_MAX_WIDTH, boxShadow: "inset 0 0 0 1px rgb(255 255 255 / 0.08)" }}>
      {/* p-0.5 inside the scroll area keeps the unread badges, which sit just outside their button, from being clipped. */}
      <ScrollRow className="flex items-center gap-1 p-0.5" onWheel={turn}>
      {items.map((item, i) => <DockButton key={item.id} item={item} index={i} active={tab === item.id} point={point} onClick={() => onChange(item.id)} />)}
      </ScrollRow>
    </div>
  );
}

function CloseButton({ onClick }: { onClick: () => void }) {
  return (
    <button onClick={onClick} aria-label="Close" {...useTip("Close")}
      className="grid size-7 place-items-center rounded-full text-white/60 hover:bg-white/10 hover:text-white">
      <Icon name="close" size={14} />
    </button>
  );
}

function FileHeader({ path, info, onClose }: { path: string; info: FileInfo; onClose?: () => void }) {
  const kind = info.kind ?? "none";
  const meta = [extOf(path), formatSize(info.size), info.duration ? formatDuration(info.duration) : null].filter(Boolean);
  return (
    <div className="flex items-center gap-3">
      <Tile icon={ICON[kind]} color={ACCENT[kind]} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[14px] font-medium">{fileName(path)}</div>
        <div className="text-[12px] text-white/50">{meta.join(" · ")}</div>
      </div>
      {onClose && <CloseButton onClick={onClose} />}
    </div>
  );
}

/** A row that scrolls sideways (mouse wheel too) when its items don't fit, fading out the cut-off edge. */
function ScrollRow({ children, className = "flex gap-2 px-1 py-1", onWheel }: { children: React.ReactNode; className?: string; onWheel?: (by: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [fade, setFade] = useState({ left: false, right: false });
  const update = () => {
    const el = ref.current;
    if (!el) return;
    const left = el.scrollLeft > 1, right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setFade((f) => (f.left === left && f.right === right ? f : { left, right }));
  };
  // Every render: the items can change (tabs switched on or off in the dock).
  useEffect(update);
  // Fade to a faint ghost (not fully transparent) so a cut-off box shows there's more to scroll.
  const ghost = "rgb(0 0 0 / 0.25)";
  const mask = `linear-gradient(to right, ${fade.left ? `${ghost}, #000 56px` : "#000"}, ${fade.right ? `#000 calc(100% - 56px), ${ghost}` : "#000"})`;
  return (
    <div
      ref={ref}
      onScroll={update}
      onWheel={(e) => (onWheel ? onWheel(e.deltaY + e.deltaX) : ref.current && (ref.current.scrollLeft += e.deltaY + e.deltaX))}
      // Padding gives the hover lift room inside the scroll area, which clips its overflow.
      className={`no-scrollbar overflow-x-auto ${className}`}
      style={{ maskImage: mask }}
    >
      {children}
    </div>
  );
}

/** One row of separate format boxes under the notch; scrolls sideways when they don't fit. */
function FormatRow({ info, onPick }: { info: FileInfo; onPick: (p: Preset) => void }) {
  const accent = ACCENT[info.kind ?? "none"];
  return (
    <ScrollRow>
      {info.presets.map((p, i) => (
        <FormatBox key={p.group + p.id} preset={p} index={i} accent={accent} onPick={onPick} />
      ))}
    </ScrollRow>
  );
}

function FormatBox({ preset: p, index: i, accent, onPick }: { preset: Preset; index: number; accent: string; onPick: (p: Preset) => void }) {
  return (
    // flex-1 fills the width when there are few formats; min-w makes the row scroll when there are many.
    <motion.button
      onClick={() => onPick(p)}
      {...useTip(p.note)}
      className="h-11 min-w-18 flex-1 shrink-0 rounded-2xl bg-black px-3 text-[13px] font-semibold text-white transition-colors hover:text-(--accent)"
      style={{ "--accent": accent, boxShadow: "inset 0 0 0 1px rgb(255 255 255 / 0.1)" } as React.CSSProperties}
      initial={{ opacity: 0, y: -10, scale: 0.9 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ type: "spring", stiffness: 420, damping: 28, delay: 0.04 + i * 0.03 }}
      whileHover={{ y: -2 }}
      whileTap={{ scale: 0.95 }}
    >
      {p.label}
    </motion.button>
  );
}

/** The pop-ups that show even while the notch is hidden: something rings, waits for an answer, went
    wrong, or explains what linnotch just did. */
const needsYou = (f: Flash) =>
  f.kind === "timer" || f.kind === "event" || f.kind === "focus" || f.kind === "opened" || f.kind === "mic" || f.kind === "grab" || (f.kind === "power" && f.low) || (f.kind === "dev" && !!f.dev.waiting);

/** The pop-ups that turn into a card with buttons under the cursor. */
const hasCard = (f: Flash) => f.kind === "screenshot" || f.kind === "download" || f.kind === "dev";
/** The tab a click on a pop-up opens; the others open the usual one. */
const TAB_OF: Partial<Record<Flash["kind"], HoverTab>> = { track: "music", timer: "timer", focus: "timer", update: "settings", mode: "controls", mic: "controls", grab: "clipboard" };

const EAR = 10;

/** The concave curve joining the notch to the screen's top edge, outside one top corner. */
function Ear({ side }: { side: "left" | "right" }) {
  const at = side === "left" ? "0 100%" : "100% 100%";
  return (
    <div
      className="pointer-events-none absolute top-0"
      style={{
        [side]: -EAR,
        width: EAR,
        height: EAR,
        background: `radial-gradient(circle at ${at}, transparent ${EAR - 0.5}px, #000 ${EAR}px)`,
      }}
    />
  );
}

function ProgressBar({ progress, color }: { progress: number | null; color: string }) {
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
      {progress === null ? (
        <motion.div className="h-full w-1/3 rounded-full" style={{ background: color }}
          animate={{ x: ["-100%", "300%"] }} transition={{ repeat: Infinity, duration: 1.2, ease: "easeInOut" }} />
      ) : (
        <motion.div className="h-full rounded-full" style={{ background: color, boxShadow: `0 0 12px ${color}` }}
          animate={{ width: `${Math.max(progress * 100, 2)}%` }} transition={{ ease: "easeOut" }} />
      )}
    </div>
  );
}

const LAST_TAB = "island.lastTab";

// Everything that keeps moving in the island is small: 15 times a second looks the same as 24.
drawMoving(15);

// The Today tab is gone; so are the city and forecast it had saved.
forget("island.place", "island.weather");

export default function App() {
  // Rust says the cursor is on the island (or it's pinned). That isn't enough to open it: a click on
  // the bend is (`opened`), or a shortcut (`forced`).
  const [touched, setTouched] = useState(false);
  const tuck = useTucked();
  const { tucked } = tuck;
  const [opened, setOpened] = useState(false);
  const [menu, setMenu] = useState<MenuAt | null>(null);
  // A shortcut can open the island without the cursor. It closes once the cursor has visited
  // and left, or after a few seconds if the cursor never comes.
  const [forced, setForced] = useState(false);
  const hovered = touched && (opened || forced);
  const [hidden, setHidden] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [dragPaths, setDragPaths] = useState<string[]>([]);
  const [dragPoint, setDragPoint] = useState<{ x: number; y: number } | null>(null);
  const [shift, setShift] = useState(false);
  const dragInfo = useInspect(dragging && shift && dragPaths.length === 1 ? dragPaths[0] : null);
  const foundApps = useOpenWith(dragPaths[0] ?? null);
  const openWithApps = useMemo(() => withIslandPlayer(foundApps, dragPaths), [foundApps, dragPaths]);
  // Drag positions arrive in physical pixels; the page works in CSS pixels.
  const dragAt = dragging && dragPoint ? { x: dragPoint.x / devicePixelRatio, y: dragPoint.y / devicePixelRatio } : null;
  const [stage, setStage] = useState<Stage>({ kind: "idle" });
  const deck = useDeck();
  const { battery, privacy, event, flash: rawFlash, show, endFlash, hush, notes } = useSystem(deck.push);
  const { unread, markRead } = notes;
  // Do Not Disturb hides notification pop-ups; they still collect in the Notifications tab.
  const { dnd, set: setDnd, toggle: toggleDnd } = useDnd();
  useDownloads(useCallback((d: Download) => show({ kind: "download", ...d }), [show]));
  const clips = useClipboard();
  const devTab = useDevEnabled();
  const dockTabs = useDockTabs(devTab);
  const pins = usePins();
  const skin = useSkin();
  const look = useLook();
  const kit = useCompanion();
  const [ctrl, setCtrl] = useState(false);
  const files = useTray();
  const awake = useAwake();
  const dev = useDev(show, devTab.on);
  const github = useGitHub(show, devTab.on);
  const [shotTask, setShotTask] = useState<ShotTask | null>(null);
  // A screenshot is being edited: the island stays open, and pop-ups don't take its place.
  const [editing, setEditing] = useState(false);
  const onEditing = useCallback((on: boolean) => {
    setEditing(on);
    if (on) setOpened(true);
  }, []);
  const shotTaskDone = useCallback(() => setShotTask(null), []);
  const shots = useShelf(useCallback((shot: Shot) => show({ kind: "screenshot", ...shot }), [show]));
  const ring = useRef(() => {});
  const onTimerDone = useCallback((d: Ding) => {
    const got = d.cheer && finished("focus");
    show({ kind: "timer", ...d, ...(got && { subtitle: got }) });
    chime();
    if (d.ring) ring.current();
  }, [show]);
  const tools = useTools(onTimerDone, useCallback((app: string) => show({ kind: "focus", app }), [show]));
  // A focus session silences notification pop-ups too. A hidden notch comes out only for what needs you.
  const quiet = dnd || tools.tool?.mode === "focus" || tucked;
  const flash = rawFlash && tucked && !needsYou(rawFlash) ? null : rawFlash;
  const onTrackChange = useCallback(() => show({ kind: "track" }), [show]);
  const system = useMedia(onTrackChange);
  // Starting the island's own player pauses whatever else is playing, like any music app would.
  const systemRef = useRef(system);
  systemRef.current = system;
  const pauseSystem = useCallback(() => {
    if (systemRef.current.media?.playing) systemRef.current.control("toggle");
  }, []);
  const local = useLocalPlayer(onTrackChange, pauseSystem);
  const library = useLibrary();
  const radio = useRadio();
  const recents = useRecents(local);
  const playlists = usePlaylists();
  // The island's own player wins while it plays. With both paused, the one that played last stays:
  // pausing Spotify mustn't bring back a song linnotch played an hour ago.
  const lastPlayed = useRef<"local" | "system">("local");
  if (local.media?.playing) lastPlayed.current = "local";
  else if (system.media?.playing) lastPlayed.current = "system";
  const player = (lastPlayed.current === "local" ? local.media : !system.media && local.media) ? local : system;
  // A timer or alarm pauses whatever's playing so it can be heard, and plays it again once its
  // pop-up has gone.
  const pausedFor = useRef<"local" | "system" | null>(null);
  ring.current = () => {
    const which = local.media?.playing ? "local" : system.media?.playing ? "system" : null;
    if (!which) return;
    (which === "local" ? local : system).control("toggle");
    pausedFor.current = which;
  };
  useEffect(() => {
    const which = pausedFor.current;
    if (flash?.kind === "timer" || !which) return;
    pausedFor.current = null;
    const p = which === "local" ? local : system;
    if (!p.media?.playing) p.control("toggle");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flash?.kind]);
  const playing = player.media?.playing ? player.media : null;
  const modes = useModes({
    dnd, setDnd, awake, tools, show, hush,
    pauseMusic: () => [local, system].forEach((p) => p.media?.playing && p.control("toggle")),
  });
  // Updates restart the island, so automatic ones wait until it's closed, its own player is quiet
  // and no file is being converted.
  const updater = useUpdater(() => !hovered && !local.media?.playing && stage.kind !== "converting", useCallback((version: string) => show({ kind: "update", version }), [show]));

  // What opens on a click: the tab chosen in Settings, or the last one used. Automatic (also when that
  // tab is hidden): Now playing during a song, else System, else (System hidden) the timer, else the
  // first tab in the dock.
  const lastTab = useRef(load(LAST_TAB) as HoverTab | null);
  const chosen = dockTabs.opensOn === "last" ? lastTab.current : dockTabs.opensOn === "auto" ? null : dockTabs.opensOn;
  const defaultTab: HoverTab = dockTabs.list.find((t) => t.id === chosen)?.id ?? (player.media && dockTabs.shown("music") ? "music"
    : dockTabs.shown("system") ? "system"
    : dockTabs.shown("timer") ? "timer" : dockTabs.list[0].id);
  const [tab, setTab] = useState<HoverTab>(defaultTab);
  const [section, setSection] = useState<MusicSection>(dockTabs.music);
  // Chosen in Settings: from then on the Music tab shows that.
  useEffect(() => setSection(dockTabs.music), [dockTabs.music]);
  // A text file dropped on the notes tile, for the Notes tab to open.
  const [noteToOpen, setNoteToOpen] = useState<{ path: string; nonce: number } | null>(null);
  const [over, setOver] = useState(false);
  // The cursor is close to the resting notch. Rust reports it from the notch's centre (17px down).
  const [near, setNear] = useState(false);
  const cursorY = useRef(0); // in the window
  const isNear = useRef((_x: number, _y: number, _was: boolean): boolean => false);
  // The cursor is on the pop-up: a notification or screenshot stays, as a card with its actions.
  const [onPopup, setOnPopup] = useState(false);
  const [held, setHeld] = useState<Flash | null>(null);
  const [swiping, setSwiping] = useState(false);
  useEffect(() => {
    if (!over) {
      setMenu(null);
      setOnPopup(false);
    } else if (cursorY.current >= DROP_GAP) setOnPopup(true);
  }, [over]);
  useEffect(() => {
    if (!touched) setOpened(false);
  }, [touched]);
  const visited = useRef(false);
  // Pick the tab when the island opens, from what's playing right then (a song -> Now playing).
  // Deciding on close went stale when the player briefly reported nothing between songs.
  // A shortcut picks its own tab, so it's left alone.
  useEffect(() => {
    if (!hovered || forced) return;
    setTab(defaultTab);
    setSection(dockTabs.music);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hovered]);
  useEffect(() => {
    if (!hovered || lastTab.current === tab) return;
    lastTab.current = tab;
    save(LAST_TAB, tab);
  }, [tab, hovered]);
  useEffect(() => {
    if (tab === "notifications" && hovered) markRead();
  }, [tab, hovered, unread, markRead]);
  useEffect(() => {
    if (!forced) return void (visited.current = false);
    if (over) return void (visited.current = true);
    if (visited.current) return setForced(false);
    const id = setTimeout(() => setForced(false), 6000);
    return () => clearTimeout(id);
  }, [forced, over]);

  const closeMenu = useCallback(() => setMenu(null), []);
  // The screen tools: the island gets out of the way, and says what was copied afterwards.
  const grab = useCallback((what: Tool) => {
    setForced(false);
    setOpened(false);
    invoke("grab_start", { kind: what }).catch((e) => show({ kind: "grab", what, text: "", error: String(e) }));
  }, [show]);
  const onShortcut = useRef((_: string) => {});
  onShortcut.current = (action) => {
    // The same shortcut again closes what it opened.
    const open = (t: HoverTab, s: MusicSection = dockTabs.music) => {
      if (forced && tab === t && (t !== "music" || section === s)) return setForced(false);
      setTab(t);
      setSection(s);
      setForced(true);
    };
    if (action === "toggle" || action === "next" || action === "previous") {
      if (player.media) player.control(action);
    } else if (action === "open") {
      if (forced) setForced(false);
      else open(defaultTab);
    } else if (action === "mic") {
      invoke<boolean>("mic_mute", { on: null }).then((muted) => show({ kind: "mic", muted }), (e) => show({ kind: "mic", muted: false, error: String(e) }));
    } else if (action === "library") open("music", "songs");
    else if (action === "timer") open("timer");
    else if (action === "radio") open("music", "radio");
    else if (action === "clipboard") open("clipboard");
    else if (action === "shelf") open("shelf");
    else if (action === "text" || action === "colour") grab(action);
    else if (action === "dev" && devTab.on) open("dev");
  };
  // CPU/RAM only while you're looking at them or something heavy is running.
  // Turning the Developer tab off while it's open goes back to the tab hovering opens.
  useEffect(() => {
    if (!devTab.on && tab === "dev") setTab(defaultTab);
  }, [devTab.on, tab]);
  const meters = useMeters((hovered && tab === "dev") || dev.running.length > 0);
  // Under a fullscreen video or game nothing needs to move.
  useEffect(() => pauseMoving(hidden), [hidden]);
  const [contentRef, contentHeight] = useMeasured();
  const [trayRef, trayHeight] = useMeasured();
  const [restRef, restWidth] = useMeasured("offsetWidth");

  useEffect(() => {
    const unlisten = [
      listen<boolean>("hover", (e) => setTouched(e.payload)),
      listen<boolean>("over", (e) => setOver(e.payload)),
      listen<[number, number]>("cursor", ({ payload: [x, y] }) => {
        cursorY.current = y + COLLAPSED.height / 2;
        setNear((was) => isNear.current(x, y, was));
      }),
      listen<string>("shortcut", (e) => onShortcut.current(e.payload)),
      listen<{ what: Tool; text: string; error: string | null }>("grabbed", (e) => show({ kind: "grab", ...e.payload })),
      listen<boolean>("hidden", (e) => setHidden(e.payload)),
      listen<number>("progress", (e) => setStage((s) => (s.kind === "converting" ? { ...s, progress: e.payload } : s))),
      listen<boolean>("shift", (e) => setShift(e.payload)),
      listen<boolean>("ctrl", (e) => setCtrl(e.payload)),
      getCurrentWebview().onDragDropEvent(({ payload }) => {
        // A screenshot being dragged out of the shelf passes over the island first; that's not a drop for us.
        if (draggingOut.current) return;
        // Text or a link being dragged has no files in it: nothing to do with it here.
        if (payload.type === "enter") {
          setDragging(payload.paths.length > 0);
          setDragPaths(payload.paths);
        } else if (payload.type !== "over") setDragging(false);
        if (payload.type === "enter" || payload.type === "over") setDragPoint(payload.position);
        if (payload.type === "drop") onDrop.current(payload.paths, payload.position);
      }),
    ];
    return () => unlisten.forEach((p) => p.then((off) => off()));
  }, []);

  async function start(path: string, info: FileInfo, preset: Preset, get = false) {
    if (get) {
      setStage({ kind: "converting", path, info, preset, progress: null, getting: true });
      try {
        await invoke("ffmpeg_install");
      } catch (e) {
        return setStage({ kind: "error", message: String(e), path, info, again: preset });
      }
    }
    setStage({ kind: "converting", path, info, preset, progress: null });
    try {
      if (!get && (await invoke<boolean>("ffmpeg_missing"))) return setStage({ kind: "needs", path, info, preset });
      const { out, size } = await invoke<{ out: string; size: number }>("convert_file", { path, preset: preset.id });
      setStage({ kind: "done", path, info, out, size });
    } catch (e) {
      setStage({ kind: "error", message: String(e), path, info });
    }
  }

  // A drop opens the item in the app tile under the cursor, or keeps it in the tray; with Shift, converts it to the format tile's format.
  const onDrop = useRef((_paths: string[], _at: { x: number; y: number }) => {});
  onDrop.current = (paths, at) => {
    const path = paths[0];
    if (!path) return;
    if (ctrl) {
      pins.add(paths);
      setTab("pins");
      setForced(true);
      return;
    }
    const id = appAt(at.x / devicePixelRatio, at.y / devicePixelRatio);
    if (shift) {
      const preset = id?.startsWith(CONVERT) && dragInfo?.presets.find((p) => CONVERT + p.id === id);
      if (preset && dragInfo && stage.kind !== "converting") start(path, dragInfo, preset);
      return;
    }
    const app = openWithApps?.find((a) => a.id === id);
    if (!app) {
      files.add(paths);
      openTab("tray");
      return;
    }
    if (app.id === ISLAND_NOTES) {
      setNoteToOpen({ path, nonce: Date.now() });
      setTab("notes");
      setForced(true);
      return;
    }
    if (app.id === ISLAND_PLAYER) {
      invoke<Track[]>("read_tracks", { paths })
        .then((tracks) => tracks.length && local.playList(tracks, 0))
        .catch((e) => show({ kind: "opened", app: app.name, error: String(e) }));
      return;
    }
    invoke("open_with", { path, id: app.id })
      .then(() => show({ kind: "opened", app: app.name }))
      .catch((e) => show({ kind: "opened", app: app.name, error: String(e) }));
  };

  const close = () => setStage({ kind: "idle" });
  const openTab = (t: HoverTab) => {
    setTab(t);
    setForced(true);
  };
  const hide = () => {
    tuck.set(true);
    setOpened(false);
    setForced(false);
    // The cursor is on the menu, not at the edge: don't show the bend until Rust says otherwise.
    setOver(false);
  };
  // A running conversion doesn't hold the island open: it shrinks to a progress ring in the notch.
  const converting = stage.kind === "converting" ? stage : null;
  const stagePinned = stage.kind !== "idle" && !converting;
  const pinned = stagePinned || forced || editing;
  const resting = (stage.kind === "idle" || converting) && !hovered && !dragging;
  const openWith = dragging && !shift && !ctrl;
  // Without Kit there's nothing to see at rest, so the notch goes too; unlike "Hide the notch" every pop-up still comes.
  const kitOut = skin.skin === "kit" && isOut(kit);
  // The pop-up that's up. What the cursor is on stays: nothing takes its place.
  const lastDrop = useRef<"card" | "flash" | "notes" | null>(null);
  const cards = !quiet && deck.cards.length > 0;
  const drop = !resting ? null : held ? "card" : cards && (!flash || (onPopup && lastDrop.current === "notes")) ? "notes" : flash ? "flash" : null;
  lastDrop.current = drop;
  deck.reading.current = onPopup && drop === "notes";
  useDeckTimer(deck, drop === "flash" || drop === "card" || onPopup);
  const up = drop === "card" ? held : drop === "flash" ? flash : null;
  // The notch is out of the way from before the drop falls until it's back up.
  const [dropOut, setDropOut] = useState(false);
  if (drop && !dropOut) setDropOut(true);
  const view = resting ? (tucked || kitOut || near || over || drop || dropOut ? "tucked" : "collapsed") : openWith ? "openwith" : dragging && ctrl ? "pin" : dragging ? "convert" : stage.kind === "idle" ? "hint" : stage.kind;
  // The tabs, as a bar under the island or as dots at its side, which makes it a little wider.
  const { nav } = dockTabs;
  const railed = view === "hint" && !dragging && nav.style === "dots";
  const navItems: RailItem<HoverTab>[] = dockTabs.list.map((t) => ({
    ...t, badge: t.id === "notifications" ? unread : t.id === "dev" ? dev.waiting.length : 0,
    busy: (t.id === "timer" && !!tools.tool) || (t.id === "tray" && files.items.length > 0) || (t.id === "controls" && awake.until !== null),
  }));
  const [railHold, setRailHold] = useState(0);
  // Which way the next tab comes in: from where it is among the others.
  const from = useRef({ tab, way: 1 });
  if (from.current.tab !== tab) {
    const place = (t: HoverTab) => dockTabs.list.findIndex((x) => x.id === t);
    from.current = { tab, way: place(tab) >= place(from.current.tab) ? 1 : -1 };
  }
  const slide = nav.style === "dots" ? { x: 0, y: from.current.way * 14 } : { x: from.current.way * 14, y: 0 };
  // The resting notch is drawn at the size chosen in Settings.
  const rest = { width: (restWidth || 76) * look.scale, height: (look.pill ? PILL_HEIGHT : COLLAPSED.height) * look.scale };
  const size =
    view === "collapsed"
      ? rest
      : view === "tucked" ? { width: 120, height: COLLAPSED.height }
      : { width: WIDTH[view] + (railed ? RAIL_ROOM : 0), height: contentHeight || COLLAPSED.height };
  const kind = "info" in stage && stage.info?.kind ? stage.info.kind : "none";
  const accent = view === "hint" && player.media ? player.color : ACCENT[kind];
  // The format list opens as a separate card under the notch.
  const tray = stage.kind === "ready" && stage.info.presets.length > 0 ? stage : null;
  // The open hover view gets the floating dock underneath instead.
  const dock = view === "hint" && !dragging && nav.style === "bar";
  // A pill floats under the edge by as much as the pop-ups; the strip above it still counts as the island,
  // or the mouse would leave it on the way down from the edge.
  const gap = look.pill ? DROP_GAP : 0;
  isNear.current = (x, y, was) => {
    const by = was ? NEAR_OUT : NEAR;
    return Math.abs(x) < rest.width / 2 + by && y < gap + rest.height - COLLAPSED.height / 2 + by;
  };
  const hitHeight = gap + size.height + ((tray || dock) && trayHeight ? TRAY_GAP + trayHeight : 0);
  const hitWidth = tray ? Math.max(size.width, TRAY_WIDTH) : size.width;
  // While the cursor is on the open island, the area that catches it never shrinks: switching to
  // a shorter tab would otherwise pull the dock out from under the cursor and close the island.
  const peak = useRef({ width: 0, height: 0 });
  peak.current = hovered && !stagePinned
    ? { width: Math.max(peak.current.width, hitWidth), height: Math.max(peak.current.height, hitHeight) }
    : { width: hitWidth, height: hitHeight };
  // The pop-up's own area. While a card is dragged it's the whole width: the mouse must not get lost.
  const [dropSize, setDropSize] = useState({ width: 0, height: 0 });
  const onDropSize = useCallback((width: number, height: number) => setDropSize({ width, height }), []);
  const dropPeak = useRef({ width: 0, height: 0 });
  dropPeak.current = !drop ? { width: 0, height: 0 } : !onPopup ? dropSize
    : { width: Math.max(dropPeak.current.width, dropSize.width), height: Math.max(dropPeak.current.height, dropSize.height) };
  const dropBox = !drop || !dropPeak.current.height ? null : {
    width: swiping ? innerWidth : dropPeak.current.width,
    top: DROP_GAP,
    height: dropPeak.current.height + (swiping ? 60 : 0),
  };
  const dropKey = drop === "notes" ? "notes" : up ? up.kind : null;
  useEffect(() => {
    if (!onPopup || !drop) setHeld(null);
    else if (drop === "flash" && flash && hasCard(flash)) setHeld(flash);
  }, [onPopup, drop, flash]);
  const heldDone = () => {
    setHeld(null);
    endFlash();
  };
  /** Opens the island from a pop-up. It starts out catching the mouse where the pop-up was: the cursor is
      still there, and the island is only just growing towards it. */
  const openFrom = (tab?: HoverTab) => {
    if (dropBox) peak.current = { width: dropBox.width, height: dropBox.top + dropBox.height };
    heldDone();
    if (tab) openTab(tab);
    else setOpened(true);
  };
  // The notifications are put away when they may not show, and once the island has been opened.
  const { clear: clearDeck } = deck;
  useEffect(() => {
    if (quiet || hovered) clearDeck();
  }, [quiet, hovered, deck.cards, clearDeck]);
  const items: MenuItem[] = [
    tucked ? { icon: "eye", label: "Always show the notch", onClick: () => tuck.set(false) }
      : { icon: "up", label: "Hide the notch", onClick: hide },
    { icon: "settings", label: "Settings", onClick: () => openTab("settings") },
    { icon: "bell", label: "Notifications", onClick: () => openTab("notifications") },
    { icon: "dnd", label: "Do Not Disturb", checked: dnd, onClick: toggleDnd },
    ...(kit.out.on && skin.skin === "kit" ? [{ icon: "paw" as const, label: isOut(kit) ? "Call Kit back" : "Let Kit out", onClick: () => companion.out({ mode: isOut(kit) ? "home" : "roam" }) }] : []),
    ...(modes.active ? [{ icon: modes.active.icon, label: `Turn off ${modes.active.name}`, onClick: () => void modes.end() }] : []),
    { icon: "power", label: "Quit linnotch", line: true, danger: true, onClick: () => invoke("quit").catch(() => {}) },
  ];
  // At rest only the very edge catches the cursor, then the bend.
  const bend = view === "tucked" && over && !drop && !dropOut;
  // With a pop-up there, the strip above it still opens the island.
  const catches = view !== "tucked" && view !== "collapsed" ? peak.current : bend ? BEND : drop ? { width: EDGE.width, height: DROP_GAP } : EDGE;
  // The menu can reach outside the island, and the cursor has to be able to follow it there. The
  // area is centred, so it grows on both sides.
  const box = menu && menuBox(menu, items);
  const reportWidth = box ? Math.max(catches.width, 2 * Math.max(innerWidth / 2 - box.left, box.left + box.width - innerWidth / 2) + 16) : catches.width;
  const reportHeight = box ? Math.max(catches.height, box.top + box.height + 8) : catches.height;

  // Rust hit-tests the cursor against these boxes (notch + tray/dock, and the pop-up), and keeps
  // the island open while pinned.
  useEffect(() => {
    invoke("set_pill", { width: reportWidth, height: reportHeight, pinned, drop: dropBox }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reportWidth, reportHeight, pinned, dropBox?.width, dropBox?.top, dropBox?.height]);

  const small = view === "collapsed" || view === "tucked";
  const radius = small ? (look.pill ? rest.height / 2 : 14 * look.scale) : 26;
  const topRadius = look.pill ? radius : 0;
  // Kit concentrates on a running task, bobs to music, else just hangs out.
  const mood: Mood = dev.running.length ? "focus" : playing ? "music" : "idle";
  const face = faceOf(mood, battery, Date.now());
  useKitOut(skin.skin, face, player.color);
  const conversion = converting ? { progress: converting.progress, color: accent } : null;

  return (
    <SkinContext.Provider value={skin.skin}>
    <MoodContext.Provider value={{ mood: face, accent: player.color }}>
    <TooltipLayer active={over}>
    {/* As high as the window: the page clips what is outside this, and pop-ups hang below the notch. */}
    <div className="relative flex min-h-screen flex-col items-center" style={{ gap: TRAY_GAP }}
      onClick={(e) => drop && e.clientY < DROP_GAP && openFrom()}
      onContextMenu={(e) => {
        // Text boxes keep their own menu (paste, spelling).
        if ((e.target as HTMLElement).closest("input:not([type=range]), textarea")) return;
        e.preventDefault();
        setMenu({ x: e.clientX, y: e.clientY });
      }}>
      <IslandMenu at={menu} items={items} onClose={closeMenu} />
      <Bend shown={bend} onClick={() => setOpened(true)} />
      <Drop id={dropKey} middle={up?.kind === "volume" || up?.kind === "brightness" ? 20 : 30} wait={tucked || kitOut || near ? 0 : 0.1}
        quick={up?.kind === "volume" || up?.kind === "brightness"} atOnce={!resting} hidden={hidden} onGone={() => setDropOut(false)}>
        <div onPointerEnter={() => setOnPopup(true)}>
          {drop === "notes" ? <NoteStack deck={deck} notes={notes} open={onPopup} onSize={onDropSize} onSwiping={setSwiping} /> : up && (
            <DropPill width={dropWidth(up, drop === "card")} color={up.kind === "track" ? player.color : flashColor(up)} content={drop!} onSize={onDropSize}
              onClick={drop === "card" || hasCard(up) ? undefined : () => openFrom(TAB_OF[up.kind])}>
              {drop === "card" ? (
                up.kind === "screenshot" ? <ShotCard shot={up} onTask={(t) => (setShotTask(t), openFrom("shelf"))} />
                  : up.kind === "download" ? <DownloadCard download={up} onDone={heldDone} />
                  : up.kind === "dev" && <DevCard flash={up.dev} onDone={heldDone} />
              ) : up.kind === "track" ? <TrackFlash player={player} /> : up.kind === "screenshot" ? <ShotFlash shot={up} /> : up.kind === "download" ? <DownloadFlash download={up} /> : up.kind === "update" ? <UpdateFlash version={up.version} /> : up.kind === "focus" ? <FocusFlash app={up.app} /> : up.kind === "dev" ? <DevFlashView flash={up.dev} /> : <FlashView flash={up} />}
            </DropPill>
          )}
        </div>
      </Drop>
      {/* The notch hangs from the top edge of the screen: square top, rounded bottom, curved ears. A pill
          floats under it, and goes up over the edge to get out of the way. */}
      <motion.div className="relative" style={{ transformOrigin: "50% 0%" }} initial={false}
        animate={{ opacity: hidden ? 0 : 1, marginTop: gap, y: look.pill && view === "tucked" ? -gap - COLLAPSED.height : 0,
          scaleX: view === "tucked" ? 0.7 : 1, scaleY: view !== "tucked" ? 1 : look.pill ? 0.7 : 0 }}
        transition={{ default: SPRING, opacity: { duration: 0.12 } }}>
        <motion.div initial={false} animate={{ opacity: look.pill ? 0 : 1 }} transition={{ duration: 0.1 }} aria-hidden><Ear side="left" /><Ear side="right" /></motion.div>
      <motion.div
        className="relative overflow-hidden bg-black text-white"
        initial={false}
        style={{ boxShadow: look.pill ? DROP_RING : undefined }}
        animate={{ ...size, borderTopLeftRadius: topRadius, borderTopRightRadius: topRadius, borderBottomLeftRadius: radius, borderBottomRightRadius: radius }}
        transition={SPRING}
      >
        {/* Soft glow in the colour of what's shown. It rises from the bottom so the top edge stays
            pure black and joins the ears seamlessly. */}
        <motion.div className="pointer-events-none absolute inset-0"
          animate={{ opacity: view === "hint" ? (tab === "music" && player.media ? 1 : 0) : view === "collapsed" || view === "tucked" || kind === "none" ? 0 : 1 }}
          style={{ background: `radial-gradient(90% 80% at 0% 100%, color-mix(in srgb, ${accent} 18%, transparent), transparent 70%)` }} />

        <AnimatePresence initial={false}>
          <motion.div
            key={view}
            ref={view === "collapsed" || view === "tucked" ? undefined : contentRef}
            className="absolute left-1/2 top-0 -translate-x-1/2"
            style={{ width: size.width }}
            initial={{ opacity: 0, filter: "blur(6px)", scale: 0.97 }}
            animate={{ opacity: 1, filter: "blur(0px)", scale: 1, transition: { delay: 0.06, duration: 0.22 } }}
            exit={{ opacity: 0, filter: "blur(6px)", transition: { duration: 0.12 } }}
          >
            {view === "collapsed" && (
              <div style={{ zoom: look.scale }}>
              <Collapsed ref={restRef} pill={look.pill} battery={battery} privacy={privacy} event={event} tools={tools} conversion={conversion}
                mood={mood} accent={player.color}
                bars={playing ? <Bars playing color={player.color} /> : undefined}
                modeChip={<ModeChip mode={modes.active} />}
                dev={<DevChip dev={dev} meters={meters} />} />
              </div>
            )}

            {view === "openwith" && (
              <OpenWithView paths={dragPaths} apps={openWithApps} point={dragAt} />
            )}
            {view === "pin" && <PinDropView count={dragPaths.length} />}
            {view === "convert" && (
              <ConvertView paths={dragPaths} point={dragAt} accent={ACCENT[dragInfo?.kind ?? "none"]}
                busy={!!converting} formats={dragInfo?.presets ?? (looksLikeFile(dragPaths[0]) ? null : [])} />
            )}

            {view === "hint" && !dragging && (
              <div className="flex flex-col gap-3 p-3" style={railed ? railStyle(nav.side, railLength(navItems.length), railHold) : undefined}>
                <AnimatePresence mode="popLayout" initial={false} custom={slide}>
                  <motion.div key={tab} className="flex grow flex-col" custom={slide} variants={TAB_MOVE} initial="from" animate="here" exit="gone">
                    {tab === "music" && <MusicView section={section} onSection={setSection} player={player} local={local} library={library} radio={radio} recents={recents} playlists={playlists} />}
                    {tab === "timer" && <TimerView tools={tools} bars={playing ? <Bars playing color={player.color} /> : undefined} />}
                    {tab === "system" && <SystemView />}
                    {tab === "tray" && <TrayView tray={files} />}
                    {tab === "controls" && <ControlsView awake={awake} dnd={dnd} onDnd={toggleDnd} micUsers={privacy.mic} modes={modes} />}
                    {tab === "clipboard" && <ClipboardView clips={clips} />}
                    {tab === "notifications" && <NotificationsView store={notes} dnd={dnd} onDnd={toggleDnd} />}
                    {tab === "shelf" && <ShelfView shots={shots} task={shotTask} onTaskDone={shotTaskDone} onEditing={onEditing} onGrab={grab} />}
                    {tab === "pins" && <PinsView pins={pins} />}
                    {tab === "notes" && <NotesView open={noteToOpen} onOpened={() => setNoteToOpen(null)} />}
                    {tab === "dev" && <DevView dev={dev} github={github} meters={meters} />}
                    {tab === "settings" && <SettingsView updater={updater} skin={skin} look={look} tuck={{ tucked, set: (on) => (setOpened(true), tuck.set(on)) }} tabs={dockTabs} onOpenTab={setTab} />}
                  </motion.div>
                </AnimatePresence>
              </div>
            )}

            {stage.kind === "ready" && view === "ready" && (
              <div className="flex flex-col gap-3.5 p-4">
                <FileHeader path={stage.path} info={stage.info} onClose={close} />
                {stage.info.presets.length === 0 && (
                  <p className="text-[13px] text-white/60">This file type can't be converted yet.</p>
                )}
              </div>
            )}

            {stage.kind === "needs" && view === "needs" && (
              <div className="flex flex-col gap-3.5 p-4">
                <div className="flex items-center gap-3">
                  <Tile icon="download" color={accent} />
                  <div className="min-w-0 flex-1">
                    <div className="text-[14px] font-medium">One download first</div>
                    <div className="text-[12px] text-white/55">Converting uses FFmpeg, a free program (105 MB). Only this once; your file never leaves this PC.</div>
                  </div>
                </div>
                <div className="flex gap-2">
                  <Button accent={accent} onClick={() => start(stage.path, stage.info, stage.preset, true)}>Download and convert</Button>
                  <div className="flex-1" />
                  <Button onClick={close}>Not now</Button>
                </div>
              </div>
            )}

            {stage.kind === "converting" && view === "converting" && (
              <div className="flex flex-col gap-3 p-4">
                <div className="flex items-center gap-3">
                  <Tile icon={ICON[kind]} color={accent} />
                  <div className="min-w-0 flex-1">
                    <div className="text-[14px] font-medium">{stage.getting ? "Downloading FFmpeg" : `Converting to ${stage.preset.label}`}</div>
                    <div className="truncate text-[12px] text-white/50">{fileName(stage.path)}</div>
                  </div>
                  <span className="text-[20px] font-semibold tabular-nums" style={{ color: accent }}>
                    {stage.progress === null ? "" : `${Math.round(stage.progress * 100)}%`}
                  </span>
                </div>
                <ProgressBar progress={stage.progress} color={accent} />
              </div>
            )}

            {stage.kind === "done" && view === "done" && (
              <div className="flex flex-col gap-3.5 p-4">
                <div className="flex items-center gap-3">
                  <Tile icon="check" color={accent} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[14px] font-medium">Saved {fileName(stage.out)}</div>
                    <div className="text-[12px] text-white/50">
                      {formatSize(stage.info.size)} → {formatSize(stage.size)}
                      {stage.info.size > 0 && (
                        <span style={{ color: stage.size <= stage.info.size ? accent : undefined }}>
                          {" · "}
                          {stage.size <= stage.info.size ? "−" : "+"}
                          {Math.abs(Math.round((1 - stage.size / stage.info.size) * 100))}%
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                <div className="flex gap-2">
                  <Button accent={accent} onClick={() => invoke("reveal", { path: stage.out }).catch(() => {})}>Show in folder</Button>
                  <Button onClick={() => setStage({ kind: "ready", path: stage.path, info: stage.info })}>Another format</Button>
                  <div className="flex-1" />
                  <Button onClick={close}>Done</Button>
                </div>
              </div>
            )}

            {stage.kind === "error" && view === "error" && (
              <div className="flex flex-col gap-3.5 p-4">
                <div className="flex items-center gap-3">
                  <Tile icon="alert" color="#ff6b6b" />
                  <div className="min-w-0 flex-1">
                    <div className="text-[14px] font-medium">{stage.again ? "Couldn't get FFmpeg" : "Conversion failed"}</div>
                    <div className="line-clamp-2 text-[12px] text-white/55">{stage.message}</div>
                  </div>
                </div>
                <div className="flex gap-2">
                  {stage.path && stage.info && stage.again ? (
                    <Button onClick={() => start(stage.path!, stage.info!, stage.again!, true)}>Try again</Button>
                  ) : stage.path && stage.info && (
                    <Button onClick={() => setStage({ kind: "ready", path: stage.path!, info: stage.info! })}>Try another format</Button>
                  )}
                  <div className="flex-1" />
                  <Button onClick={close}>Close</Button>
                </div>
              </div>
            )}
          </motion.div>
        </AnimatePresence>
        <AnimatePresence>
          {railed && <Rail key={nav.side} items={navItems} tab={tab} side={nav.side} point={nav.point} height={size.height} over={over} hidden={hidden} onChange={setTab} onHold={setRailHold} />}
        </AnimatePresence>
      </motion.div>
      </motion.div>

      <AnimatePresence>
        {tray && (
          <motion.div
            key="tray"
            ref={trayRef}
            style={{ width: TRAY_WIDTH }}
            animate={{ opacity: hidden ? 0 : 1 }}
            exit={{ opacity: 0, y: -10, filter: "blur(6px)", transition: { duration: 0.15 } }}
          >
            <FormatRow info={tray.info} onPick={(p) => start(tray.path, tray.info, p)} />
          </motion.div>
        )}
        {dock && (
          <motion.div
            key="dock"
            ref={trayRef}
            initial={{ opacity: 0, y: -8, scale: 0.96 }}
            animate={{ opacity: hidden ? 0 : 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.96, filter: "blur(4px)", transition: { duration: 0.14 } }}
            transition={{ type: "spring", stiffness: 420, damping: 30 }}
          >
            <Dock items={navItems} tab={tab} point={nav.point} onChange={setTab} />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
    </TooltipLayer>
    </MoodContext.Provider>
    </SkinContext.Provider>
  );
}
