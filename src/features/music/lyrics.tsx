// The words of the song that's playing, line by line (src-tauri/src/lyrics.rs finds them). The line
// being sung is lit and stays in the middle; scroll to look around, click a line to go there.
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { animate, useReducedMotion } from "motion/react";
import { Round } from "../../components/controls";
import { load, save } from "../../lib/storage";
import { lineAt, plainLines, timedLines, type Line } from "./lrc";
import type { Player } from "./media";

type Found = { text: string; timed: boolean; online: boolean; instrumental: boolean };
type Song = { title: string; artist: string; album: string; duration: number };

const ONLINE_KEY = "island.lyricsOnline"; // "1" once turned on: only then is LRCLIB asked
const EARLY = 250; // a line lights up just before it's sung
const REST = 4000; // after scrolling by hand, how long until it follows the song again

const EDGES = "linear-gradient(to bottom, transparent, #000 22%, #000 78%, transparent)";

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
      invoke<Found[]>("lyrics", { song, path: path ?? null, online }).then((f) => live && setFound(f), (e) => live && setFound(String(e)));
    }, 500);
    return () => {
      live = false;
      clearTimeout(id);
    };
  }, [title, artist, album, seconds, path, online, again]);

  const list = Array.isArray(found) ? found : [];
  const shown = list[version];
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
          <span className="max-w-76">While the lyrics are open, linnotch sends the song's name and artist to LRCLIB, a free collection of lyrics. Never while they're closed.</span>
          <Pill onClick={() => allow(true)}>Turn on</Pill>
        </Note>
      ) : !shown.text.trim() ? (
        <Note><span className="text-[14px] font-semibold text-white">Instrumental</span><span>This one has no words.</span></Note>
      ) : timed ? (
        <Timed key={`${title}${version}`} lines={timed} player={player} foot={foot} />
      ) : (
        <div key={`${title}${version}`} tabIndex={0} aria-label="Lyrics" className="no-scrollbar h-full overflow-y-auto px-1 pt-8 pb-10 text-[14px] leading-relaxed font-medium text-white/80 outline-none" style={{ maskImage: EDGES }}>
          {plainLines(shown.text).map((l, i) => <div key={i} className="min-h-3">{l}</div>)}
          {foot}
        </div>
      )}
      {list.length > 1 && (
        <div className="absolute top-0 right-0">
          <Round icon="reset" label={`Other words (${version + 1} of ${list.length})`} size={12.5} className="size-6.5 bg-white/12 text-white/70 hover:bg-white/20 hover:text-white" onClick={() => setVersion((version + 1) % list.length)} />
        </div>
      )}
    </div>
  );
}

function Note({ children }: { children: React.ReactNode }) {
  return <div className="flex h-full flex-col items-center justify-center gap-1.5 px-6 text-center text-[11.5px] leading-snug text-white/60">{children}</div>;
}

function Pill({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return <button onClick={onClick} className="mt-1 h-7 rounded-full bg-white px-3.5 text-[12px] font-semibold text-black hover:bg-white/90 active:scale-95">{children}</button>;
}

function Timed({ lines, player, foot }: { lines: Line[]; player: Player; foot: React.ReactNode }) {
  const { media, position, color } = player;
  const at = lineAt(lines, position + EARLY);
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
          <button key={i} disabled={!media?.can_seek} aria-current={on || undefined} onFocus={(e) => e.currentTarget.matches(":focus-visible") && browse()}
            onClick={() => (clearTimeout(rest.current), setBrowsing(false), player.seek(l.at))}
            className="block w-full origin-left rounded-lg py-1 text-left text-[16px] leading-snug font-semibold transition-[color,scale,opacity] duration-300 outline-none enabled:cursor-pointer enabled:hover:text-white focus-visible:bg-white/10"
            style={{ color: on ? `color-mix(in srgb, ${color} 25%, #fff)` : undefined, opacity: on ? 1 : browsing ? 0.7 : i < at ? 0.28 : 0.42, scale: on ? 1 : 0.94 }}>
            {l.text || "♪"}
          </button>
        );
      })}
      {foot}
    </div>
  );
}
