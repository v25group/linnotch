//! The words of the song that's playing (src/features/music/lyrics.tsx): from the song file or an .lrc
//! file next to it, otherwise from LRCLIB (lrclib.net), a free collection anyone can add to. Only asked
//! while the lyrics are open, and LRCLIB only once the person has turned that on.

use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::Mutex;
use std::time::Duration;
use unicode_normalization::UnicodeNormalization;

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
    /// What it's written in: "Tamil", "English", or "Latin" for another language in Latin letters.
    script: String,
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

/// Letters and digits only, without accents, so that "Don't" and "Dont", "Tú" and "Tu" are the same.
fn letters(text: &str) -> String {
    text.to_lowercase().nfkd().filter(|c| c.is_alphanumeric()).collect()
}

struct Name {
    text: String,
    /// The song's whole name, not a part of it that may be the singer.
    whole: bool,
}

/// What the song may be called. Videos are often "Singer - Song | Film | ...", and a name in brackets
/// may be the same one in other letters: "봄날 (Spring Day)".
fn names(title: &str) -> Vec<Name> {
    let whole = bare(title);
    let first = whole.split('|').next().unwrap_or("").trim().to_string();
    let mut all = vec![Name { text: first.clone(), whole: true }];
    if let Some(inside) = title.split_once('(').and_then(|(_, r)| r.split_once(')')).map(|(i, _)| i.trim()) && letter_script(inside) != letter_script(&first) {
        all.push(Name { text: inside.to_string(), whole: true });
    }
    all.extend(first.split(" - ").map(|p| Name { text: p.trim().to_string(), whole: false }));
    let mut seen = HashSet::new();
    all.retain(|n| !letters(&n.text).is_empty() && seen.insert(letters(&n.text)));
    // Only brackets: "(Intro)".
    if all.is_empty() { vec![Name { text: title.trim().to_string(), whole: true }] } else { all }
}

/// The words that say which song it is: singers, the film. Not the ones on every other release.
fn words(text: &str) -> HashSet<String> {
    const COMMON: &[&str] = &["original", "motion", "picture", "soundtrack", "from", "official", "video", "audio", "song", "songs", "music", "feat", "lyric",
        "lyrics", "lyrical", "full", "single", "topic", "vevo", "with", "remastered", "version", "album", "deluxe", "records", "best", "hits", "the", "and"];
    // Vowel signs aren't letters to Unicode, but they don't end a word; names in Chinese or Korean are short.
    let ends = |c: char| if c.is_ascii() { !c.is_ascii_alphanumeric() } else { c.is_whitespace() || matches!(c, '·' | '×' | '\u{2000}'..='\u{206f}' | '\u{3000}'..='\u{303f}' | '\u{ff00}'..='\u{ff0f}') };
    text.to_lowercase().split(ends).filter(|w| w.chars().count() > if w.is_ascii() { 2 } else { 1 } && !COMMON.contains(w) && !LANGUAGES.iter().any(|(l, _)| l == w))
        .map(letters).filter(|w| !w.is_empty()).collect()
}

/// The letters a language is written in, named as the app shows them (lyrics.tsx).
type Script = &'static str;
const LATIN: Script = "Latin";

/// Releases of dubbed film songs say which one they are: "Pushpa - The Rise (Tamil)".
const LANGUAGES: &[(&str, Script)] = &[
    ("tamil", "Tamil"), ("telugu", "Telugu"), ("hindi", "Hindi"), ("marathi", "Hindi"), ("nepali", "Hindi"), ("bhojpuri", "Hindi"), ("malayalam", "Malayalam"),
    ("kannada", "Kannada"), ("bengali", "Bengali"), ("bangla", "Bengali"), ("assamese", "Bengali"), ("punjabi", "Punjabi"), ("gujarati", "Gujarati"), ("odia", "Odia"),
    ("sinhala", "Sinhala"), ("urdu", "Arabic"), ("arabic", "Arabic"), ("persian", "Arabic"), ("farsi", "Arabic"), ("korean", "Korean"), ("japanese", "Japanese"),
    ("mandarin", "Chinese"), ("chinese", "Chinese"), ("cantonese", "Chinese"), ("russian", "Cyrillic"), ("ukrainian", "Cyrillic"), ("hebrew", "Hebrew"), ("thai", "Thai"),
    ("greek", "Greek"), ("english", LATIN), ("spanish", LATIN), ("french", LATIN), ("german", LATIN), ("portuguese", LATIN), ("italian", LATIN),
];

