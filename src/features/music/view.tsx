// The Music tab: what's playing, songs from the music folder, playlists of them, and radio, behind the
// same header as Timer and System. While you browse, a small player stays at the bottom.
import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Dial, Now, Panel, Sections } from "../../components/dial";
import { Icon, type IconName } from "../../components/icons";
import { useTip } from "../../components/tooltip";
import { Kit } from "../../island/kit";
import { load, save } from "../../lib/storage";
import { Round, Sure } from "../../components/controls";
import { Cover, SongRow, SongsView, type Library, type LocalPlayer, type Track } from "./library";
import { Ambient, Art, Bars, PlayButton, PlayerCard, type Player } from "./media";
import { LyricsView } from "./lyrics";
import { RadioView, StationLogo, countClick, type Radio } from "./radio";

export type MusicSection = "playing" | "lyrics" | "songs" | "playlists" | "radio";
const SECTIONS: { id: MusicSection; label: string; icon: IconName }[] = [
  { id: "playing", label: "Now playing", icon: "audio" },
  { id: "songs", label: "Songs", icon: "library" },
  { id: "playlists", label: "Playlists", icon: "playlist" },
  { id: "radio", label: "Radio", icon: "radio" },
];

const RECENTS_KEY = "island.recentMusic";
const PLAYLISTS_KEY = "island.playlists";
const MAX_RECENTS = 9;

