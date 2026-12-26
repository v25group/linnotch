// Which tabs the dock shows and in what order (Settings → Tabs), and which one the island opens on
// (Settings → General). Hidden tabs still open from that list, and from their
// shortcuts. Settings always stays (the list lives in it), and at least MIN_TABS stay in the dock.
// The Developer tab's switch is useDevEnabled (src/features/developer/dev.tsx), which also stops
// its background work.
import { useRef, useState } from "react";
import { Reorder } from "motion/react";
import { Switch } from "../../components/controls";
import { Icon, type IconName } from "../../components/icons";
import { useTip } from "../../components/tooltip";
import { load, save } from "../../lib/storage";
import { ordered, reorder, step } from "./order";

export type HoverTab = "system" | "controls" | "music" | "timer" | "clipboard" | "tray" | "notifications" | "shelf" | "notes" | "pins" | "dev" | "settings";

export const DOCK: { id: HoverTab; icon: IconName; label: string }[] = [
  { id: "system", icon: "system", label: "System" },
  { id: "controls", icon: "controls", label: "Controls" },
  { id: "music", icon: "audio", label: "Music" },
  { id: "timer", icon: "timer", label: "Timer" },
  { id: "clipboard", icon: "clipboard", label: "Clipboard" },
  { id: "tray", icon: "tray", label: "Tray" },
  { id: "notes", icon: "note", label: "Quick note" },
  { id: "notifications", icon: "bell", label: "Notifications" },
  { id: "shelf", icon: "shelf", label: "Screenshots" },
  { id: "pins", icon: "bookshelf", label: "Bookshelf" },
  { id: "dev", icon: "code", label: "Developer" },
  { id: "settings", icon: "settings", label: "Settings" },
];

const KEY = "island.hiddenTabs"; // hidden rather than shown, so tabs added later appear by themselves
const HIDDEN_AT_FIRST: HoverTab[] = ["pins"];
export const MIN_TABS = 4;
const MERGED = "island.musicMerged";
const ORDER = "island.tabOrder";
const OPENS = "island.opensOn";

/** What the island opens on: "auto" is the song that plays, else System; "last" the tab you used last. */
export type OpensOn = "auto" | "last" | HoverTab;

function loadOrder(): HoverTab[] {
  let saved: unknown = null;
  try {
    saved = JSON.parse(load(ORDER) ?? "null");
  } catch {
    // unreadable: the order a new install has
  }
  return ordered(saved, DOCK.map((t) => t.id));
}
const loadOpens = (): OpensOn => {
  const saved = load(OPENS);
  return saved === "last" || DOCK.some((t) => t.id === saved) ? (saved as OpensOn) : "auto";
};

function loadHidden(): HoverTab[] {
  let hidden: string[] = HIDDEN_AT_FIRST;
  try {
    const saved = JSON.parse(load(KEY) ?? "null");
    if (Array.isArray(saved)) hidden = saved;
  } catch {
    // unreadable: the tabs a new install shows
  }
  // Up to 1.0.0 Library and Radio were tabs of their own: Music stays hidden only if all three were.
  if (!load(MERGED)) {
    const all = ["music", "library", "radio"].every((id) => hidden.includes(id));
    hidden = hidden.filter((id) => id !== "library" && id !== "radio" && (id !== "music" || all));
    save(KEY, JSON.stringify(hidden));
    save(MERGED, "1");
  }
  return hidden as HoverTab[];
}

export function useDockTabs(dev: { on: boolean; toggle: () => void }) {
  const [hidden, setHidden] = useState<HoverTab[]>(loadHidden);
  const shown = (id: HoverTab) => (id === "dev" ? dev.on : !hidden.includes(id));
  const [order, setOrder] = useState<HoverTab[]>(loadOrder);
  const [opensOn, setOpensOn] = useState<OpensOn>(loadOpens);
  /** The dock's tabs, in its order. */
  const list = order.filter(shown).map((id) => DOCK.find((t) => t.id === id)!);
  const count = list.length;
  const arrange = (ids: HoverTab[]) => {
    const next = reorder(order, ids);
    save(ORDER, JSON.stringify(next));
    setOrder(next);
  };
  const openOn = (o: OpensOn) => (save(OPENS, o), setOpensOn(o));
  /** Whether its switch can be flipped: Settings can't go, and the dock keeps MIN_TABS. */
  const canToggle = (id: HoverTab) => id !== "settings" && (!shown(id) || count > MIN_TABS);
  const toggle = (id: HoverTab) => {
    if (!canToggle(id)) return;
    if (id === "dev") return dev.toggle();
    const next = shown(id) ? [...hidden, id] : hidden.filter((h) => h !== id);
    save(KEY, JSON.stringify(next));
    setHidden(next);
  };
  return { shown, list, canToggle, toggle, arrange, opensOn, openOn };
}
export type DockTabs = ReturnType<typeof useDockTabs>;

