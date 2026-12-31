//! The words of the song that's playing (src/features/music/lyrics.tsx): from the song file or an .lrc
//! file next to it, otherwise from LRCLIB (lrclib.net), a free collection anyone can add to. Only asked
//! while the lyrics are open, and LRCLIB only once the person has turned that on.

use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::Mutex;
use std::time::Duration;

const SEARCH: &str = "https://lrclib.net/api/search";
/// How far (seconds) a version's length may be from the song's for its timing to be right.
const SAME_LENGTH: f64 = 3.0;
/// And for its words to be shown without timing: a video with an intro, for example.
const OTHER_LENGTH: f64 = 45.0;
const MAX_VERSIONS: usize = 5;

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Lyrics {
    /// Plain text, or LRC: "[01:02.50] words".
    text: String,
    /// The times in `text` go with this song.
    timed: bool,
    online: bool,
    instrumental: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Entry {
    track_name: Option<String>,
    artist_name: Option<String>,
    album_name: Option<String>,
    duration: Option<f64>,
    #[serde(default)]
    instrumental: bool,
    plain_lyrics: Option<String>,
    synced_lyrics: Option<String>,
}

#[derive(Clone, Deserialize)]
pub struct Song {
    title: String,
    artist: String,
    album: String,
    /// Milliseconds, 0 when it isn't known (radio).
    duration: u64,
}

/// Without what's in brackets: `Vellichudare (From "Irandu Vaanam")` -> `Vellichudare`.
fn bare(title: &str) -> String {
    let mut depth = 0;
    let kept: String = title.chars().filter(|c| match c {
        '(' | '[' => { depth += 1; false }
        ')' | ']' => { depth = (depth - 1).max(0); false }
        _ => depth == 0,
    }).collect();
    let lower = kept.to_lowercase();
    // Lowercasing can change the length of some letters; then the title is kept whole.
    let end = if lower.len() == kept.len() { [" feat. ", " feat ", " ft. ", " ft "].iter().filter_map(|f| lower.find(f)).min() } else { None };
    kept.get(..end.unwrap_or(kept.len())).unwrap_or(&kept).trim().to_string()
}

/// Letters and digits only, so that "Don't" and "Dont" are the same.
fn letters(text: &str) -> String {
    text.to_lowercase().chars().filter(|c| c.is_alphanumeric()).collect()
}

/// What the song may be called. Videos are often "Singer - Song | Film | ...".
fn names(title: &str) -> Vec<String> {
    let whole = bare(title);
    let first = whole.split('|').next().unwrap_or("").trim().to_string();
    let mut all = vec![first.clone()];
    all.extend(first.split(" - ").map(|p| p.trim().to_string()));
    let mut seen = HashSet::new();
    all.retain(|n| !letters(n).is_empty() && seen.insert(letters(n)));
    // Only brackets: "(Intro)".
    if all.is_empty() { vec![title.trim().to_string()] } else { all }
}

/// The words that say which song it is: singers, the film. Not the ones on every other release.
fn words(text: &str) -> HashSet<String> {
    const COMMON: &[&str] = &["original", "motion", "picture", "soundtrack", "from", "official", "video", "audio", "song", "songs", "music", "feat", "lyric",
        "lyrics", "lyrical", "full", "single", "topic", "vevo", "with", "remastered", "version", "album", "deluxe", "records", "best", "hits"];
    text.to_lowercase().split(|c: char| !c.is_alphanumeric()).filter(|w| w.chars().count() > 2 && !COMMON.contains(w)).map(String::from).collect()
}

/// The entries that are this song, best first. The same film song is listed under its singer or its
/// composer, so the artist alone doesn't decide; the length has to fit too.
fn pick(song: &Song, entries: Vec<Entry>) -> Vec<Lyrics> {
    let wanted = names(&song.title);
    let mut known = words(&format!("{} {} {}", song.artist, song.album, song.title));
    for w in words(&wanted[0]).into_iter().filter(|_| wanted.len() == 1) {
        known.remove(&w);
    }
    let length = song.duration as f64 / 1000.0;
    let mut found: Vec<(f64, Lyrics)> = entries.into_iter().filter_map(|e| {
        let theirs = names(e.track_name.as_deref()?);
        let place = wanted.iter().position(|w| theirs.iter().any(|t| letters(t) == letters(w)))?;
        let about = words(&format!("{} {}", e.artist_name.unwrap_or_default(), e.album_name.unwrap_or_default()));
        let shared = about.intersection(&known).count().min(4);
        let off = (e.duration.unwrap_or(0.0) - length).abs();
        let fits = length > 0.0 && off <= SAME_LENGTH;
        // Another song of the same name: nothing in common but that. The length can stand in for it only with the whole name.
        if shared == 0 && !(fits && place == 0) || length > 0.0 && off > OTHER_LENGTH {
            return None;
        }
        let synced = e.synced_lyrics.filter(|t| !t.trim().is_empty());
        let timed = fits && synced.is_some();
        let text = if timed { synced } else { e.plain_lyrics.filter(|t| !t.trim().is_empty()).or(synced) };
        if text.is_none() && !e.instrumental {
            return None;
        }
        let score = shared as f64 * 10.0 + if timed { 25.0 } else { 0.0 } - off.min(OTHER_LENGTH) - place as f64 * 5.0 - if e.instrumental { 30.0 } else { 0.0 };
        Some((score, Lyrics { text: text.unwrap_or_default(), timed, online: true, instrumental: e.instrumental }))
    }).collect();
    found.sort_by(|a, b| b.0.total_cmp(&a.0));
    // Many entries are copies of each other with other times: one of each is enough.
    let mut seen = HashSet::new();
    found.into_iter().map(|(_, l)| l).filter(|l| seen.insert(opening(&l.text))).take(MAX_VERSIONS).collect()
}

/// The first words, without the times.
fn opening(text: &str) -> String {
    let untimed: String = text.lines().map(|l| l.rsplit(']').next().unwrap_or(l)).collect();
    letters(&untimed).chars().take(24).collect()
}

fn search(song: &Song) -> Result<Vec<Lyrics>, String> {
    let agent = ureq::Agent::config_builder().https_only(true).timeout_global(Some(Duration::from_secs(20))).build().new_agent();
    let ask = |query: &[(&str, &str)]| -> Result<Vec<Entry>, String> {
        let mut request = agent.get(SEARCH);
        for (key, value) in query {
            request = request.query(*key, *value);
        }
        let text = request.call().map_err(|_| "Couldn't reach LRCLIB. Are you online?")?.body_mut().read_to_string().map_err(|e| e.to_string())?;
        serde_json::from_str(&text).map_err(|_| "LRCLIB sent something unexpected.".into())
    };
    let names = names(&song.title);
    let artist = song.artist.split([',', '&', '·']).next().unwrap_or("").trim();
    let mut found = vec![];
    if !artist.is_empty() {
        found = pick(song, ask(&[("track_name", &names[0]), ("artist_name", artist)])?);
    }
    for name in names.iter().take(3) {
        if found.iter().any(|l| l.timed) {
            break;
        }
        let more = pick(song, ask(&[("track_name", name)])?);
        if more.iter().any(|l| l.timed) || found.is_empty() {
            found = more;
        }
    }
    Ok(found)
}

/// An .lrc file with the song's name, or the words saved in the song itself.
fn local(path: &Path) -> Option<Lyrics> {
    let text = std::fs::read(path.with_extension("lrc")).ok().map(|b| String::from_utf8_lossy(&b).into_owned()).filter(|t| !t.trim().is_empty())
        .or_else(|| crate::library::lyrics_tag(path))?;
    Some(Lyrics { text, timed: true, online: false, instrumental: false })
}

/// What LRCLIB answered, so that reopening the lyrics doesn't ask again.
static ASKED: Mutex<Option<HashMap<String, Vec<Lyrics>>>> = Mutex::new(None);

/// The versions found, best first; empty when there are none.
#[tauri::command]
pub async fn lyrics(song: Song, path: Option<String>, online: bool) -> Result<Vec<Lyrics>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(own) = path.as_deref().map(Path::new).filter(|p| crate::library::playable(p)).and_then(local) {
            return Ok(vec![own]);
        }
        if !online || song.title.trim().is_empty() {
            return Ok(vec![]);
        }
        let key = format!("{}\u{1}{}\u{1}{}\u{1}{}", song.title, song.artist, song.album, song.duration / 1000);
        if let Some(known) = ASKED.lock().unwrap().as_ref().and_then(|a| a.get(&key).cloned()) {
            return Ok(known);
        }
        let found = search(&song)?;
        let mut asked = ASKED.lock().unwrap();
        let asked = asked.get_or_insert_default();
        if asked.len() >= 60 {
            asked.clear();
        }
        asked.insert(key, found.clone());
        Ok(found)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn song(title: &str, artist: &str, album: &str, seconds: u64) -> Song {
        Song { title: title.into(), artist: artist.into(), album: album.into(), duration: seconds * 1000 }
    }
    fn entry(track: &str, artist: &str, album: &str, seconds: f64, words: &str) -> Entry {
        Entry { track_name: Some(track.into()), artist_name: Some(artist.into()), album_name: Some(album.into()), duration: Some(seconds), instrumental: false,
            plain_lyrics: Some(words.into()), synced_lyrics: Some(format!("[00:01.00] {words}")) }
    }

    #[test]
    fn what_a_song_may_be_called() {
        assert_eq!(names("Vellichudare (From \"Irandu Vaanam\")"), ["Vellichudare"]);
        assert_eq!(names("Blinding Lights (Official Video) feat. Someone"), ["Blinding Lights"]);
        assert_eq!(names("Hukum - Thalaivar Alappara | Jailer | Anirudh"), ["Hukum - Thalaivar Alappara", "Hukum", "Thalaivar Alappara"]);
        assert_eq!(names("(Intro)"), ["(Intro)"]);
        assert_eq!(names(")("), [")("]);
    }

    #[test]
    fn a_film_song_is_found_under_its_singer() {
        let s = song("Vellichudare (From \"Irandu Vaanam\")", "Dhibu Ninan Thomas", "", 254);
        let found = pick(&s, vec![entry("Vellichudare", "Kapil Kapilan", "Irandu Vaanam", 255.0, "words")]);
        assert_eq!(found.len(), 1);
        assert!(found[0].timed);
    }

    #[test]
    fn another_song_of_the_same_name_is_left_out() {
        let s = song("Hello", "Adele", "25", 295);
        let found = pick(&s, vec![entry("Hello", "Lionel Richie", "Can't Slow Down", 250.0, "wrong"), entry("Hello There", "Adele", "25", 295.0, "wrong"), entry("Hello", "Adele", "25", 296.0, "right")]);
        assert_eq!(found.iter().map(|l| l.text.as_str()).collect::<Vec<_>>(), ["[00:01.00] right"]);
    }

    #[test]
    fn a_video_with_an_intro_gets_the_words_without_times() {
        let s = song("The Weeknd - Blinding Lights (Official Video)", "TheWeekndVEVO", "", 220);
        let found = pick(&s, vec![entry("Blinding Lights", "The Weeknd", "After Hours", 200.0, "words")]);
        assert_eq!((found[0].timed, found[0].text.as_str()), (false, "words"));
    }

    #[test]
    fn copies_are_shown_once_and_other_languages_stay() {
        let s = song("Hukum", "Anirudh Ravichander", "Jailer", 207);
        let found = pick(&s, vec![entry("Hukum", "Anirudh Ravichander", "Jailer", 208.0, "one"), entry("Hukum", "Anirudh Ravichander", "Jailer", 207.0, "one"), entry("Hukum", "Anirudh Ravichander", "Jailer", 207.0, "two")]);
        assert_eq!(found.len(), 2);
    }

    #[test]
    fn a_station_gives_no_length() {
        let s = song("Hello", "Adele · Some FM", "", 0);
        let found = pick(&s, vec![entry("Hello", "Someone", "Else", 200.0, "wrong"), entry("Hello", "Adele", "25", 295.0, "right")]);
        assert_eq!(found.iter().map(|l| (l.text.as_str(), l.timed)).collect::<Vec<_>>(), [("right", false)]);
    }

    #[test]
    fn an_lrc_file_next_to_the_song_comes_first() {
        let dir = std::env::temp_dir().join(format!("island-lyrics-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("a.lrc"), "[00:01.00] hi").unwrap();
        let found = tauri::async_runtime::block_on(lyrics(song("a", "", "", 1), Some(dir.join("a.mp3").to_string_lossy().into_owned()), false)).unwrap();
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(found, [Lyrics { text: "[00:01.00] hi".into(), timed: true, online: false, instrumental: false }]);
    }

    /// Asks the real LRCLIB: cargo test -- --ignored real_lrclib
    #[test]
    #[ignore]
    fn real_lrclib() {
        for s in [song("Vellichudare (From \"Irandu Vaanam\")", "Dhibu Ninan Thomas", "Vellichudare (From \"Irandu Vaanam\")", 254), song("Blinding Lights", "The Weeknd", "After Hours", 200),
            song("Hukum - Thalaivar Alappara (From \"Jailer\")", "Anirudh Ravichander, Super Subu", "Jailer", 207), song("Nenjukkul Peidhidum", "Hariharan", "Vaaranam Aayiram", 369)] {
            let found = search(&s).unwrap();
            println!("{}: {:?}", s.title, found.iter().map(|l| (l.timed, l.text.chars().take(40).collect::<String>())).collect::<Vec<_>>());
            assert!(found.first().is_some_and(|l| l.timed), "{}", s.title);
        }
    }
}
