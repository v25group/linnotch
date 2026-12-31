// The words of the song that's playing, line by line (src-tauri/src/lyrics.rs finds them). The line
// being sung is lit and stays in the middle; scroll to look around, click a line to go there.
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { animate, useReducedMotion } from "motion/react";
import { Icon } from "../../components/icons";
import { useTip } from "../../components/tooltip";
import { load, save } from "../../lib/storage";
import { lineAt, plainLines, timedLines, type Line } from "./lrc";
import { usePosition, type Player } from "./media";

type Found = { text: string; script: string; timed: boolean; online: boolean; instrumental: boolean };
type Song = { title: string; artist: string; album: string; duration: number };

const ONLINE_KEY = "island.lyricsOnline"; // "1" once turned on: only then is LRCLIB asked
const PICKS_KEY = "island.lyricsPicks"; // the language chosen for a song, by songKey
const MAX_PICKS = 200;
const EARLY = 250; // a line lights up just before it's sung
const REST = 4000; // after scrolling by hand, how long until it follows the song again

/** The first letter decides, as with dir="auto". (Tailwind's rtl: doesn't see that one after the build.) */
const RIGHT_TO_LEFT = /^\P{L}*[\p{Script=Arabic}\p{Script=Hebrew}]/u;

const EDGES = "linear-gradient(to bottom, transparent, #000 22%, #000 78%, transparent)";