/** One tab in the strip. The tooltip sits on the inside: the strip needs the outside for dragging. */
function StripTab({ tab, box, onStep }: { tab: (typeof DOCK)[number]; box: React.RefObject<HTMLElement | null>; onStep: (by: -1 | 1) => void }) {
  const tip = useTip(tab.label);
  return (
    <Reorder.Item as="div" value={tab.id} dragConstraints={box} dragElastic={0.05} tabIndex={0} role="listitem" aria-label={`${tab.label}: drag, or use the arrow keys, to move it`}
      onKeyDown={(e: React.KeyboardEvent) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        onStep(e.key === "ArrowLeft" ? -1 : 1);
      }}
      whileDrag={{ scale: 1.12, backgroundColor: "#48484a", color: "#fff" }}
      className="relative h-7 min-w-0 max-w-10 flex-1 cursor-grab rounded-[10px] bg-[#232325] text-white/80 outline-none hover:text-white focus-visible:ring-1 focus-visible:ring-white/60 active:cursor-grabbing">
      <span {...tip} className="grid size-full place-items-center"><Icon name={tab.icon} size={15} /></span>
    </Reorder.Item>
  );
}

/** The dock's order on top. Below it every tab: its name opens it (hidden or not), its switch puts
    it in or out of the dock. */
export function TabsPanel({ tabs, onOpen }: { tabs: DockTabs; onOpen: (id: HoverTab) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const ids = tabs.list.map((t) => t.id);
  return (
    <div className="flex flex-col gap-2">
      <Reorder.Group ref={box} as="div" axis="x" role="list" aria-label="The dock's order" values={ids} onReorder={tabs.arrange}
        className="flex justify-center gap-1 rounded-2xl bg-white/5 p-1.5">
        {tabs.list.map((t) => <StripTab key={t.id} tab={t} box={box} onStep={(by) => tabs.arrange(step(ids, t.id, by))} />)}
      </Reorder.Group>
      <div className="px-1 text-[11px] text-white/40">Drag to change the order. Tap a name below to open it, even if it's hidden.</div>
      <div className="grid grid-cols-2 gap-1">
        {DOCK.map((t) => (
          <div key={t.id} className="flex h-7.5 items-center gap-1 rounded-xl bg-white/5 pr-2.5">
            <button onClick={() => onOpen(t.id)} className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-xl pl-2.5 text-left hover:bg-white/6">
              <span className={tabs.shown(t.id) ? "text-white/85" : "text-white/40"}><Icon name={t.icon} size={14} /></span>
              <span className={`truncate text-[12px] ${tabs.shown(t.id) ? "text-white/85" : "text-white/45"}`}>{t.label}</span>
            </button>
            <SwitchFor tab={t} tabs={tabs} />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Its tooltip says why it can't be switched off, when it can't. */
function SwitchFor({ tab, tabs }: { tab: (typeof DOCK)[number]; tabs: DockTabs }) {
  const can = tabs.canToggle(tab.id);
  const tip = useTip(can ? "" : tab.id === "settings" ? "Settings always stays" : `At least ${MIN_TABS} tabs stay in the dock`);
  return (
    <span {...tip} className="grid">
      <Switch on={tabs.shown(tab.id)} disabled={!can} onClick={() => tabs.toggle(tab.id)} label={`${tab.label} in the dock`} />
    </span>
  );
}

function OpenChoice({ on, label, hint, icon, onClick }: { on: boolean; label: string; hint: string; icon?: IconName; onClick: () => void }) {
  return (
    <button onClick={onClick} aria-label={`Open on ${label}`} aria-pressed={on} {...useTip(hint)}
      className={`grid h-7 min-w-0 place-items-center rounded-full text-[11.5px] font-medium transition-colors ${icon ? "flex-1" : "shrink-0 px-2.5"} ${on ? "bg-white text-black" : "bg-white/6 text-white/60 hover:bg-white/14 hover:text-white"}`}>
      {icon ? <Icon name={icon} size={14} /> : label}
    </button>
  );
}

/** Which tab a click on the notch opens. */
export function OpensOnCard({ tabs }: { tabs: DockTabs }) {
  // A tab taken out of the dock since then: it's automatic again, as useDockTabs' users treat it.
  const now = tabs.opensOn === "last" || tabs.opensOn === "auto" || tabs.shown(tabs.opensOn) ? tabs.opensOn : "auto";
  const says = now === "auto" ? "The song that's playing, or System" : now === "last" ? "The tab you used last" : DOCK.find((t) => t.id === now)!.label;
  return (
    <div role="group" aria-label="Opens on" className="flex flex-col gap-2 rounded-2xl bg-white/5 px-2.5 pt-2.5 pb-2.5">
      <div className="flex items-baseline gap-2 px-1">
        <span className="flex-1 text-[12.5px] font-medium">Opens on</span>
        <span className="truncate text-[11px] text-white/45">{says}</span>
      </div>
      <div className="flex gap-0.5">
        <OpenChoice label="Auto" hint={"The song that's playing,\nor System"} on={now === "auto"} onClick={() => tabs.openOn("auto")} />
        <OpenChoice label="Last" hint="The tab you used last" on={now === "last"} onClick={() => tabs.openOn("last")} />
        {tabs.list.map((t) => <OpenChoice key={t.id} label={t.label} hint={t.label} icon={t.icon} on={now === t.id} onClick={() => tabs.openOn(t.id)} />)}
      </div>
    </div>
  );
}