/// The language the player names, and how it's written. The last one named: "Hindi Hits - Tamil Version".
fn named_language(title: &str, album: &str) -> Option<(&'static str, Script)> {
    // Not from the plain title: a song can be called "English".
    let brackets = title.find(['(', '[', '-']).map_or("", |i| &title[i..]);
    let text = format!("{album} {brackets}").to_lowercase();
    text.split(|c: char| !c.is_alphanumeric()).filter_map(|w| LANGUAGES.iter().find(|(l, _)| *l == w)).next_back().copied()
}

fn script_of(c: char) -> Option<Script> {
    Some(match c {
        'a'..='z' | 'A'..='Z' | '\u{c0}'..='\u{24f}' | '\u{1e00}'..='\u{1eff}' => LATIN,
        '\u{370}'..='\u{3ff}' => "Greek",
        '\u{400}'..='\u{52f}' => "Cyrillic",
        '\u{590}'..='\u{5ff}' => "Hebrew",
        '\u{600}'..='\u{6ff}' | '\u{750}'..='\u{77f}' => "Arabic",
        '\u{900}'..='\u{97f}' => "Hindi",
        '\u{980}'..='\u{9ff}' => "Bengali",
        '\u{a00}'..='\u{a7f}' => "Punjabi",
        '\u{a80}'..='\u{aff}' => "Gujarati",
        '\u{b00}'..='\u{b7f}' => "Odia",
        '\u{b80}'..='\u{bff}' => "Tamil",
        '\u{c00}'..='\u{c7f}' => "Telugu",
        '\u{c80}'..='\u{cff}' => "Kannada",
        '\u{d00}'..='\u{d7f}' => "Malayalam",
        '\u{d80}'..='\u{dff}' => "Sinhala",
        '\u{e00}'..='\u{e7f}' => "Thai",
        '\u{3040}'..='\u{30ff}' => "Japanese",
        '\u{4e00}'..='\u{9fff}' | '\u{3400}'..='\u{4dbf}' => "Chinese",
        '\u{ac00}'..='\u{d7af}' | '\u{1100}'..='\u{11ff}' => "Korean",
        _ => return None,
    })
}

/// What a text is written in. Songs mix in English lines, so other letters win from a quarter on.
fn letter_script(text: &str) -> Script {
    let mut count: HashMap<Script, usize> = HashMap::new();
    for script in text.chars().filter_map(script_of) {
        *count.entry(script).or_default() += 1;
    }
    let all: usize = count.values().sum();
    // Japanese is written with Chinese characters too.
    if let Some(kana) = count.get("Japanese").copied().filter(|k| k * 10 >= all) {
        *count.get_mut("Japanese").unwrap() = kana + count.remove("Chinese").unwrap_or(0);
    }
    count.into_iter().filter(|(s, n)| *s != LATIN && n * 4 >= all).max_by_key(|(s, n)| (*n, *s)).map_or(LATIN, |(s, _)| s)
}

/// Real English, not Hindi or Tamil in English letters.
fn english(text: &str) -> bool {
    const USUAL: &[&str] = &["the", "you", "and", "is", "it", "my", "your", "of", "that", "i'm", "don't", "with", "for", "this", "we", "be", "are"];
    let words: Vec<String> = text.to_lowercase().split(|c: char| !c.is_alphanumeric() && c != '\'').filter(|w| w.chars().any(char::is_alphabetic)).map(String::from).collect();
    words.iter().filter(|w| USUAL.contains(&w.as_str())).count() * 12 >= words.len().max(1)
}