const songKey = (title: string, artist: string) => `${title}\n${artist}`.toLowerCase();
/** Oldest first. */
function picks(): [string, string][] {
  try {
    const saved = JSON.parse(load(PICKS_KEY) ?? "[]");
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}
const pickedFor = (key: string) => picks().find(([k]) => k === key)?.[1];
const remember = (key: string, language: string) => save(PICKS_KEY, JSON.stringify([...picks().filter(([k]) => k !== key), [key, language]].slice(-MAX_PICKS)));

/** What to call each version: its language, with a number when there are several. The letters say
    Hindi, Marathi and Nepali alike, and Urdu, Arabic and Persian: named by the one most songs here are in. */
function versionNames(list: Found[]) {
  const name = (f: Found) => (f.script === "Latin" ? "English letters" : f.script === "Cyrillic" ? "Russian" : f.script === "Arabic" ? "Arabic letters" : f.script);
  const all = list.map(name);
  return all.map((n, i) => (all.filter((x) => x === n).length > 1 ? `${n} ${all.slice(0, i + 1).filter((x) => x === n).length}` : n));
}

/** `path`: the song's file, when linnotch itself plays it. */
export function LyricsView({ player, path, height }: { player: Player; path?: string; height: number }) {
  const { title = "", artist = "", album = "", duration = 0 } = player.media ?? {};
  const seconds = Math.round(duration / 1000);
  const [online, setOnline] = useState(() => load(ONLINE_KEY) === "1");
  const [found, setFound] = useState<Found[] | string | null>(null); // a string is what went wrong, null still looking
  const [version, setVersion] = useState(0);
  const [again, setAgain] = useState(0);
  const allow = (on: boolean) => (save(ONLINE_KEY, on ? "1" : "0"), setOnline(on));

  useEffect(() => {
    let live = true;
    setFound(null);
    setVersion(0);
    // Players send a new song's title, artist and length one after the other.
    const id = setTimeout(() => {
      const song: Song = { title, artist, album, duration: seconds * 1000 };
      invoke<Found[]>("lyrics", { song, path: path ?? null, online }).then((f) => {
        if (!live) return;
        setFound(f);
        const language = pickedFor(songKey(title, artist));
        setVersion(Math.max(0, versionNames(f).indexOf(language ?? "")));
      }, (e) => live && setFound(String(e)));
    }, 500);
    return () => {
      live = false;
      clearTimeout(id);
    };
  }, [title, artist, album, seconds, path, online, again]);

  const list = Array.isArray(found) ? found : [];
  const shown = list[version];
  const languages = versionNames(list);
  const next = () => {
    const to = (version + 1) % list.length;
    setVersion(to);
    remember(songKey(title, artist), languages[to]);
  };
  const timed = shown?.timed ? timedLines(shown.text) : null;
  const foot = shown?.online && (
    <div className="pt-3 text-[10.5px] text-white/45">
      From LRCLIB, written by its users · <button onClick={() => allow(false)} className="rounded-sm underline underline-offset-2 hover:text-white">Stop looking online</button>
    </div>
  );
  return (
    <div className="relative" style={{ height }}>
      {found === null ? (
        <Note><span role="status" className="animate-pulse text-white/50">Looking for the words…</span></Note>
      ) : typeof found === "string" ? (
        <Note>
          <span role="status">{found}</span>
          <Pill onClick={() => setAgain((n) => n + 1)}>Try again</Pill>
        </Note>
      ) : !shown ? (
        online ? <Note>
          <span className="text-[14px] font-semibold text-white">No lyrics found</span>
          <span>LRCLIB doesn't have this song yet.</span>
          <button onClick={() => allow(false)} className="text-[10.5px] text-white/45 underline underline-offset-2 hover:text-white">Stop looking online</button>
        </Note> : <Note>
          <span className="text-[14px] font-semibold text-white">Find lyrics online?</span>
          <span className="max-w-76">While the lyrics are open, linnotch sends the song's name, artist and album to LRCLIB, a free collection of lyrics. Never while they're closed.</span>
          <Pill onClick={() => allow(true)}>Turn on</Pill>
        </Note>
      ) : !shown.text.trim() ? (
        <Note><span className="text-[14px] font-semibold text-white">Instrumental</span><span>This one has no words.</span></Note>
      ) : timed ? (
        <Timed key={`${title}${version}`} lines={timed} player={player} foot={foot} />
      ) : (
        <div key={`${title}${version}`} tabIndex={0} aria-label="Lyrics" className="no-scrollbar h-full overflow-y-auto px-1 pt-8 pb-10 text-[14px] leading-relaxed font-medium text-white/80 outline-none" style={{ maskImage: EDGES }}>
          {plainLines(shown.text).map((l, i) => <div key={i} dir="auto" className="min-h-3">{l}</div>)}
          {foot}
        </div>
      )}
      {list.length > 1 && (
        <div className="absolute top-0 right-0">
          <LanguageButton name={languages[version]} next={languages[(version + 1) % list.length]} onClick={next} />
        </div>
      )}
    </div>
  );
}

/** Shows the language of the words; a click goes to the next one. */
function LanguageButton({ name, next, onClick }: { name: string; next: string; onClick: () => void }) {
  return (
    <button onClick={onClick} aria-label={`Words in ${name}. Change to ${next}`} {...useTip(`Change to ${next}`)}
      className="flex h-6.5 items-center gap-1.5 rounded-full bg-[#1c1c1e]/80 px-2.5 text-[11px] font-medium text-white/80 transition-colors hover:bg-[#3a3a3c] hover:text-white active:scale-95">
      <Icon name="reset" size={11.5} />{name}
    </button>
  );
}

function Note({ children }: { children: React.ReactNode }) {
  return <div className="flex h-full flex-col items-center justify-center gap-1.5 px-6 text-center text-[11.5px] leading-snug text-white/60">{children}</div>;
}

function Pill({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return <button onClick={onClick} className="mt-1 h-7 rounded-full bg-white px-3.5 text-[12px] font-semibold text-black hover:bg-white/90 active:scale-95">{children}</button>;
}

function Timed({ lines, player, foot }: { lines: Line[]; player: Player; foot: React.ReactNode }) {
  const { media, color } = player;
  const at = lineAt(lines, usePosition(player) + EARLY);
  const box = useRef<HTMLDivElement>(null);
  const still = useReducedMotion();
  const [browsing, setBrowsing] = useState(false);
  const rest = useRef(0);
  const first = useRef(true);
  useEffect(() => () => clearTimeout(rest.current), []);

  useEffect(() => {
    const el = box.current;
    if (!el || browsing) return;
    const line = el.children[Math.max(at, 0)] as HTMLElement;
    const to = line.offsetTop + line.offsetHeight / 2 - el.clientHeight / 2;
    const jump = first.current || still;
    first.current = false;
    if (jump) return void (el.scrollTop = to);
    const move = animate(el.scrollTop, to, { type: "spring", stiffness: 170, damping: 26, onUpdate: (v) => (el.scrollTop = v) });
    return () => move.stop();
  }, [at, browsing, still]);

  const browse = () => {
    setBrowsing(true);
    clearTimeout(rest.current);
    rest.current = window.setTimeout(() => setBrowsing(false), REST);
  };
  return (
    // Half the box of room above and below, so that the first and last line can be in the middle too.
    <div ref={box} aria-label="Lyrics" onWheel={browse} className="no-scrollbar relative h-full overflow-y-auto px-1 py-[72px]" style={{ maskImage: EDGES }}>
      {lines.map((l, i) => {
        const on = i === at;
        return (
          <button key={i} dir="auto" disabled={!media?.can_seek} aria-current={on || undefined} onFocus={(e) => e.currentTarget.matches(":focus-visible") && browse()}
            onClick={() => (clearTimeout(rest.current), setBrowsing(false), player.seek(l.at))}
            className="block w-full rounded-lg py-1 text-start text-[16px] leading-snug font-semibold transition-[color,scale,opacity] duration-300 outline-none enabled:cursor-pointer enabled:hover:text-white focus-visible:bg-white/10"
            style={{ color: on ? `color-mix(in srgb, ${color} 25%, #fff)` : undefined, opacity: on ? 1 : browsing ? 0.7 : i < at ? 0.28 : 0.42, scale: on ? 1 : 0.94, transformOrigin: RIGHT_TO_LEFT.test(l.text) ? "right" : "left" }}>
            {l.text || "♪"}
          </button>
        );
      })}
      {foot}
    </div>
  );
}
