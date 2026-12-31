// Everything about the tabs (Settings → Tabs): how you go through them (a bar under the island, or dots at
// its side), which ones show and in what order, and which one the island opens on. Hidden tabs still open from that list, and from their
// shortcuts. Settings always stays (the list lives in it), and at least MIN_TABS stay.
// The Developer tab's switch is useDevEnabled (src/features/developer/dev.tsx), which also stops
// its background work.
import { useRef, useState } from "react";
import { AnimatePresence, Reorder, motion } from "motion/react";
import { Switch } from "../../components/controls";
import { Icon, type IconName } from "../../components/icons";
import { useTip } from "../../components/tooltip";
import { load, save } from "../../lib/storage";
import { Choice, Row } from "./look";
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
const NAV = "island.tabStyle";

/** How you go from tab to tab. `side` is for the dots; `point`: resting the mouse on a tab opens it. */
export type Nav = { style: "bar" | "dots"; side: "left" | "right"; point: boolean };
function loadNav(): Nav {
  let saved: Partial<Nav> | null = null;
  try {
    saved = JSON.parse(load(NAV) ?? "null");
  } catch {
    // unreadable: the bar, as on a new install
  }
  return { style: saved?.style === "dots" ? "dots" : "bar", side: saved?.side === "left" ? "left" : "right", point: saved?.point === true };
}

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
/** What the Music tab shows first while something plays. */
export type MusicStart = "playing" | "lyrics";
const MUSIC = "island.musicStart";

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
  const [nav, setNav] = useState<Nav>(loadNav);
  const changeNav = (change: Partial<Nav>) => {
    const next = { ...nav, ...change };
    save(NAV, JSON.stringify(next));
    setNav(next);
  };
  /** The tabs that show, in their order. */
  const list = order.filter(shown).map((id) => DOCK.find((t) => t.id === id)!);
  const count = list.length;
  const arrange = (ids: HoverTab[]) => {
    const next = reorder(order, ids);
    save(ORDER, JSON.stringify(next));
    setOrder(next);
  };
  const [music, setMusic] = useState<MusicStart>(() => (load(MUSIC) === "lyrics" ? "lyrics" : "playing"));
  const startMusic = (m: MusicStart) => (save(MUSIC, m), setMusic(m));
  const openOn = (o: OpensOn) => (save(OPENS, o), setOpensOn(o));
  /** Whether its switch can be flipped: Settings can't go, and MIN_TABS stay. */
  const canToggle = (id: HoverTab) => id !== "settings" && (!shown(id) || count > MIN_TABS);
  const toggle = (id: HoverTab) => {
    if (!canToggle(id)) return;
    if (id === "dev") return dev.toggle();
    const next = shown(id) ? [...hidden, id] : hidden.filter((h) => h !== id);
    save(KEY, JSON.stringify(next));
    setHidden(next);
  };
  return { music, startMusic, shown, list, canToggle, toggle, arrange, opensOn, openOn, nav, changeNav };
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

/** The island in small with its tabs in one of the styles. Pointing at it shows the style at work. */
function StyleCard({ name, hint, nav, count, onClick }: { name: string; hint: string; nav: Nav; count: number; onClick: () => void }) {
  const [at, setAt] = useState(1);
  const on = nav.style;
  const dots = Math.min(count, 6);
  return (
    <button onClick={onClick} aria-label={name} className="group flex min-w-0 flex-1 flex-col gap-1.5 text-left"
      onPointerEnter={() => setAt((i) => (i + 2) % dots)} onPointerLeave={() => setAt(1)}>
      <span className="relative flex h-18.5 w-full flex-col items-center gap-1 overflow-hidden rounded-2xl bg-linear-to-b from-[#5d86ad] to-[#33506d]" aria-hidden>
        <span className="relative flex h-11 w-26 rounded-b-[12px] bg-black p-1.5 [[data-shape=pill]_&]:mt-1 [[data-shape=pill]_&]:rounded-[12px]">
          <span className={`flex flex-1 flex-col gap-1.5 ${on === "dots" ? (nav.side === "right" ? "pr-3" : "pl-3") : ""}`}>
            <span className="h-1.5 w-1/2 rounded-full bg-white/30" />
            <span className="flex-1 rounded-md bg-white/10" />
          </span>
          {on === "dots" && (
            <motion.span layout transition={{ type: "spring", stiffness: 420, damping: 32 }} className={`absolute inset-y-0 flex flex-col items-center justify-center gap-[3px] ${nav.side === "right" ? "right-1.5" : "left-1.5"}`}>
              {Array.from({ length: dots }, (_, i) => (
                <motion.span key={i} className="w-[3px] rounded-full" initial={false} animate={{ height: i === at ? 8 : 3, backgroundColor: i === at ? "#ffffff" : "#6b6b70" }} transition={{ type: "spring", stiffness: 420, damping: 26 }} />
              ))}
            </motion.span>
          )}
        </span>
        {on === "bar" && (
          <span className="flex items-center gap-1 rounded-[7px] bg-black px-1.5 py-1">
            {Array.from({ length: dots }, (_, i) => (
              <motion.span key={i} className="size-2 rounded-[3px]" initial={false} animate={{ scale: i === at ? 1.15 : 0.8, backgroundColor: i === at ? "#ffffff" : "#5a5a5f" }} transition={{ type: "spring", stiffness: 420, damping: 26 }} />
            ))}
          </span>
        )}
      </span>
      <span className="flex items-baseline gap-1.5 px-1">
        <span className="text-[12.5px] font-medium">{name}</span>
        <span className="truncate text-[11px] text-white/45">{hint}</span>
      </span>
    </button>
  );
}