struct Fit {
    score: f64,
    /// Says it's in a certain language ("English Version") while the player says nothing: it may not be the original.
    special: bool,
    lyrics: Lyrics,
}

/// The entries that are this song, best first. The same film song is listed under its singer or its
/// composer, so the artist alone doesn't decide; the length has to fit too.
fn fitting(song: &Song, entries: &[Entry]) -> Vec<Fit> {
    let wanted = names(&song.title);
    let mut known = words(&format!("{} {} {}", song.artist, song.album, song.title));
    // Its own name says nothing about whose it is, unless a part of it may be the singer.
    if wanted.iter().all(|n| n.whole) {
        for w in words(&wanted[0].text) {
            known.remove(&w);
        }
    }
    let length = song.duration as f64 / 1000.0;
    entries.iter().filter_map(|e| {
        let theirs = names(e.track_name.as_deref()?);
        let name = wanted.iter().find(|w| theirs.iter().any(|t| letters(&t.text) == letters(&w.text)))?;
        let about = words(&format!("{} {}", e.artist_name.as_deref().unwrap_or(""), e.album_name.as_deref().unwrap_or("")));
        let shared = about.intersection(&known).count().min(4);
        let off = (e.duration.unwrap_or(0.0) - length).abs();
        let fits = length > 0.0 && off <= SAME_LENGTH;
        // Another song of the same name: nothing in common but that. The length can stand in for it only with the whole name.
        if shared == 0 && !(fits && name.whole) || length > 0.0 && off > OTHER_LENGTH {
            return None;
        }
        let synced = e.synced_lyrics.clone().filter(|t| !t.trim().is_empty());
        let timed = fits && synced.is_some();
        let text = if timed { synced } else { e.plain_lyrics.clone().filter(|t| !t.trim().is_empty()).or(synced) };
        if text.is_none() && !e.instrumental {
            return None;
        }
        let text = text.unwrap_or_default();
        let score = shared as f64 * 10.0 + if timed { 25.0 } else { 0.0 } - off.min(OTHER_LENGTH) - if name.whole { 0.0 } else { 5.0 } - if text.is_empty() { 80.0 } else { 0.0 };
        let special = named_language(&song.title, &song.album).is_none() && named_language(e.track_name.as_deref()?, e.album_name.as_deref().unwrap_or("")).is_some();
        Some(Fit { score, special, lyrics: Lyrics { script: written(&text), text, timed, online: true, instrumental: e.instrumental } })
    }).collect()
}

fn written(text: &str) -> String {
    let script = letter_script(text);
    if script == LATIN && english(text) { "English".into() } else { script.into() }
}

