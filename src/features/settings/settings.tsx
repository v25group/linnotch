// The Settings tab: General (starting, hiding, updates from src-tauri/src/update.rs),
// Look (look.tsx), Kit (kit.tsx), Tabs (tabs.tsx) and the keyboard shortcuts.
// Updates install on their own by default, but only while the island is idle; the new version
// says "Update completed" when it starts.
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { motion } from "motion/react";
import { Icon, type IconName } from "../../components/icons";
import { Switch } from "../../components/controls";
import { Now, Sections } from "../../components/dial";
import { useTip } from "../../components/tooltip";
import { load, save } from "../../lib/storage";
import { ShortcutsView } from "./shortcuts";
import { Choice, LookPane, Row, type Look } from "./look";
import { KitPane } from "./kit";
import { useCompanion } from "../../island/companion";
import { TabsPanel, type DockTabs, type HoverTab } from "./tabs";
import logo from "../../assets/linnotch.png";
import type { Tucked } from "../../island/hide";
import { Kit, type useSkin } from "../../island/kit";

type Update = { version: string; notes: string; size: number };
type Status =
  | { kind: "idle" } | { kind: "checking" } | { kind: "latest" } | { kind: "error"; message: string }
  | { kind: "available"; update: Update } | { kind: "downloading"; update: Update; progress: number } | { kind: "installing" };

const AUTO_KEY = "island.autoUpdate";
const VERSION_KEY = "island.lastVersion";
const FIRST_CHECK_MS = 20_000;
const CHECK_EVERY_MS = 6 * 60 * 60_000;

const link = (url: string) => () => invoke("open_url", { url }).catch(() => {});