function StylePart({ tabs }: { tabs: DockTabs }) {
  const { nav, changeNav } = tabs;
  const styles = [["bar", "Bar", "icons below"], ["dots", "Dots", "at the side"]] as const;
  return (
    <div className="flex flex-col gap-2.5">
      <div role="radiogroup" aria-label="Style" className="flex gap-2.5">
        {styles.map(([style, name, hint]) => (
          <div key={style} role="radio" aria-checked={nav.style === style} className="relative flex min-w-0 flex-1 rounded-[20px] bg-white/5 p-1.5 pb-2">
            {nav.style === style && <motion.span layoutId="tab-style" className="pointer-events-none absolute inset-0 rounded-[20px]" style={{ boxShadow: "inset 0 0 0 2px var(--tint)" }} transition={{ type: "spring", stiffness: 420, damping: 34 }} />}
            <StyleCard name={name} hint={hint} nav={{ ...nav, style }} count={tabs.list.length} onClick={() => changeNav({ style })} />
          </div>
        ))}
      </div>
      <AnimatePresence initial={false}>
        {nav.style === "dots" && (
          <motion.div key="side" initial={{ opacity: 0, height: 0, marginBottom: -10 }} animate={{ opacity: 1, height: "auto", marginBottom: 0 }} exit={{ opacity: 0, height: 0, marginBottom: -10 }}
            transition={{ duration: 0.18 }} className="overflow-hidden">
            <Row label="Side">
              <Choice label="Left" on={nav.side === "left"} onClick={() => changeNav({ side: "left" })} />
              <Choice label="Right" on={nav.side === "right"} onClick={() => changeNav({ side: "right" })} />
            </Row>
          </motion.div>
        )}
      </AnimatePresence>
      <Row label="Change tab by">
        <Choice label="Click" on={!nav.point} onClick={() => changeNav({ point: false })} />
        <Choice label="Pointing" hint={"Rest the mouse on a tab for\na moment and it opens"} on={nav.point} onClick={() => changeNav({ point: true })} />
      </Row>
      <OpensOnCard tabs={tabs} />
    </div>
  );
}

const PARTS = [["style", "Style"], ["arrange", "Choose and arrange"]] as const;

export function TabsPanel({ tabs, onOpen }: { tabs: DockTabs; onOpen: (id: HoverTab) => void }) {
  const [part, setPart] = useState<(typeof PARTS)[number][0]>("style");
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex rounded-full bg-white/6 p-0.5">
        {PARTS.map(([id, label]) => (
          <button key={id} onClick={() => setPart(id)} aria-pressed={part === id}
            className={`relative h-6.5 flex-1 rounded-full text-[12px] font-medium transition-colors ${part === id ? "text-white" : "text-white/50 hover:text-white/85"}`}>
            {part === id && <motion.span layoutId="tabs-part" className="absolute inset-0 rounded-full bg-white/16" transition={{ type: "spring", stiffness: 500, damping: 36 }} />}
            <span className="relative">{label}</span>
          </button>
        ))}
      </div>
      {part === "style" ? <StylePart tabs={tabs} /> : <ArrangePart tabs={tabs} onOpen={onOpen} />}
    </div>
  );
}

/** The order on top. Below it every tab: its name opens it (hidden or not), its switch shows or hides it. */
function ArrangePart({ tabs, onOpen }: { tabs: DockTabs; onOpen: (id: HoverTab) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const ids = tabs.list.map((t) => t.id);
  return (
    <div className="flex flex-col gap-2">
      <Reorder.Group ref={box} as="div" axis="x" role="list" aria-label="The order of the tabs" values={ids} onReorder={tabs.arrange}
        className="flex justify-center gap-1 rounded-2xl bg-white/5 p-1.5">
        {tabs.list.map((t) => <StripTab key={t.id} tab={t} box={box} onStep={(by) => tabs.arrange(step(ids, t.id, by))} />)}
      </Reorder.Group>
      <div className="px-1 text-[11px] text-white/40">{tabs.nav.style === "dots" ? "Drag to change the order; the first one is the top dot." : "Drag to change the order."} A name below opens that tab, even a hidden one.</div>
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
  const tip = useTip(can ? "" : tab.id === "settings" ? "Settings always stays" : `At least ${MIN_TABS} tabs stay`);
  return (
    <span {...tip} className="grid">
      <Switch on={tabs.shown(tab.id)} disabled={!can} onClick={() => tabs.toggle(tab.id)} label={`Show ${tab.label}`} />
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
  // A tab hidden since then: it's automatic again, as useDockTabs' users treat it.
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
