# linnotch

**A Dynamic Island for Windows.** linnotch sits at the top of your screen. It shows what's playing, your notifications, timers and more, and opens into a panel of everyday tools with a click.

Found a problem or have an idea? [Tell us](https://github.com/v25group/linnotch/issues).

Made by [V25Group](https://www.v25group.com/) (Venticinque Aeyon Groupe).

---

## What it does

**At a glance.** The resting notch is small: Kit, plus only what's going on right now (music, a timer, a low or charging battery, the mic or camera in use). When something happens it briefly grows: a song change, a notification with the real app icon, a finished download, a screenshot, volume or brightness changes, the mic or camera in use, and timers and alarms going off.

**It keeps out of your way.** When the mouse comes near, the notch slips into the top edge, so the tabs and buttons under it stay usable; it comes back when the mouse leaves. To open it, touch the middle of the top edge and click the small bend that grows there. Inside is a dock of tabs:

| Tab | What's in it |
| --- | --- |
| **System** | How busy your PC is: processor, memory, graphics, storage and battery on a dial, the apps using it most, network speed, and how long it has been on. Only measured while the tab is open. |
| **Controls** | Volume, for the whole PC and for each app, brightness of the built-in screen, where the sound plays, and buttons to mute the microphone (Ctrl+Alt+K from anywhere), keep the PC awake (30 minutes to 2 hours, or until you turn it off), and Do Not Disturb. Restart and shut down are at the top right; both ask first. **Modes** (Work, Meeting, Study, Night, or your own) set several of these with one click, start a timer and open your apps; clicking again puts things back. |
| **Music** | **Now playing**: controls for Spotify, browsers and any app using Windows media controls, with cover art, seek bar, shuffle and repeat, what linnotch played last, and **lyrics** that follow the song. **Songs**: plays a music folder of your choice. **Playlists** of those songs. **Radio**: over 50,000 live stations from Radio Browser, with what's on air, favourites, and India / Tamil / genre filters. |
| **Timer** | A dial with everything next to it. **Pomodoro**: focus, break and long break, four sessions, a to-do to work on, and the sessions you finished today. **Timer** of any length with a label, **Focus** (pick the apps you work in; any other app is minimised and pop-ups are quiet until the time is up), **Stopwatch** with laps, **Alarms**. |
| **Clipboard** | Your last copies as cards; click one to paste it where you were. Search them, filter by text, links, images or colours, and pin what you paste often. Passwords are never kept, and API keys are hidden and forgotten after a minute. |
| **Tray** | Files and folders you dropped on the notch. Drag one, or all of them, out into any app, or copy them to paste. The originals stay where they are. |
| **Quick note** | Notes that save as you type, as cards you can search, colour and pin, with checklists. They're plain text files. Ctrl+S saves now, Ctrl+N starts a new note. The same files open in Notepad. |
| **Notifications** | Your notifications of the last 3 days by app, with a search, Do Not Disturb, and muting an app for a while or for good. One-time codes (OTP) can be copied in one click. Several at once stack up: drag the front one left or right for the next. Move onto a pop-up to see the last messages of that chat, open its app, mute or dismiss it. |
| **Screenshots** | Recent screenshots with a big preview: drag one into any app, copy it, get the text out of it (read on your PC, in the languages Windows has), or edit it: crop, draw, arrows, boxes, and hiding private parts. The original is kept. Also: copy the text in any part of the screen, or pick a colour from it. |
| **Bookshelf** | Apps, folders and files you pin, opened in one click. Hidden at first: add it in Settings → Tabs. |
| **Developer** | See below. Off on a new install: turn it on in Settings → Tabs. |
| **Settings** | **General**: start with Windows, hide the notch, whether Music opens with the player or the lyrics, and updates (install now, or automatically). **Kit**: the fox or just its eyes, what Kit wears or which eyes and glow (some of it earned), special days, and letting Kit out to walk along your taskbar. **Look**: a notch at the edge or a floating pill, its size at rest, and a colour. **Tabs**: a bar under the island or dots at its side, click or just point to change tab, which tab the island opens on; drag them into your own order, choose which ones are shown (at least 4), or open a hidden one. **Shortcuts**: every keyboard shortcut. |

### Hide the notch

Right-click the island → **Hide the notch** (also in Settings → General). The notch doesn't come back when the mouse leaves: nothing shows until you touch the middle of the top edge, and the bend opens the island as always. When you leave, it's hidden again. Shortcuts still open it.

While it's hidden, only what needs you comes out: timers and alarms, the next calendar event, a low battery, Claude Code waiting for an answer, and an app that Focus minimised. Right-click the bend → **Always show the notch** brings it back.

**Drag files onto the notch** to keep them in the Tray, or drop one on an app to open it there. Songs can play right in linnotch, and text files open as notes. **Hold Shift while dragging** to convert audio, video or images to another format (the first time, linnotch offers to download FFmpeg for it). **Hold Ctrl while dragging** to pin apps, folders or files to the Bookshelf.

### For developers

- **Watch long commands:** run `notch npm test` (or any command), or turn on automatic watching. The island shows it running, then ✓ or ✗ with the time and the last error line. Click the pop-up to jump back to that terminal.
- **Claude Code:** pop-ups when Claude needs you or finishes, and **Allow / Deny** for its permission requests right from the island.
- **Ports:** your running dev servers (and Docker containers) with open, copy URL and stop. When a command fails with "port already in use", one click frees the port.
- **GitHub:** your pull requests and their checks, reviews waiting for you, assigned issues and workflow runs, with pop-ups when checks finish. Uses the GitHub CLI's own login.
- **Smart clipboard:** recognises JSON, JWTs, Base64, timestamps, UUIDs and colours, and converts them in one click.
- **Tools:** a fresh UUID, timestamp or password, one click to copy.

## Keyboard shortcuts

Hold **Ctrl + Alt**, then:

| Key | Action | Key | Action |
| --- | --- | --- | --- |
| Space | Play / pause | T | Timer |
| N | Next song | V | Clipboard |
| B | Previous song | S | Screenshots |
| I | Open / close the island | D | Developer |
| L | Songs | F | Radio (FM) |
| X | Copy text on the screen | P | Pick a colour |
| K | Mute / unmute the microphone | | |

If another app already uses one of these, linnotch skips that one and the rest still work.

## Install

1. Download **`linnotch-1.3.0-setup.exe`** from [Releases](https://github.com/v25group/linnotch/releases).
2. Run it. It installs for your user only, with no admin rights needed.
3. **Windows SmartScreen** may say "Windows protected your PC", because linnotch isn't code-signed yet. Click **More info → Run anyway**.

The installer can start linnotch when you sign in, and installs Microsoft Edge WebView2 if your PC doesn't have it (Windows 11 already does).

**Requirements:** Windows 10 (1809 or newer) or Windows 11, 64-bit.

**Optional extras:**

- **GitHub CLI**, for the GitHub pane: `winget install GitHub.cli`, then `gh auth login`

**Quit or change settings:** right-click (or click) the linnotch icon in the system tray, where you'll find Start with Windows, Report an issue, and Quit. The island's own right-click menu has Settings, Do Not Disturb and Quit too.

**Uninstall:** Settings → Apps → linnotch → Uninstall. This also removes everything the Developer tab set up: the `notch` command, the shell integration and the Claude Code hooks. It removes FFmpeg too, if linnotch downloaded it. Your notes in `Documents\linnotch\Notes` are kept.

## Privacy

linnotch runs on your PC and has no account, analytics or tracking. It only goes online for:

- **Radio:** the station list and streams, from Radio Browser and the stations themselves.
- **Lyrics:** off until you turn it on in the lyrics themselves. Then, only while they're open, the name, artist and album of the song go to [LRCLIB](https://lrclib.net), a free collection of lyrics.
- **GitHub:** updates, FFmpeg if you choose to download it for converting files, and the GitHub pane if you use it, through your own GitHub CLI.

Notifications, clipboard history, screenshots and notes never leave your PC, and what you play doesn't either unless you turn on lyrics. Clipboard history lives only in memory; just the items you pin are saved, in `%APPDATA%\linnotch`, and the uninstaller removes them. The last 3 days of notifications are saved on this PC too, except messages with a one-time code, until you clear them or uninstall.

## Feedback

This project is **open source but not open to contributions**: pull requests are closed automatically. Your feedback is very welcome:

- **Found a bug?** [Open a bug report](https://github.com/v25group/linnotch/issues/new?template=bug_report.yml).
- **Have an idea?** [Suggest a feature](https://github.com/v25group/linnotch/issues/new?template=feature_request.yml).
- **Security problem?** See [SECURITY.md](SECURITY.md). Please don't post it publicly.

See [CONTRIBUTING.md](CONTRIBUTING.md) for why.

## Build from source

You need [Node.js](https://nodejs.org/) 20+, [Rust](https://rustup.rs/) (stable, MSVC) and, for the installer, [Inno Setup 6](https://jrsoftware.org/isinfo.php).

```powershell
npm install
npm run tauri dev                 # run it while developing
.\installer\build.ps1             # release build + installer -> installer\Output\
npm test                          # TypeScript, the self-checks and the Rust tests
```

**How the code is organised:** `src/` is the island's interface (React), split into `island/` (the notch and its pop-ups) and `features/` (one folder per tab). `src-tauri/` is the Rust side that talks to Windows. The full map, and the rules about Windows and WebView2 that shouldn't be undone, are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Credits

Built with [Tauri](https://tauri.app/), [React](https://react.dev/), [Motion](https://motion.dev/), [Tailwind CSS](https://tailwindcss.com/) and [Hugeicons](https://hugeicons.com/) (free set). Radio stations from [Radio Browser](https://www.radio-browser.info/). File conversion by [FFmpeg](https://ffmpeg.org/) (installed separately).

## License

[MIT](LICENSE) © 2026 Venticinque Aeyon Groupe (V25Group)