/** `idle` says whether now is a good moment to restart (island closed, nothing playing). */
export function useUpdater(idle: () => boolean, onUpdated: (version: string) => void) {
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [auto, setAuto] = useState(() => load(AUTO_KEY) !== "0");
  const ready = useRef({ idle, auto });
  ready.current = { idle, auto };

  // A version different from last run's means an update just landed (by us or by hand).
  useEffect(() => {
    const last = load(VERSION_KEY);
    save(VERSION_KEY, __APP_VERSION__);
    if (last && last !== __APP_VERSION__) onUpdated(__APP_VERSION__);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const check = useCallback(async () => {
    setStatus((s) => (s.kind === "downloading" || s.kind === "installing" ? s : { kind: "checking" }));
    try {
      const update = await invoke<Update | null>("update_check");
      setStatus((s) => (s.kind === "downloading" || s.kind === "installing" ? s : update ? { kind: "available", update } : { kind: "latest" }));
    } catch (e) {
      // A failed check says nothing about an install already under way.
      setStatus((s) => (s.kind === "downloading" || s.kind === "installing" ? s : { kind: "error", message: String(e) }));
    }
  }, []);

  const install = useCallback(async (update: Update) => {
    setStatus({ kind: "downloading", update, progress: 0 });
    const off = await listen<number>("update-progress", (e) => setStatus({ kind: "downloading", update, progress: e.payload }));
    try {
      await invoke("update_install");
      setStatus({ kind: "installing" }); // the installer closes the island from here
    } catch (e) {
      setStatus({ kind: "error", message: String(e) });
    } finally {
      off();
    }
  }, []);

  useEffect(() => {
    const first = setTimeout(check, FIRST_CHECK_MS);
    const every = setInterval(check, CHECK_EVERY_MS);
    return () => { clearTimeout(first); clearInterval(every); };
  }, [check]);

  // Automatic installs wait for a quiet moment, checked once a minute.
  const pending = status.kind === "available" ? status.update : null;
  useEffect(() => {
    if (!pending) return;
    const tryNow = () => ready.current.auto && ready.current.idle() && install(pending);
    tryNow();
    const id = setInterval(tryNow, 60_000);
    return () => clearInterval(id);
  }, [pending, install]);

  const toggleAuto = () => setAuto((on) => {
    save(AUTO_KEY, on ? "0" : "1");
    return !on;
  });
  return { status, auto, toggleAuto, check, install };
}
export type Updater = ReturnType<typeof useUpdater>;

/** "Update completed": centred like the download pop-up, with Kit happy beside the title. */
export function UpdateFlash({ version }: { version: string }) {
  return (
    <div className="flex h-15 flex-col items-center justify-center gap-0.5 px-5 text-center">
      <div className="flex items-center gap-1.5 text-[13.5px] font-semibold">
        <Kit mood="happy" size={18} />
        Update completed
      </div>
      <div className="max-w-full truncate text-[11.5px] text-white/55">linnotch {version} is ready</div>
    </div>
  );
}

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

function UpdateCard({ updater }: { updater: Updater }) {
  const { status: s, auto, toggleAuto, check, install } = updater;
  const busy = s.kind === "checking" || s.kind === "downloading" || s.kind === "installing";
  const [icon, color, title, hint]: [IconName, string, string, string] =
    s.kind === "available" ? ["download", "#4fd18b", `linnotch ${s.update.version} is available`, `${mb(s.update.size)} · signed by V25Group`]
    : s.kind === "downloading" ? ["download", "#4fd18b", `Downloading ${s.update.version}…`, `${Math.round(s.progress * 100)}% of ${mb(s.update.size)}`]
    : s.kind === "installing" ? ["loading", "#4fd18b", "Installing…", "linnotch restarts in a moment"]
    : s.kind === "checking" ? ["loading", "rgb(255 255 255 / 0.6)", "Checking for updates…", "Looking at GitHub releases"]
    : s.kind === "latest" ? ["check", "#4fd18b", "You're up to date", `linnotch ${__APP_VERSION__} is the newest version`]
    : s.kind === "error" ? ["alert", "#ff6b6b", "Couldn't update", s.message]
    : ["refresh", "rgb(255 255 255 / 0.6)", "Updates", auto ? "Checked every few hours, installed when you're idle" : "Check whenever you like"];

  return (
    <div className="flex flex-col gap-2.5 rounded-2xl bg-white/5 p-2.5">
      <div className="flex items-center gap-2.5 px-1">
        <motion.span className="grid size-8 shrink-0 place-items-center rounded-full bg-white/8" style={{ color }}
          animate={busy && s.kind !== "downloading" ? { rotate: 360 } : { rotate: 0 }}
          transition={busy && s.kind !== "downloading" ? { repeat: Infinity, duration: 1, ease: "linear" } : { duration: 0 }}>
          <Icon name={icon} size={16} />
        </motion.span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[12.5px] font-medium">{title}</div>
          <div className="truncate text-[11px] text-white/40">{hint}</div>
        </div>
        {s.kind === "available" ? (
          <button onClick={() => install(s.update)} className="flex h-7 shrink-0 items-center rounded-full bg-white px-3 text-[12px] font-semibold text-black hover:brightness-90">
            Install now
          </button>
        ) : !busy && (
          <button onClick={check} className="flex h-7 shrink-0 items-center rounded-full bg-white/10 px-3 text-[12px] font-medium hover:bg-white/18">
            Check
          </button>
        )}
      </div>
      {s.kind === "downloading" && (
        <div className="mx-1 h-1 overflow-hidden rounded-full bg-white/10">
          <motion.div className="h-full rounded-full bg-(--tint)" animate={{ width: `${s.progress * 100}%` }} transition={{ duration: 0.2 }} />
        </div>
      )}
      <div className="flex items-center gap-2.5 px-1">
        <span className="min-w-0 flex-1 text-[11.5px] text-white/60">Install updates automatically</span>
        <Switch on={auto} onClick={toggleAuto} label="Install updates automatically" />
      </div>
    </div>
  );
}

function SwitchRow({ label, hint, on, onClick }: { label: string; hint: string; on: boolean | null; onClick: () => void }) {
  return (
    <div {...useTip(hint)} className="flex items-center gap-2 rounded-2xl bg-white/5 py-2.5 pr-2.5 pl-3.5">
      <div className="min-w-0 flex-1 truncate text-[12.5px] font-medium">{label}</div>
      <Switch on={!!on} disabled={on === null} onClick={onClick} label={label} />
    </div>
  );
}

/** Start with Windows is the same setting as the tray menu's check (src-tauri/src/lib.rs keeps them
    in step); Hide the notch is the same as the right-click menu's. */
function Switches({ tuck }: { tuck: Tucked }) {
  const [startup, setStartup] = useState<boolean | null>(null);
  useEffect(() => void invoke<boolean>("startup_get").then(setStartup).catch(() => {}), []);
  const flip = () => invoke<boolean>("startup_set", { on: !startup }).then(setStartup).catch(() => {});
  return (
    <div className="grid grid-cols-2 gap-2.5">
      <SwitchRow label="Start with Windows" hint="Open linnotch by itself when you sign in" on={startup} onClick={flip} />
      <SwitchRow label="Hide the notch" hint={"Touch the middle of the top edge,\nthen click the bend to open it"} on={tuck.tucked} onClick={() => tuck.set(!tuck.tucked)} />
    </div>
  );
}

function GeneralPane({ updater, tuck, tabs }: { updater: Updater; tuck: Tucked; tabs: DockTabs }) {
  return (
    <div className="flex flex-col gap-2.5">
      <Switches tuck={tuck} />
      <Row label="Music opens with">
        <Choice label="Player" on={tabs.music === "playing"} onClick={() => tabs.startMusic("playing")} />
        <Choice label="Lyrics" hint={"The words of the song that's playing.\nWithout one, the player"} on={tabs.music === "lyrics"} onClick={() => tabs.startMusic("lyrics")} />
      </Row>
      <UpdateCard updater={updater} />
      {/* What it is, who makes it, and where to report things. */}
      <div className="flex items-center gap-1.5 px-1 text-[11px] text-white/40">
        <img src={logo} alt="" className="size-5 rounded-md" draggable={false} />
        <span className="font-medium text-white/75">linnotch {__APP_VERSION__}</span>
        <span>by</span>
        <button onClick={link("https://www.v25group.com/")} className="hover:text-white/75">V25Group</button>
        <span className="flex-1" />
        <button onClick={link("https://github.com/v25group/linnotch")} className="hover:text-white/75">GitHub</button>
        <span>·</span>
        <button onClick={link("https://github.com/v25group/linnotch/issues")} className="hover:text-white/75">Report an issue</button>
      </div>
    </div>
  );
}

type Pane = "general" | "look" | "kit" | "tabs" | "shortcuts";
const PANES: { id: Pane; label: string; icon: IconName }[] = [
  { id: "general", label: "General", icon: "settings" },
  { id: "look", label: "Look", icon: "colour" },
  { id: "kit", label: "Kit", icon: "paw" },
  { id: "tabs", label: "Tabs", icon: "tabs" },
  { id: "shortcuts", label: "Shortcuts", icon: "keyboard" },
];

export function SettingsView({ updater, skin, look, tuck, tabs, onOpenTab }: {
  updater: Updater; skin: ReturnType<typeof useSkin>; look: Look; tuck: Tucked; tabs: DockTabs; onOpenTab: (id: HoverTab) => void;
}) {
  const [pane, setPane] = useState<Pane>("general");
  const { fresh } = useCompanion();
  return (
    <div className="flex flex-col gap-2.5 px-1">
      <div className="flex h-6 items-center justify-between gap-2">
        <div className="text-[13px] font-semibold">{pane === "general" ? "Settings" : PANES.find((p) => p.id === pane)!.label}</div>
        <Now />
        <Sections id="settings-pane" items={PANES} value={pane} onPick={setPane} counts={{ general: updater.status.kind === "available" ? 1 : 0, kit: +fresh }} />
      </div>
      {pane === "general" ? <GeneralPane updater={updater} tuck={tuck} tabs={tabs} />
        : pane === "look" ? <LookPane look={look} />
        : pane === "kit" ? <KitPane skin={skin} />
        : pane === "tabs" ? <TabsPanel tabs={tabs} onOpen={onOpenTab} /> : <ShortcutsView />}
    </div>
  );
}