function loadList<T>(key: string): T[] {
  try {
    const saved = JSON.parse(load(key) ?? "[]");
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

/** The songs and stations linnotch itself played last, newest first. Other apps' songs aren't here:
    linnotch can't start those again. */
export function useRecents(local: LocalPlayer) {
  const [recents, setRecents] = useState<Track[]>(() => loadList(RECENTS_KEY));
  const { track } = local;
  const playing = !!local.media?.playing;
  useEffect(() => {
    if (!track || !playing) return;
    setRecents((list) => {
      if (list[0]?.path === track.path) return list;
      const next = [track, ...list.filter((t) => t.path !== track.path)].slice(0, MAX_RECENTS);
      save(RECENTS_KEY, JSON.stringify(next));
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track?.path, playing]);
  return recents;
}

type Playlist = { id: string; name: string; tracks: Track[] };

export function usePlaylists() {
  const [lists, setLists] = useState<Playlist[]>(() => loadList(PLAYLISTS_KEY));
  const change = useCallback((f: (lists: Playlist[]) => Playlist[]) => {
    setLists((was) => {
      const next = f(was);
      save(PLAYLISTS_KEY, JSON.stringify(next));
      return next;
    });
  }, []);
  return {
    lists,
    create: (name: string, first?: Track) => change((all) => [{ id: crypto.randomUUID(), name, tracks: first ? [first] : [] }, ...all]),
    rename: (id: string, name: string) => change((all) => all.map((p) => (p.id === id ? { ...p, name } : p))),
    remove: (id: string) => change((all) => all.filter((p) => p.id !== id)),
    /** Adds the song, or takes it out if it's already there. */
    toggle: (id: string, t: Track) => change((all) => all.map((p) => (p.id !== id ? p
      : { ...p, tracks: p.tracks.some((x) => x.path === t.path) ? p.tracks.filter((x) => x.path !== t.path) : [...p.tracks, t] }))),
  };
}
type Playlists = ReturnType<typeof usePlaylists>;

const GONE = "That song isn't where it was. It may have been moved or deleted.";

/** Plays remembered tracks. Their files may have gone, and the webview may only play files Rust has
    let through since the start: `read_tracks` answers both. Returns what went wrong, or null. */
async function playSaved(local: LocalPlayer, tracks: Track[], at: number | "shuffle"): Promise<string | null> {
  const files = tracks.filter((t) => !t.live);
  const there = new Set(files.length ? await invoke<Track[]>("read_tracks", { paths: files.map((t) => t.path) }).then((l) => l.map((t) => t.path), () => []) : []);
  const list = tracks.filter((t) => t.live || there.has(t.path));
  const index = at === "shuffle" ? Math.floor(Math.random() * list.length) : list.indexOf(tracks[at]);
  if (index < 0 || !list.length) return GONE;
  local.playList(list, index, at === "shuffle");
  if (list[index].live) countClick(list[index].path);
  return null;
}

export function MusicView({ section: asked, onSection, player, local, library, radio, recents, playlists }: {
  section: MusicSection; onSection: (s: MusicSection) => void; player: Player; local: LocalPlayer;
  library: Library; radio: Radio; recents: Track[]; playlists: Playlists;
}) {
  // Lyrics are of what's playing: without that, back to the player.
  const section = asked === "lyrics" && !player.media ? "playing" : asked;
  const [adding, setAdding] = useState<Track | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setAdding(null), [section]);
  useEffect(() => {
    if (!error) return;
    const id = setTimeout(() => setError(null), 4000);
    return () => clearTimeout(id);
  }, [error]);
  const play = (tracks: Track[], at: number | "shuffle") => void playSaved(local, tracks, at).then(setError);

  const mini = section !== "playing" && !!player.media;
  // The window leaves 364px for the panel, so the lists give the small player its room.
  const listHeight = mini ? 168 : 208;
  return (
    <div className="relative flex grow flex-col gap-2.5 px-1">
      {player.media && <Ambient src={player.art} />}
      <div className="flex h-6 items-center gap-2">
        <div className="text-[13px] font-semibold">{section === "lyrics" ? "Lyrics" : SECTIONS.find((s) => s.id === section)!.label}</div>
        <div className="flex min-w-0 flex-1 items-center justify-center gap-2.5">
          <Now />
          {player.media && (section === "playing" || section === "lyrics") && <Bars playing={player.media.playing} color={player.color} />}
        </div>
        <Sections id="music-section" items={SECTIONS} value={section === "lyrics" ? "playing" : section} onPick={onSection} />
      </div>

      {section === "playing" && (
        // With the tabs at the side the island can be higher than this needs: then it sits in the middle (58: the header and the padding).
        <div className="flex flex-col justify-center gap-2.5" style={{ minHeight: "calc(var(--rail-height, 0px) - 58px)" }}>
          {player.media ? <PlayerCard player={player} onLyrics={() => onSection("lyrics")} /> : <><Quiet onSection={onSection} /><Recents tracks={recents} onPlay={play} /></>}
        </div>
      )}
      {section === "lyrics" && <LyricsView player={player} path={player.media?.app === "linnotch" ? local.track?.path : undefined} height={listHeight} />}
      {/* Hidden, not removed, while adding a song: the search and the scroll position stay. */}
      {section === "songs" && (
        <div className={adding ? "hidden" : undefined}>
          <SongsView library={library} local={local} onAdd={setAdding} listHeight={listHeight} />
        </div>
      )}
      {section === "songs" && adding && <AddTo track={adding} playlists={playlists} onBack={() => setAdding(null)} listHeight={listHeight} />}
      {section === "playlists" && <PlaylistsView playlists={playlists} local={local} onPlay={play} listHeight={listHeight} />}
      {section === "radio" && <RadioView radio={radio} local={local} listHeight={listHeight} />}

      {error && <div role="status" className="px-1 text-[11px] text-[#ff8a80]">{error}</div>}
      {mini && !error && <MiniPlayer player={player} onOpen={() => onSection("playing")} />}
    </div>
  );
}

/** Now playing with nothing on. */
function Quiet({ onSection }: { onSection: (s: MusicSection) => void }) {
  return (
    <Panel dial={<Dial role="img" turns={0} time="" caption="Nothing playing" live={false} face={<Kit mood="idle" size={44} />} />}>
      <div className="text-[15px] font-semibold">Nothing playing</div>
      <div className="text-[11.5px] leading-snug text-white/50">Play something in Spotify or a browser and it shows up here, or pick from your own:</div>
      <div className="flex gap-1.5">
        {SECTIONS.slice(1).map((s) => (
          <button key={s.id} onClick={() => onSection(s.id)}
            className="flex h-7 items-center gap-1.5 rounded-full bg-white/10 px-2.5 text-[11.5px] font-medium hover:bg-white/18">
            <Icon name={s.icon} size={12.5} />{s.label}
          </button>
        ))}
      </div>
    </Panel>
  );
}

/** What linnotch played last, one click to play again. Only shown while nothing is on. */
function Recents({ tracks, onPlay }: { tracks: Track[]; onPlay: (tracks: Track[], at: number) => void }) {
  const shown = tracks.slice(0, MAX_RECENTS);
  if (!shown.length) return null;
  return (
    <div className="flex h-8 items-center gap-1.5">
      <div className="mr-1.5 text-[11px] text-white/45">Recent</div>
      {shown.map((t) => {
        // Next goes to the other songs here; a station plays on its own.
        const list = t.live ? [t] : shown.filter((x) => !x.live);
        return <Recent key={t.path} track={t} onClick={() => onPlay(list, list.indexOf(t))} />;
      })}
    </div>
  );
}

function Recent({ track: t, onClick }: { track: Track; onClick: () => void }) {
  const label = t.live || !t.artist ? t.title : `${t.title} · ${t.artist}`;
  return (
    <button onClick={onClick} aria-label={`Play ${label}`} {...useTip(label)} className="rounded-[9px] transition-transform hover:scale-110 active:scale-95">
      {t.live ? <StationLogo src={t.art} className="size-8 rounded-[9px]" /> : <Cover path={t.path} className="size-8 rounded-[9px]" />}
    </button>
  );
}

/** What's on while you look through songs, playlists or stations. Click it for the full player. */
function MiniPlayer({ player, onOpen }: { player: Player; onOpen: () => void }) {
  const { media, art } = player;
  if (!media) return null;
  return (
    <div className="flex h-9 items-center gap-1 rounded-full bg-white/8 pr-1">
      <button onClick={onOpen} aria-label="Open the player" className="flex h-full min-w-0 flex-1 items-center gap-2.5 pl-1 text-left">
        <Art src={art} size={28} radius={14} />
        <span className="min-w-0 flex-1 truncate text-[12px]">
          <span className="font-medium">{media.title}</span>
          <span className="text-white/45">{media.artist && ` · ${media.artist}`}</span>
        </span>
      </button>
      {media.can_next && <Round icon="next" label="Next" onClick={() => player.control("next")} className="size-7 text-white/75 hover:bg-white/10 hover:text-white" />}
      <PlayButton player={player} size={28} />
    </div>
  );
}

/** Makes a playlist: type a name, press Enter or +. */
function NewPlaylist({ onCreate }: { onCreate: (name: string) => void }) {
  const [name, setName] = useState("");
  const create = () => {
    if (!name.trim()) return;
    onCreate(name.trim());
    setName("");
  };
  return (
    <div className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-full bg-white/8 pr-1 pl-3 text-white/45 focus-within:bg-white/12">
      <Icon name="playlist" size={14} />
      <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && create()}
        placeholder="New playlist" aria-label="Name of the new playlist"
        className="min-w-0 flex-1 bg-transparent text-[12.5px] text-white outline-none placeholder:text-white/35" />
      {name.trim() && <Round icon="plus" label="Create" onClick={create} className="size-6 bg-white text-black" size={12} />}
    </div>
  );
}

function PlaylistCard({ list, onClick, checked }: { list: Playlist; onClick: () => void; checked?: boolean }) {
  return (
    <button onClick={onClick} aria-pressed={checked} className="flex h-13 min-w-0 items-center gap-2.5 rounded-2xl bg-white/6 px-2 text-left transition-colors hover:bg-white/10">
      {list.tracks[0] ? <Cover path={list.tracks[0].path} /> : <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-white/8 text-white/40"><Icon name="playlist" size={16} /></span>}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[12.5px] font-medium">{list.name}</span>
        <span className="block text-[11px] text-white/45">{list.tracks.length} song{list.tracks.length === 1 ? "" : "s"}</span>
      </span>
      {checked && <span className="grid size-5 shrink-0 place-items-center rounded-full bg-white text-black"><Icon name="check" size={12} /></span>}
    </button>
  );
}

const Cards = ({ children, height }: { children: React.ReactNode; height: number }) => (
  <div className="no-scrollbar grid grid-cols-2 gap-1.5 overflow-y-auto" style={{ maxHeight: height }} onWheel={(e) => e.stopPropagation()}>{children}</div>
);

/** Picks the playlists a song is in. */
function AddTo({ track, playlists, onBack, listHeight }: { track: Track; playlists: Playlists; onBack: () => void; listHeight: number }) {
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex h-8 items-center gap-2">
        <Round icon="back" label="Back to the songs" onClick={onBack} />
        <div className="max-w-44 min-w-0 truncate text-[12.5px] text-white/60">Add <span className="font-medium text-white">{track.title}</span> to</div>
        <NewPlaylist onCreate={(name) => playlists.create(name, track)} />
      </div>
      {playlists.lists.length ? (
        <Cards height={listHeight}>
          {playlists.lists.map((p) => <PlaylistCard key={p.id} list={p} checked={p.tracks.some((t) => t.path === track.path)} onClick={() => playlists.toggle(p.id, track)} />)}
        </Cards>
      ) : <div className="py-6 text-center text-[12px] text-white/45">No playlists yet. Type a name above to make the first one.</div>}
    </div>
  );
}

function PlaylistsView({ playlists, local, onPlay, listHeight }: { playlists: Playlists; local: LocalPlayer; onPlay: (tracks: Track[], at: number | "shuffle") => void; listHeight: number }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const open = playlists.lists.find((p) => p.id === openId);
  if (open) return <OpenPlaylist key={open.id} list={open} playlists={playlists} local={local} onPlay={onPlay} onBack={() => setOpenId(null)} listHeight={listHeight} />;
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex"><NewPlaylist onCreate={(name) => playlists.create(name)} /></div>
      {playlists.lists.length ? (
        <Cards height={listHeight}>
          {playlists.lists.map((p) => <PlaylistCard key={p.id} list={p} onClick={() => setOpenId(p.id)} />)}
        </Cards>
      ) : (
        <div className="flex h-24 flex-col items-center justify-center gap-1 text-center text-[12.5px] text-white/50">
          <Kit mood="idle" size={26} />
          <div>No playlists yet.</div>
          <div className="text-[11.5px] text-white/35">Name one above, then press + next to a song in Songs.</div>
        </div>
      )}
    </div>
  );
}

function OpenPlaylist({ list, playlists, local, onPlay, onBack, listHeight }: {
  list: Playlist; playlists: Playlists; local: LocalPlayer; onPlay: (tracks: Track[], at: number | "shuffle") => void; onBack: () => void; listHeight: number;
}) {
  const [name, setName] = useState(list.name);
  const rename = (to: string) => {
    setName(to);
    if (to.trim()) playlists.rename(list.id, to.trim());
  };
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex h-8 items-center gap-1.5">
        <Round icon="back" label="All playlists" onClick={onBack} />
        <input value={name} maxLength={40} aria-label="Playlist name" onChange={(e) => rename(e.target.value)} onBlur={() => !name.trim() && setName(list.name)}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          className="h-8 min-w-0 flex-1 rounded-full bg-transparent px-2.5 text-[13px] font-semibold outline-none hover:bg-white/6 focus:bg-white/10" />
        {list.tracks.length > 0 && <Round icon="play" label="Play" onClick={() => onPlay(list.tracks, 0)} />}
        {list.tracks.length > 1 && <Round icon="shuffle" label="Shuffle" onClick={() => onPlay(list.tracks, "shuffle")} />}
        <Sure label="Delete playlist" question="Delete?" onClick={() => (playlists.remove(list.id), onBack())} />
      </div>
      {list.tracks.length ? (
        <div className="no-scrollbar -mx-1 overflow-y-auto" style={{ maxHeight: listHeight }} onWheel={(e) => e.stopPropagation()}>
          {list.tracks.map((t, i) => (
            <SongRow key={t.path} track={t} local={local} onPlay={() => onPlay(list.tracks, i)}
              action={{ icon: "close", label: "Take out of this playlist", onClick: () => playlists.toggle(list.id, t) }} />
          ))}
        </div>
      ) : <div className="py-6 text-center text-[12px] text-white/45">Empty for now. Press + next to a song in Songs to add it.</div>}
    </div>
  );
}