/// The versions to show: the song's own language first, then one of each other, then the rest.
fn pick(song: &Song, entries: &[Entry]) -> Vec<Lyrics> {
    let mut fits = fitting(song, entries);
    // The language: the one the player names, or else the one most entries of this length are in.
    let mut votes: HashMap<&str, usize> = HashMap::new();
    let counts = |f: &&Fit, special: bool| !f.lyrics.text.is_empty() && f.special == special;
    let special = !fits.iter().any(|f| counts(&f, false));
    let sure = fits.iter().any(|f| counts(&f, special) && f.lyrics.timed);
    for f in fits.iter().filter(|f| counts(f, special) && f.lyrics.timed == sure) {
        *votes.entry(&f.lyrics.script).or_default() += 1;
    }
    // Translations into English are put there as well. A song that's also written down in English letters
    // wasn't English to begin with.
    let all: usize = votes.values().sum();
    if votes.contains_key(LATIN) && votes.iter().any(|(s, n)| *s != LATIN && *s != "English" && n * 4 >= all) {
        votes.remove("English");
    }
    // Many write Hindi or Telugu songs down in English letters; the real ones say what language it is.
    if votes.get("English").is_none_or(|e| e * 2 < votes.values().sum()) && votes.len() > 1 {
        votes.remove(LATIN);
    }
    let most = votes.iter().max_by_key(|(s, n)| (**n, **s)).map(|(s, _)| s.to_string());
    let own = named_language(&song.title, &song.album).map(|(_, s)| s.to_string()).filter(|s| fits.iter().any(|f| same(&f.lyrics.script, s))).or(most);
    for f in fits.iter_mut().filter(|f| own.as_ref().is_some_and(|o| same(&f.lyrics.script, o))) {
        f.score += 60.0;
    }
    fits.sort_by(|a, b| b.score.total_cmp(&a.score));
    // Many entries are copies of each other with other times: one of each is enough.
    let mut seen = HashSet::new();
    let mut list: Vec<Lyrics> = fits.into_iter().map(|f| f.lyrics).filter(|l| seen.insert(opening(&l.text))).collect();
    let mut scripts = HashSet::new();
    let first: Vec<bool> = list.iter().map(|l| scripts.insert(l.script.clone())).collect();
    let mut first = first.into_iter();
    let (mut shown, rest): (Vec<_>, Vec<_>) = list.drain(..).partition(|_| first.next().unwrap());
    shown.extend(rest);
    shown.truncate(MAX_VERSIONS);
    shown
}

/// "English" is written in Latin letters.
fn same(script: &str, wanted: &str) -> bool {
    script == wanted || script == "English" && wanted == LATIN
}

/// The first words, without the times.
fn opening(text: &str) -> String {
    let untimed: String = text.lines().map(|l| l.rsplit(']').next().unwrap_or(l)).collect();
    letters(&untimed).chars().take(24).collect()
}

/// Whether to look no further: the right words with times, in the song's own language.
fn settled(song: &Song, found: &[Lyrics]) -> bool {
    found.first().is_some_and(|l| l.timed && match named_language(&song.title, &song.album) {
        Some((_, script)) => same(&l.script, script),
        // English letters alone may be the only ones found yet.
        None => l.script != LATIN,
    })
}

fn search(song: &Song) -> Result<Vec<Lyrics>, String> {
    let agent = ureq::Agent::config_builder().https_only(true).timeout_global(Some(Duration::from_secs(20))).build().new_agent();
    let ask = |query: &[(&str, &str)]| -> Result<Vec<Entry>, String> {
        let mut request = agent.get(SEARCH);
        for (key, value) in query {
            request = request.query(*key, *value);
        }
        let mut answer = request.call().map_err(|e| match e {
            ureq::Error::StatusCode(_) => "LRCLIB is busy. Try again in a moment.",
            _ => "Couldn't reach LRCLIB. Are you online?",
        })?;
        let text = answer.body_mut().read_to_string().map_err(|e| e.to_string())?;
        serde_json::from_str(&text).map_err(|_| "LRCLIB sent something unexpected.".into())
    };
    let names = names(&song.title);
    let name = names[0].text.as_str();
    let artist = song.artist.split([',', '&', '·']).next().unwrap_or("").trim();
    // LRCLIB answers with 20 entries at most, so the next question is a narrower or another one.
    let film = film(song);
    let mut questions: Vec<Vec<(&str, &str)>> = vec![];
    if let Some((language, _)) = named_language(&song.title, &song.album) {
        questions.push(vec![("track_name", name), ("album_name", language)]);
    }
    if !artist.is_empty() {
        questions.push(vec![("track_name", name), ("artist_name", artist)]);
    }
    if let Some(film) = &film {
        questions.push(vec![("track_name", name), ("album_name", film)]);
    }
    questions.extend(names.iter().map(|n| vec![("track_name", n.text.as_str())]));
    questions.truncate(5);
    let (mut entries, mut found) = (vec![], vec![]);
    for question in questions {
        match ask(&question) {
            Ok(more) => entries.extend(more),
            // What's found already is better than an error.
            Err(e) if found.is_empty() => return Err(e),
            Err(_) => break,
        }
        found = pick(song, &entries);
        if settled(song, &found) {
            break;
        }
    }
    Ok(found)
}

