# How linnotch is built

linnotch is a [Tauri 2](https://tauri.app/) app: a **React** page (the island you see) running in a transparent **WebView2** window, plus a **Rust** side that talks to Windows. The page asks Rust for things with `invoke("command")`; Rust tells the page about changes with events (`listen("event")`).

## Folders

```
linnotch/
├── src/                      The island's UI (React + TypeScript + Tailwind)
│   ├── main.tsx              Entry point
│   ├── App.tsx               The island itself: views, dock, drag and drop, file conversion
│   ├── index.css             Tailwind and the few keyframe animations
│   ├── assets/               The linnotch icon used inside the UI
│   ├── components/           Shared pieces: icons (Hugeicons), tooltips, the dial, small controls
│   ├── lib/                  Small helpers: storage (localStorage that never throws)
│   ├── island/               The resting notch, its pop-ups (battery, volume…) and the capsule they drop out in (drop.tsx), the tabs as dots at the side (rail.tsx, its maths in railmath.ts), hiding it and its menu; Kit (kit.tsx), and Kit out on the screen (pet.tsx, body.tsx)
│   └── features/             One folder per tab or feature
│       ├── music/            The Music tab (view.tsx): now playing, lyrics (lyrics.tsx, lrc.ts), songs + player, playlists, radio
│       ├── system/           System tab: how busy the PC is
│       ├── timer/            Timer, Pomodoro, stopwatch, alarms (+ the text parsers)
│       ├── clipboard/        Clipboard history (+ the smart JSON/JWT/… detector)
│       ├── notes/            Notes
│       ├── notifications/    Notification stack (stack.tsx) and tab, their history, muted apps, one-time codes
│       ├── screenshots/      Screenshots: the tab and pop-up, text from a picture, the editor
│       ├── downloads/        "Download finished" pop-up
│       ├── files/            Drag a file in: Open with / Convert
│       ├── tray/             Tray: files dropped on the notch, to drag out later
│       ├── controls/         Controls: volume, the volume of each app (mixer.tsx), brightness, sound output, microphone, keep awake
│       ├── developer/        Developer tab: tasks, Claude Code, ports, GitHub, tools
│       ├── pins/             Bookshelf: pinned apps, folders and files
│       └── settings/         Settings tab: updates, look, shortcuts, the tabs: bar or dots, which ones, their order
├── src-tauri/                The Rust side
│   ├── src/lib.rs            Startup, the window watch loop, global shortcuts, tray, commands list
│   ├── src/platform.rs       Every Win32 window trick (click-through, always on top, foreground…)
│   ├── src/system.rs         Battery, volume, brightness, mic/camera use, Bluetooth, notifications
│   ├── src/controls.rs       Sets volume, brightness, sound output and mic mute; keeps the PC awake
│   ├── src/media.rs          Now playing (Windows media controls)
│   ├── src/library.rs        Music folder scan, tags, cover art
│   ├── src/lyrics.rs         Lyrics: from the song file, an .lrc file, or LRCLIB once turned on
│   ├── src/mixer.rs          The volume of each app
│   ├── src/radio.rs          Song-on-air titles from radio streams
│   ├── src/convert.rs        File conversion through FFmpeg
│   ├── src/ffmpeg.rs         Downloads FFmpeg when the PC has none: one pinned build
│   ├── src/fetch.rs          Downloads that must match a pinned size and SHA-256
│   ├── src/openwith.rs       Apps that can open a file, and launching them
│   ├── src/clipboard.rs      Clipboard history and the secret guard
│   ├── src/screenshots.rs    New screenshots, text recognition, edited copies
│   ├── src/downloads.rs      Finished downloads
│   ├── src/stats.rs          System tab: processor, memory, graphics, drives, network, busiest apps
│   ├── src/notes.rs          Notes files
│   ├── src/focus.rs          Focus sessions: keeps other apps out of the way
│   ├── src/pins.rs           Bookshelf pins
│   ├── src/pet/              Kit out on the screen: what Kit does (brain.rs), and the small window that follows (mod.rs)
│   ├── src/grab.rs           Screen tools: the frozen screen to copy text or a colour from
│   ├── src/taskbar.rs        Brings the taskbar back for people who had 1.0.0's desktop dock on
│   ├── src/dev.rs            Developer tab: local endpoint, ports, Docker, GitHub, setup and cleanup
│   ├── src/update.rs         Signed updates from GitHub releases
│   ├── src/bin/notch.rs      The `notch` command (a separate small console program)
│   ├── src/bin/notch-hook.rs The same without a window, for Claude Code's hooks
│   ├── capabilities/         What the page may call (Tauri permissions)
│   └── tauri.conf.json       Window, bundle and app settings
├── scripts/                  Self-checks for the pure TypeScript parts (`npm test`)
├── installer/                Inno Setup script and build.ps1 → installer/Output/
└── .github/                  Issue forms, and the workflow that closes pull requests
```

Each front-end feature folder usually has a `useSomething()` hook (state, events from Rust) and a `SomethingView` (the tab). Files are named after what they show, and the Rust file with the same name is its other half (`features/notes/notes.tsx` ↔ `src-tauri/src/notes.rs`).

## Checks

```powershell
npm test                              # TypeScript, the parser self-checks and the Rust tests
```

## Rules learned the hard way (don't undo these)

1. **The window must be created visible** (`tauri.conf.json`). If it's created hidden and shown later, WebView2 registers its own drop target over Tauri's, and every file drop is silently rejected.
2. **Don't set `focusable: false`.** WebView2 then ignores clicks.
3. **Never use `outer_position()` for hit-testing.** It jumps by the hidden frame size whenever click-through toggles; use the position set at startup.
4. **Change window styles only in `platform.rs`,** never through Tauri setters at runtime. Tauri rewrites every style from its own flags whenever one changes (which is also why `set_ignore_cursor_events` isn't used).
5. **The hit area is the size the UI reports through `set_pill`.** It always starts at the screen's top edge, also for the floating pill: the strip above it belongs to it, or the island would close as the mouse comes down from the edge. Rust doesn't know the layout, so React measures it and tells Rust. "Pinned" only keeps the island open; click-through still follows the cursor, so the transparent part of the window never blocks clicks underneath. At rest it reports only 2 px of the top edge until the cursor is there, then the bend; the right-click menu adds its own box while it's open. A pop-up is a second box (`drop`) under the edge; while a notification is dragged it's as wide as the window, or the drag would lose the mouse.
6. **Conversion outputs are reserved with `create_new`** before FFmpeg runs. A failed run deletes only the file it reserved, and inputs are never written or deleted.
7. **The cursor is polled at about 30 Hz,** because a click-through window gets no mouse events, and at about 10 Hz after 2 seconds without any input.
8. **`ELECTRON_RUN_AS_NODE` and `VSCODE_*` are removed from the environment at startup.** When it's started from VS Code, the island would otherwise pass them on, and every Electron app it opens (VS Code, Cursor…) starts as plain Node and exits at once.
9. **Always-on-top is re-asserted** on every foreground change and once a second (not during fullscreen apps). `alwaysOnTop` alone lets newly opened apps end up above the island.
10. **Only one linnotch runs at a time** (the named mutex `Local\linnotch.island`). A dev build and an installed copy can't run together; quit one from the tray first.
11. **An unreadable file isn't an empty one.** Before changing something of the user's (PATH, shell profiles, Claude's settings, notes), read it with an error for anything but "not found", and write with `platform::write_atomic`. Otherwise one failed read wipes it.
12. **Keep `taskbar.rs` and `--restore-taskbar`.** 1.0.0 had a desktop dock that hid the Windows taskbar. Someone who updates from it with the dock on gets their taskbar back only through these.
13. **tao drops click-through** when it creates, sizes or moves a window. Set it again afterwards, or the invisible part of the window blocks clicks.
14. **Never shorten what Allow / Deny shows.** A question is shown whole or handed to the terminal, and every answer carries the number of the question it's for.
15. **Kit's window (`pet/`) must be made with the island's browser arguments** and from an `async` command. WebView2 refuses a second window in the same data folder with other arguments, and making one in an ordinary command locks up.
16. **No endless `motion` or CSS animations on anything that shows at rest:** Kit in the notch or out on the screen, the music bars. They redraw the window at the screen's full rate (144 times a second on some) all day: a song playing cost over half a processor core. Use `Move`, `useMove` and `Drift` in `move.tsx`, which draw 24 times a second (15 in the island) and only when something visibly changes.
17. **The screen tools' window covers the whole screen, so it must never get stuck.** `guard()` in grab.rs closes it on Escape without the page's help, when another window comes to the front, when its page never shows, and after two minutes.
18. **Don't put anything that changes by itself in `App`'s state,** like the song's position: every change draws the whole island again. What shows it asks for it (`usePosition`).
19. **Don't ask Windows for the list of notifications every second.** It was half of what the app itself used. `slow()` in system.rs looks at whether Windows' notification store has changed, and lists them only then and every 10 seconds.