/// The film or album, without the likes of "(Original Motion Picture Soundtrack)": from the title's
/// 'From "..."', or the album when it isn't just the song's own name.
fn film(song: &Song) -> Option<String> {
    let quoted = song.title.split_once("From \"").and_then(|(_, r)| r.split_once('"')).map(|(f, _)| f.to_string());
    let film = bare(&quoted.unwrap_or_else(|| song.album.clone()));
    (!film.is_empty() && letters(&film) != letters(&bare(&song.title))).then_some(film)
}

/// An .lrc file with the song's name, or the words saved in the song itself.
fn local(path: &Path) -> Option<Lyrics> {
    let text = std::fs::read(path.with_extension("lrc")).ok().map(|b| String::from_utf8_lossy(&b).into_owned()).filter(|t| !t.trim().is_empty())
        .or_else(|| crate::library::lyrics_tag(path))?;
    Some(Lyrics { script: written(&text), text, timed: true, online: false, instrumental: false })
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

    fn called(title: &str) -> Vec<String> {
        names(title).into_iter().map(|n| n.text).collect()
    }

    #[test]
    fn what_a_song_may_be_called() {
        assert_eq!(called("Vellichudare (From \"Irandu Vaanam\")"), ["Vellichudare"]);
        assert_eq!(called("Blinding Lights (Official Video) feat. Someone"), ["Blinding Lights"]);
        assert_eq!(called("Hukum - Thalaivar Alappara | Jailer | Anirudh"), ["Hukum - Thalaivar Alappara", "Hukum", "Thalaivar Alappara"]);
        assert_eq!(called("(Intro)"), ["(Intro)"]);
        assert_eq!(called(")("), [")("]);
    }

    #[test]
    fn a_film_song_is_found_under_its_singer() {
        let s = song("Vellichudare (From \"Irandu Vaanam\")", "Dhibu Ninan Thomas", "", 254);
        let found = pick(&s, &[entry("Vellichudare", "Kapil Kapilan", "Irandu Vaanam", 255.0, "words")]);
        assert_eq!(found.len(), 1);
        assert!(found[0].timed);
    }

    #[test]
    fn another_song_of_the_same_name_is_left_out() {
        let s = song("Hello", "Adele", "25", 295);
        let found = pick(&s, &[entry("Hello", "Lionel Richie", "Can't Slow Down", 250.0, "wrong"), entry("Hello There", "Adele", "25", 295.0, "wrong"), entry("Hello", "Adele", "25", 296.0, "right")]);
        assert_eq!(found.iter().map(|l| l.text.as_str()).collect::<Vec<_>>(), ["[00:01.00] right"]);
    }

    #[test]
    fn a_video_with_an_intro_gets_the_words_without_times() {
        let s = song("The Weeknd - Blinding Lights (Official Video)", "TheWeekndVEVO", "", 220);
        let found = pick(&s, &[entry("Blinding Lights", "The Weeknd", "After Hours", 200.0, "words")]);
        assert_eq!((found[0].timed, found[0].text.as_str()), (false, "words"));
    }

    #[test]
    fn copies_are_shown_once_and_other_languages_stay() {
        let s = song("Hukum", "Anirudh Ravichander", "Jailer", 207);
        let found = pick(&s, &[entry("Hukum", "Anirudh Ravichander", "Jailer", 208.0, "one"), entry("Hukum", "Anirudh Ravichander", "Jailer", 207.0, "one"), entry("Hukum", "Anirudh Ravichander", "Jailer", 207.0, "two")]);
        assert_eq!(found.len(), 2);
    }

    #[test]
    fn a_station_gives_no_length() {
        let s = song("Hello", "Adele · Some FM", "", 0);
        let found = pick(&s, &[entry("Hello", "Someone", "Else", 200.0, "wrong"), entry("Hello", "Adele", "25", 295.0, "right")]);
        assert_eq!(found.iter().map(|l| (l.text.as_str(), l.timed)).collect::<Vec<_>>(), [("right", false)]);
    }

    #[test]
    fn an_lrc_file_next_to_the_song_comes_first() {
        let dir = std::env::temp_dir().join(format!("island-lyrics-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("a.lrc"), "[00:01.00] hi").unwrap();
        let found = tauri::async_runtime::block_on(lyrics(song("a", "", "", 1), Some(dir.join("a.mp3").to_string_lossy().into_owned()), false)).unwrap();
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(found, [Lyrics { script: "Latin".into(), text: "[00:01.00] hi".into(), timed: true, online: false, instrumental: false }]);
    }

    const TAMIL: &str = "நான் பாக்குறேன் பாக்குறேன்";
    const TELUGU: &str = "చూపే బంగారమాయెనే శ్రీవల్లి";
    const ROMAN: &str = "Choope bangaaramaayene srivalli maate maanikyamaayene";

    #[test]
    fn a_dubbed_song_is_shown_in_the_language_the_album_names() {
        let all = || vec![entry("Srivalli", "Sid Sriram", "Pushpa", 221.0, TELUGU), entry("Srivalli", "Sid Sriram", "Pushpa", 221.0, "చూపే another"), entry("Srivalli", "Sid Sriram", "Pushpa", 221.0, TAMIL)];
        let first = |album: &str| pick(&song("Srivalli", "Sid Sriram", album, 221), &all())[0].script.clone();
        assert_eq!(first("Pushpa - The Rise (Tamil)"), "Tamil");
        assert_eq!(first("Pushpa - The Rise"), "Telugu", "the most common one");
        assert_eq!(first("Pushpa - The Rise (Hindi)"), "Telugu", "Hindi isn't there");
        assert!(!settled(&song("Srivalli", "", "Pushpa (Hindi)", 221), &pick(&song("Srivalli", "Sid Sriram", "Pushpa (Hindi)", 221), &all())), "worth another question");
    }

    #[test]
    fn its_own_letters_come_before_english_ones() {
        let s = song("Srivalli", "Sid Sriram", "Pushpa", 221);
        let e = |t| entry("Srivalli", "Sid Sriram", "Pushpa", 221.0, t);
        let found = pick(&s, &[e(ROMAN), e("Choope bangaram"), e("Choopey bangaram"), e(TELUGU)]);
        assert_eq!(found.iter().map(|l| l.script.as_str()).collect::<Vec<_>>(), ["Telugu", "Latin", "Latin", "Latin"]);
        // A version made for elsewhere isn't the original.
        let other = || Entry { track_name: Some("Srivalli (English Version)".into()), ..e("I know that you are the one for me") };
        assert_eq!(pick(&s, &[other(), other(), other(), e(TELUGU)])[0].script, "Telugu");
        // And neither is a translation, however many there are.
        let found = pick(&s, &[e("I know that you are the one for me"), e("Is it the end of my day"), e(ROMAN), e(TELUGU)]);
        assert_eq!(found[0].script, "Telugu");
        // An English song that someone translated stays English.
        let found = pick(&s, &[e("I know that you are the one for me"), e("Is it the end of my day"), e(TELUGU)]);
        assert_eq!(found[0].script, "English");
    }

    #[test]
    fn what_a_text_is_written_in() {
        for (text, script) in [(TAMIL, "Tamil"), (TELUGU, "Telugu"), ("मुझको इतना बताए कोई", "Hindi"), ("無敵の笑顔で荒らすメディア", "Japanese"), ("故事的小黃花", "Chinese"), ("보고 싶다 yeah", "Korean"),
            ("آگ لاواں مجبوری نوں", "Arabic"), ("Sí, sabes que ya llevo un rato mirándote", "Latin"), ("I'm in love with the shape of you", "English"), ("ஹே, இங்க நான் தான் king'uh", "Tamil"), ("", "Latin")] {
            assert_eq!(written(text), script, "{text}");
        }
    }

    #[test]
    fn accents_and_other_letters_match() {
        let s = song("Tú", "maye", "", 180);
        assert_eq!(pick(&s, &[entry("Tu\u{301}", "Maye", "", 180.0, "x")]).len(), 1);
        let s = song("Spring Day", "BTS", "You Never Walk Alone", 274);
        assert_eq!(pick(&s, &[entry("봄날 (Spring Day)", "방탄소년단", "Proof", 274.0, "보고 싶다")]).len(), 1);
        assert_eq!(film(&song("Vellichudare (From \"Irandu Vaanam\")", "", "Vellichudare (From \"Irandu Vaanam\")", 1)).as_deref(), Some("Irandu Vaanam"));
        assert_eq!(film(&song("Hello", "", "Hello", 1)), None);
    }

    /// Asks the real LRCLIB: cargo test -- --ignored --nocapture real_lrclib
    #[test]
    #[ignore]
    fn real_lrclib() {
        let mut wrong = vec![];
        for (title, artist, album, seconds, script) in [
            ("Vellichudare (From \"Irandu Vaanam\")", "Dhibu Ninan Thomas", "Vellichudare (From \"Irandu Vaanam\")", 254, "Tamil"),
            ("Hukum - Thalaivar Alappara (From \"Jailer\")", "Anirudh Ravichander, Super Subu", "Jailer (Tamil)", 207, "Tamil"),
            ("Srivalli", "Sid Sriram", "Pushpa - The Rise (Tamil)", 221, "Tamil"), ("Srivalli", "Sid Sriram", "Pushpa - The Rise (Telugu)", 221, "Telugu"),
            ("Tum Hi Ho", "Mithoon, Arijit Singh", "Aashiqui 2 (Original Motion Picture Soundtrack)", 262, "Hindi"), ("Kesariya", "Pritam", "Brahmastra", 268, "Hindi"),
            ("Samajavaragamana", "Sid Sriram", "Ala Vaikunthapurramuloo", 219, "Telugu"), ("Malare", "Vijay Yesudas", "Premam", 316, "Malayalam"),
            ("Excuses", "AP Dhillon", "Excuses", 176, "Punjabi"), ("Pasoori", "Ali Sethi, Shae Gill", "Coke Studio Season 14", 224, "Arabic"),
            ("Tamally Maak", "Amr Diab", "Tamally Maak", 270, "Arabic"), ("Spring Day", "BTS", "You Never Walk Alone", 274, "Korean"),
            ("晴天", "Jay Chou", "葉惠美", 269, "Chinese"), ("Idol", "YOASOBI", "Idol", 213, "Japanese"), ("Despacito", "Luis Fonsi", "Vida", 229, "Latin"), ("Shape of You", "Ed Sheeran", "÷", 233, "English"),
        ] {
            let found = search(&song(title, artist, album, seconds));
            let got = found.as_ref().map(|f| f.iter().map(|l| format!("{}{}", l.script, if l.timed { "" } else { " (no times)" })).collect::<Vec<_>>());
            println!("{title} [{album}]: {got:?}");
            if !found.is_ok_and(|f| f.first().is_some_and(|l| l.script == script)) {
                wrong.push(title);
            }
            std::thread::sleep(Duration::from_millis(700));
        }
        assert!(wrong.is_empty(), "{wrong:?}");
    }
}
