# Iris – Developer documentation

This file is for whoever works on the code. Usage and features from the user's point of view are in the [user guide](GUIDE.md) (overview: [README](../README.md)). This file explains **how the program is built**, which interfaces exist and how to add typical extensions cleanly.

---

## Contents

1. [Architecture overview](#1-architecture-overview)
2. [Startup sequence](#2-startup-sequence)
3. [Data model](#3-data-model)
4. [IPC interface (window ⇄ main process)](#4-ipc-interface)
5. [Starting and quitting games](#5-starting-and-quitting-games)
6. [Input and input layers](#6-input-and-input-layers)
7. [The UI (`src/`)](#7-the-ui-src)
8. [Phone remote: protocol](#8-phone-remote-protocol)
9. [Recipes: typical extensions](#9-recipes-typical-extensions)
10. [Conventions](#10-conventions)
11. [Testing and debugging](#11-testing-and-debugging)
12. [Workflow: Git, backup, release](#12-workflow-git-backup-release)
13. [Known debts and ideas](#13-known-debts-and-ideas)

---

## 1. Architecture overview

```
┌────────────────────────── Electron ───────────────────────────┐
│                                                               │
│  Main process (Node)                 Window (Chromium)        │
│  main/main.js                        src/index.html           │
│   ├ launcher.js ─ processes.js        ├ util.js (namespace)   │
│   ├ ipc-*.js  (IPC per area)          ├ app.js  (core)        │
│   ├ library.js ─ scanner.js           ├ electron-bridge.js    │
│   ├ artwork.js ─ net.js               ├ manager.js, settings  │
│   ├ store.js (Steam store, shared)    ├ view-kit.js, stores   │
│   ├ elevate.js, install-kit.js, dl.js ├ browser-view.js       │
│   ├ browser.js, modules/              ├ modules/*             │
│   ├ guide.js ─ Rust helper            └ osk.js                │
│   └ companion.js ─ sysinfo.js                                 │
│        │ HTTP/SSE over Wi-Fi                                  │
│        ▼                                                      │
│   Phone: src/remote.html                                      │
│                                                               │
│  preload.js: irisNative.invoke(cmd,args) / .listen(evt,cb)    │
└───────────────────────────────────────────────────────────────┘
```

Ground rules:

- The window has **no** Node and no system access (`contextIsolation: true`, `nodeIntegration: false`). Everything that concerns the system goes through the bridge in `preload.js`.
- The main process is the only place that reads files, starts/ends processes, talks to the network or controls Windows.
- The UI is plain HTML/CSS/JS without a framework and without a build step. Scripts are loaded in order in `index.html` (see section 7).
- Everything is drawn on a fixed area of **1920×1080** that is scaled to fit the window.

### Main process modules

All files of the main process are in the folder `main/`, the UI is in `src/`. File names without a folder in this document mean `main/<file>` for the main process and `src/<file>` for the UI.

| File | Responsibility |
|---|---|
| `main.js` | Window, Guide/overlay control (`onGuide`, `backToGame`, freezing), power, shortcuts, start/end of the application; creates the building blocks and passes them to the `ipc-*.js`. Its own IPC commands are only `launch_game`, `close_game`, `power_action`, `overlay_*`, `resume_game`, `app_info` |
| `launcher.js` | `create({log, send, library, popup, overlay, bringToFront, lostFocus, syncFrontMode, shell, app, launchArgs})` → `{launch, closeGame, gameWindow, gamePids, endSession, active, state, trackedPids, runningName}`: start games (by ID only), watch them (`watchGame`), process tree (`tracked`), quit politely and forcefully, play time (section 5) |
| `limits.js` | Time limits and thresholds of the main process in one place (watch interval, "game never started", polite quit, cleanup, helper restart, Guide hold time, log size) |
| `ipc-library.js` | `register({...})`: `scan_games`, `scan_programs`, `add_games`, `pick_exe`, `edit_game`, `remove_game`, `restore_hidden`, `hidden_count` |
| `ipc-art.js` | `register({...})`: `load_art`, `art_*`; hue of an image for the background glow (`artHue`) |
| `ipc-downloads.js` | `register({...})`: what belongs to no single downloader (formerly in `ipc-altstore.js`): `repack_game_state`, `repack_uninstall_game` (Library → "Uninstall game" via the downloader modules and Recomps), `downloads_info`, `downloads_clear` (download folder), `game_admin_state`, `game_admin` ("Run as administrator", `admin.js`) |
| `ipc-files.js` | `register({...})` → `{showInIris, showFile}`: file manager `fs_list`, `files_*`; `open_path` (Settings → System) |
| `ipc-browser.js` | `register({...})`: `browser_*`, `clipboard_*` (the browser itself is created by `main.js`, which needs it for the window) |
| `ipc-remote.js` | `register({...})` → `{settings, resume, stop}`: start the phone remote (`companion.js`) when needed; `remote_*`; keeps the copy of the UI settings |
| `preload.js` | Bridge `irisNative` |
| `providers.js` | Providers and modules: `register`, `list(kind)`, `scanLibrary()`, `activate(ctx)` → `{start, stop}` (section 3, "Providers and modules") |
| `scanner.js` | Detects installed games per store (Steam, Epic, GOG, Ubisoft, Xbox), each one as a library provider (`providers`); `steamInstallState(appid)` reads the state of a Steam installation from the `appmanifest` |
| `library.js` | Library = scan + own programs + changes; saves `games.json` |
| `programs.js` | Searches for more programs to add |
| `artwork.js` | Covers/banners: SteamGridDB, own images, cache, hue |
| `main/modules/discord/` | Module Discord: `index.js` (registration as a module, IPC commands `discord_*`, start/end, object for the phone server under `exports`) and `discord.js`: `create({dir, safeStorage, emit, log, connect, fetch, throttle})`: connection to the local Discord client (Local RPC over an IPC socket): sign-in, voice state, commands (section 5, "Discord"); tested with a fake Discord server |
| `store.js` | Steam store data, image addresses (used by the Steam online module, the Altstore and the phone) |
| `net.js` | `fetchT`: `fetch` with a time limit (default 15 s) and a readable error message; all network requests in `store.js`, `main/modules/steam-online/steam.js`, `artwork.js` go through it |
| `userdata.js` | `pinUserData(app)`: fix the data folder `Iris` and take over the old `irius` once; called at the very start of `main.js` |
| `overlay-window.js` | `create({BrowserWindow, screen, log, raise})` → `{configure, enabled, show, hide, refocus, isVisible, kind, hwnd}`: transparent, frameless, always-on-top window over the game (section 5, "Overlay over the game"); tested with a window stand-in |
| `popup-guard.js` | `create({dir, log})` → `{arm, start, stop}`: popup guard against Steam's "Game starting…" window (section 5) |
| `game-hold.js` | `create({wanted, ready, away, freeze, thaw})` → `{hold, drop, left, clear, held}`: when the game stays frozen while the player is in Iris ("Pause the game while in Iris"); the freezing itself is `setGamePaused` in `main.js` |
| `audio-loopback.js` | `register({ handle, getWin })` → `{setup}`: lets the Iris window (not web pages) capture the sound of the PC for the Spotify visualizer (`audio_listen`, Windows only) |
| `processes.js` | Process list (Windows: Rust helper, Linux: `ps`; cached briefly), `steamAppRunning` (helper), process tree (`closure`, `pidsByPath`), ending in stages (`killPids`, `forceKill`, `stillAlive`); pure parts tested |
| `guide.js` | System-wide Guide button, focus, freezing: starts the Rust helper `iris-helper.exe` (folder `helper/`) and restarts it after a crash; `guideCommand(line)` sends it commands (section 5, "Native helper") |
| `companion.js` | HTTP server of the phone remote |
| `sysinfo.js` | CPU/RAM/GPU, process list, ending programs |
| `shortcuts.js` | `argsFor(exe)`: launch parameters from Windows shortcuts that point to the .exe (repacks create such shortcuts) |
| `admin.js` | "Run as administrator" per game (`RUNASADMIN` under `AppCompatFlags\Layers`): HKCU via `reg.exe`, HKLM via `iris-elevate.exe layers` |
| `main/modules/steam-online/` | Module Steam online (no provider kind; first registered, so it starts and stops before the other modules): `index.js` (registration, IPC commands `store_*`, `steam_*`, `open_external`, `open_steam`, formerly `ipc-steam.js`; `{ owned, startInstall }` for the phone server under `exports`); `steam.js` (Steam sign-in (QR), friends, profile, owned games, wishlist; passes through `installApp`, `appCommand`, `appProgress` from `steam-remote.js`); `steam-remote.js` (`create({getClient, requireLogin, need, webGet})`: remote control of the Steam client on this PC, `ClientComm`: install, pause, cancel, uninstall, live progress, see section 5; tested with a fake client); `pb.js` (minimal protobuf kit `pbVarint`, `pbParse` for the Steam messages that `steam-user` does not know; tested on its own); `installs.js` (`create({handle, send, log})` → `{startInstall}`: install, pause, cancel, uninstall Steam games, watch the progress; registers `steam_install`, `steam_app_cmd`, `steam_install_watch`); `steam-updates.js` (`pending`, `list`: pending Steam updates from the `appmanifest` files, live values via `steam-remote.js`). Detecting installed Steam games (`scanner.js`) and the store data (`store.js`) stay in the core |
| `main/modules/recomps/` | Module Recomps (provider kind `downloader`): `index.js` (registration, IPC commands `recomps_*`, formerly `ipc-recomps.js`; `argsFor` for the launcher) and `recomps.js`: catalog (`pc-catalog.json`, "Easy Setup" filter `easyReason`), installation from GitHub releases with a SHA-256 check, own ROM file |
| `main/modules/apps/` | Module Iris Apps (provider kind `downloader`): `index.js` (registration, IPC commands `apps_*`, event `apps-progress`) and `apps.js`: catalog (`catalog.json` of the repository `insanic9yu/iris-apps`; `IRIS_APPS_CATALOG` replaces the address or names a local file for trying a catalog), installers only from the GitHub release of the app's own repository with the SHA-256 from the catalog, silent install with fixed arguments per installer type (NSIS, Inno Setup), apps for all users through `iris-elevate.exe`, into the library as store `App`, uninstall with the app's own uninstaller |
| `elevate.js` | Jobs with admin rights via `iris-elevate.exe` (formerly in `repack.js`): `runElevated`, `adminKill` (launcher), `adminLayers` (`admin.js`), `elevateExe`, `hexArg`, `run` |
| `install-kit.js` | Shared helpers for installations from downloads (formerly in `repack.js`), used by Altstore, itch.io and Recomps: `extractArchive` (`tar.exe`, also with Unicode paths), `cleanName`, `findGameExe`, `inside` |
| `dl.js` | Shared download (TorBox, itch.io, Recomps): resume `.part` with `Range`, up to 5 retries (2/4/8/15/30 s), check free space; `dirSize` (size of a folder) |
| `linkcheck.js` | `checkUrl` (https only, no local/private targets, not via DNS either), `isAllowedDownloadUri` |
| `files.js` | File manager: list, copy/move (never overwrite), recycle bin, protected folders |
| `browser.js` | Iris browser in the main process: own partition `persist:iris-browser`, ad blocker, popups, downloads, clicks via the debugger (`input`) |
| `browser-preload.js` | Runs in every web page (sandboxed, isolated): jump navigation, text fields, select lists |
| `main/modules/altstore/` | Module Altstore (provider kind `downloader`): `index.js` (registration, IPC commands `altstores_*`, `torbox_*`, `repack_install`/`_uninstall`/`_cancel`/`_show`, installed games into the library at start, end the scraper process at quit); `scrapers.js` and `scraper-host.js` (scrapers from `scrapers/`, isolated in a process of their own, section 4, "Scrapers run isolated"); `altart.js` (covers from the Steam store, clean up titles, only similar matches); `torbox.js` (send links, progress, download finished files, automatically every 20 s, key encrypted); `repack.js` (unpack repacks, install and uninstall them silently via `iris-elevate.exe`; one job at a time); `installers/` (install recipes: what is special about a source, see "Install recipes" below) |
| `main/modules/itch/` | Module itch.io: `index.js` (registration as a module and downloader, IPC commands `itch_*`, itch.io covers as a fallback in `artwork`, installed games into the library on `start()`) and `itch.js` (RSS feeds for browsing, API for search and uploads with a key, download via `dl.js`, unpack, into the library) |
| `main/modules/spotify/` | Module Spotify: `index.js` (registration as a module, IPC commands `spotify_*`, `spotify-state` to the window and the overlay) and `spotify.js` (Web API: sign-in via PKCE over `127.0.0.1:43821`, query and control the player, browse) |

---

## 2. Startup sequence

In `main.js`:

0. `pinUserData()` (at the very top, before anything else): fixes the data folder and takes over the old folder `irius` if needed (section 3).
1. `app.requestSingleInstanceLock()`: a second instance only brings the first window to the front (`second-instance`).
2. `app.whenReady()`:
   - `Menu.setApplicationMenu(null)`: no menu bar (Alt would show it otherwise).
   - `library.init(userDir())`; installed repack and itch.io games are added as own programs (`library.addCustom(repack.games())`, `…(itch.games())`).
   - `store.setLocale(app.getLocale())`, `browser.setup(session)` (partition, ad blocker).
   - `createWindow()`: full screen, loads `src/index.html`.
   - `remote.resume()` (phone server right away if phones are already paired), `modules.start()` (modules from `providers.js` in this order: Steam online sets up `steam.js` and resumes the saved sign-in; Discord connects silently if it was confirmed once; Spotify; itch.io brings its games into the library).
   - `startGuideListener(onGuide, { hwnd, onLong: onGuideLong, onLongEnd: onGuideLongEnd, log })` (Rust helper; `onLongEnd` comes on release after a long press: if Iris lost the focus by then, e.g. to the Game Bar, `onGuideLongEnd` takes it back and writes `guide long: focus lost …` to the log).
   - If a `suspended.json` is still in the data folder (Iris was ended while a game was frozen), `unfreeze <pids>` resumes the processes.
   - `popup.start()` (popup guard in the Rust helper, section 5). Iris does not keep any PowerShell running.
   - After the Steam sign-in (`main/modules/steam-online/steam.js`, `loggedOn`): `startPresence()` sets the status so that Steam sends friend data.
   - Shortcuts `Ctrl+Alt+G` (Guide) and `Ctrl+Alt+P` (power menu).
3. `will-quit`: release shortcuts; resume a frozen game; stop the Guide listener, scraper process and popup guard; stop the phone server; `modules.stop()` (disconnect Steam, Discord, Spotify).
4. `window-all-closed` ends the app.

Helper functions used everywhere:

- `userDir()` → data folder (`%APPDATA%\Iris`; `pinUserData()` at the start of `main.js` fixes it and copies the old folder `irius` once, see section 3), `artDir()` → `…\art`.
- `send(channel, data)` → event to the window.
- `log(...)` → line in `launch.log`.
- `guard(fn)` → catches errors of an IPC command and returns `{ error, fatal }` instead of an exception.
- `handle('name', a => …)` → registers an IPC command with `guard` (short for `ipcMain.handle('name', guard(…))`). The `ipc-*.js` get `handle`; `ipcMain` only if they need a command without `guard`.

---

## 3. Data model

### Game in the main process (result of `scanner.js` or `library.list()`)

```js
{
  id: 'steam:1234',          // unique, prefix = store
  name: 'Game name',
  store: 'Steam',            // Steam | Epic | GOG | Ubisoft | Xbox | Custom
  uri: 'steam://rungameid/1234',   // start via protocol (Steam, Epic, Ubisoft) …
  exe: 'C:\\…\\game.exe',          // … or directly via .exe (GOG, Xbox, Custom)
  args: [],                        // Custom only
  dir: 'C:\\…\\Game folder',       // installation folder (important for the process tree)
  lastPlayed: 1796000000000,       // ms; 0 = unknown
  installing: false                // Steam only: installation running (appmanifest without bit 4 "fully installed")
}
```

`library.list()` adds: `origName` (original name), `name` (renamed if so), `fit` (image crop), `mins` (play time measured by Iris), `lastPlayed` (maximum of scan and own measurement), `custom: true` for own programs.

**ID scheme:** `steam:<appid>`, `epic:<AppName>`, `gog:<id>`, `ubisoft:<id>`, `xbox:<identity name>`, `custom:<hash of exe+args>`.

### Game in the UI (`G` in `app.js`, built in `electron-bridge.js → toGame`)

```js
{ id, t /*title*/, g /*store*/, p:'PC', h /*hue 0–360*/,
  lp /*last played, ms*/, mins, hrs /*hours*/, pct, last /*text*/,
  uri, exe, args, dir, custom, origName, fit,
  grid, hero /*images*/,
  installing, removing /*Steam: downloading / being uninstalled, neither can be started*/ }
```

Steam games that are not installed (`OWN`) have `id: 'own:<appid>'`, `own: true`, `appid` instead. They only exist in the UI.

**Running Steam installations** (UI, `library-view.js`): `INST = { appid: { state, pct, rate } }` with `state` ∈ `waiting | downloading | paused | removing`. `ownBadge(g)` draws the hexagon on the card from it (⇩, …, percent, ❚❚). When a download starts, `irisAddInstalling(appid)` (`modules/steam-online/steam-library.js`) immediately puts a placeholder `steam:<appid>` with `installing: true` into `G` and takes the game out of `OWN`; `irisDropInstalling` undoes this (cancel, error, finished).

### Saved files

Everything is in the data folder `userDir()` (`%APPDATA%\Iris`). It used to be called `irius`; `pinUserData()` (start of `main.js`, before the single-instance lock) copies it once to `Iris` (first to `Iris.copy`, then renamed, so there is never a half folder) and leaves the old one as a backup. If copying fails, `userData` stays at the old folder. The folder is fixed so that development and the built app use the same one.

| File | Owner | Content |
|---|---|---|
| `games.json` | `library.js` | `custom[]`, `overrides{id→{name,fit}}`, `hidden[]`, `played{id→{last,mins}}`. Written atomically (tmp + rename). |
| `games.json.bak`, `games.json.broken-<time>` | `library.js` | last good state before every save; an unreadable `games.json` is moved here and the backup is read (`readState`) |
| `art/` | `artwork.js` | Images and mapping |
| `discord-links.json` | `main/modules/discord/discord.js` | `{ v: 1, links: { steamId: discordId } }`, plain text; a Discord person belongs to exactly one friend; stays after `discord_forget` |
| `discord.json`, `discord-auth.json` | `main/modules/discord/discord.js` | Client ID (plain) and secret, or access token, encrypted with `safeStorage`; without encryption nothing on disk |
| `steam-auth.json` | `main/modules/steam-online/steam.js` | Steam token, encrypted with `safeStorage` (`saveToken`/`loadToken`) |
| `steam-data/` | `steam-user` | Cache of the library (servers, machine ID) |
| `remote-devices.json` | `companion.js` | `{ devices: [sha256(device ID)] }` |
| `launch.log` | `main.js → log` | Log |
| `suspended.json` | `main.js` | PIDs of a frozen game (menu over the game); resumed and deleted at the next start |
| `spotify.json` | `main/modules/spotify/spotify.js` | Client ID and refresh token (`safeStorage`) |
| `itch.json`, `itch-installs.json` | `main/modules/itch/itch.js` | API key (`safeStorage`), installed games |
| `recomps-catalog.json`, `recomps-catalog.meta.json`, `recomps.json` | `main/modules/recomps/recomps.js` | Catalog, time/version of the fetch, installations |
| `apps-catalog.json`, `apps-catalog.meta.json`, `apps.json`, `app-setups/` | `main/modules/apps/apps.js` | Catalog of Iris Apps, time and ETag of the fetch, installed apps, installers while they are downloaded (deleted after the install) |
| `torbox.json`, `torbox-downloads.json` | `main/modules/altstore/torbox.js` | Key (`safeStorage`), state of the downloads (survives restarts) |
| `repacks.json`, `setup-logs/` | `main/modules/altstore/repack.js` | State of the installations, logs of the silent setups |
| `altstore-art.json` | `main/modules/altstore/altart.js` | Steam covers found per title |
| `adblock-engine.bin` | `browser.js` | Ad blocker lists (renewed weekly) |
| `Partitions/iris-browser/` | Electron | Storage of the Iris browser (`persist:iris-browser`) |
| localStorage | Window | `iris` (settings), `iris_sgdb` (SteamGridDB key), `iris_favs` (favorites, list of IDs), `iris_store` (last store), `iris_recomp_dir`, `iris-browser-*` (bookmarks, history, zoom, `seeded`), `irisSteamRate` (Steam speed for estimates) |

### Providers and modules (`providers.js`)

First step towards a smaller core (December 2026): parts that do the same job register as **providers**, and the core only queries the list. There are only built-in providers in the same process: no third-party plugins, no manifest, no sandbox. None of this changes a feature; code is only moved.

- A provider is `{ id, api: 1, kinds: [...], … }`. `register` checks `id` (lower case, `a-z0-9-`), `api` (only 1 for now), known kinds and the required functions; duplicate IDs are refused.
- **`library`**: `scan()` returns installed games in the format above. `scanLibrary()` queries all at once; an error gives an empty list for that provider, with duplicate game IDs the first registered one wins, sorted by last played and name. Built in: `steam`, `epic`, `gog`, `ubisoft`, `xbox` from `scanner.js` (in this order). `library.js` gets the detected games via `scanLibrary()`.
- **`downloader`** (only as a module): `activate` returns `downloader: { busy(), keyForExe(exe), uninstall(key), forgetFiles?(dir), argsFor?(exe) }`. `argsFor` returns launch arguments for an installed game (Recomps: its own file, e.g. `--rom <file>`; `main.js` passes them to the launcher as `launchArgs`). `busy()`: `true` = downloading, `'install'` = installing right now (own message when emptying the download folder); `forgetFiles` comes after emptying. Through it the core (`ipc-downloads.js`) asks whether a library game was installed via Iris (Y → "Uninstall game"), removes it, and checks before emptying the download folder whether anything is still downloading (`downloaders()` from `providers.activate`). A downloader without these three functions is left out of the list (log); if `busy` or `keyForExe` throws, that counts as "no" (log), `uninstall` passes its error on as a message. Built in: `altstore` (registered first, so it is asked before itch.io), `itch`, `recomps` (`busy()` always `false`, because Recomps download into their own folder, never into `Downloads\Iris`), `apps` (last; `busy()` always `false`, installers go to `app-setups` in the data folder). `repack_game_state` additionally reports `recomp: true` for Recomps (different hint when uninstalling in `manager.js`). Rules for new downloaders: install only on explicit request (A on *Install*), no setup programs and no admin rights (itch.io refuses games with their own installer and points to the page), games only into their own folder (`C:\Games\itch`), uninstall only there. The exception is the Altstore, which already installed repacks silently with admin rights before (section 4, `iris-elevate.exe`); its installer parts are in `main/modules/altstore/repack.js`. The second exception is Iris Apps (`main/modules/apps/`): it runs the official installer of an app silently, because apps (unlike games) are meant to be installed properly. The catalog may only name an installer of the app's own GitHub release with a fixed checksum, the silent arguments are fixed in `apps.js`, and only Inno Setup installers may install for all users (`iris-elevate.exe` setup/uninstall).
- New kinds only when there are already several implementations for them today. There is no kind `source` in the main process: stores are tiles of the UI (hook `stores`, section 7). Spotify, Discord and Steam (except its scanner) are separable modules, but not kinds of their own.
- **Modules** are entries with `activate(ctx)` (the kind list may then be empty). `main.js` calls `providers.activate(ctx)` once; each module creates its parts, registers its IPC commands itself and optionally returns `{ start, stop }` (called in `whenReady` and `will-quit`, in the order of registration: Steam online, Altstore, Discord, Spotify, itch.io, Recomps, Iris Apps) and `exports` (an object for the core, available with `get(id)`; Discord and Steam online for the phone server, otherwise `null`). `ctx`: `dataDir`, `safeStorage`, `log`, `ipcMain`, `handle`, `send` (to the window), `overlayPost` (to the overlay), `openInIris`, `openExternal`, `clipboard`, `downloadsDir` (`Downloads\Iris`), `library`, `artwork`, `settings()` (UI settings), `showInIris`, `showFile`, `store` (Steam store), `bringToFront`. If a module throws while activating, starting or stopping, that is in the log (`module <id> …`) and only this module is missing.
- Modules live in `main/modules/<id>/` (main process, entry `index.js`; in `build.files` through `main/**/*`). Their UI lives in `src/modules/<id>/` (the window only loads from `src/`) and attaches to the core via `Iris.mods` (section 7, "Modules in the UI"). Modules: **Steam online** (`main/modules/steam-online/`, `src/modules/steam-online/`; the shared frame of the store-like tabs is `src/view-kit.js` in the core), **Altstore** (`main/modules/altstore/`, `src/modules/altstore/`; its styles are still in the shared CSS files), **Discord** (`main/modules/discord/`, `src/modules/discord/`), **Spotify** (`main/modules/spotify/`, `src/modules/spotify/`), **itch.io** (`main/modules/itch/`, `src/modules/itch/`) and **Recomps** (`main/modules/recomps/`, `src/modules/recomps/`); their commands (`altstores_*`, `torbox_*`, `repack_*`, `discord_*`, `spotify_*`, `itch_*`, `recomps_*`) and events (`repack-progress`, `recomps-progress`, `discord-voice-state`, `spotify-state`, `itch-progress`) are unchanged. The phone page (`remote.html`, Discord tab) stays built in and asks Discord via `companion.js`. Likewise the link Steam friend ↔ Discord stays in `steam-friends.js` (commands `discord_where`/`discord_link`/`discord_join`): it belongs to both parts and is the remaining fixed coupling; without the Discord module these commands do not answer and the friend list shows no Discord location.
- Tested in `test/providers.test.js`.

**Altstore install recipes** (`main/modules/altstore/installers/`): `repack.js` is the general part (queue, unpacking, setup with admin rights including hiding windows, mute, progress, firewall, removing "Run as administrator", game .exe, library, uninstall). What is special about a source is in its recipe, e.g. `fitgirl.js`: `{ id, source, match, type: 'inno', setupNames, nameTags, nameFromFolder, finish }`. Recipes contain only data, no code, and are listed fixed in `installers/index.js` (`RECIPES`) and validated with `check()` (only `type: 'inno'`, setup names only as a plain file name). The recipe is chosen by the name of the folder that contains the setup (`recipeFor`); without a match `DEFAULT` applies (source "Altstore", name from the Altstore title), i.e. the previous behavior. The setup names of all recipes are searched before `setup.exe`, their `nameTags` are dropped from all names (`cleanName` in `install-kit.js` gets them). `finish` turns on the shortcut at the end; which post-install program triggers it (QuickSFV) is deliberately fixed in the helper with admin rights (`helper/ps/setup.ps1`): it accepts no free program names from outside. Scrapers (`scrapers/`) stay separate from this, because they run isolated without rights.

---

## 4. IPC interface

Call in the window: `irisNative.invoke('command', {args}).then(answer => …)`.
Events from the main process: `irisNative.listen('channel', data => …)`.

**Error convention:** commands built with `guard` return `{ error: 'Text', fatal?: true }` on errors instead of throwing an exception. The window checks `r && r.error`.

### Commands (`ipcMain.handle`)

| Group | Command | Purpose |
|---|---|---|
| Games | `launch_game` `{id}` | Start a game; the main process gets the start command, arguments and folder via `library.find(id)` (never paths from the window) |
| | `close_game` | Quit the game with its process tree; returns `{failed}` |
| | `resume_game` | Hide Iris, bring the game to the front |
| | `power_action` `{action}` | `quit` · `relaunch` · `restart` · `shutdown` (without `guard`) |
| Library | `scan_games` | `library.list()` |
| | `scan_programs` | Candidates to add |
| | `add_games`, `pick_exe` | Add programs / choose an .exe |
| | `edit_game` `{id,name,fit}` | Rename, image crop |
| | `remove_game`, `restore_hidden`, `hidden_count` | Hide and restore |
| Images | `load_art`, `art_options`, `art_apply`, `art_pick_file`, `art_search`, `art_source`, `art_reset` | Covers/banners |
| Store | `store_home`, `store_search`, `store_app` | Steam store |
| Steam | `steam_state`, `steam_login_qr`, `steam_login_cancel`, `steam_logout` | Sign-in |
| | `steam_friends`, `steam_profile` `{id,force}`, `steam_playtime` | Friends (`{ friends, requests, requestList }`), profile, play time |
| | `steam_friend_cmd` `{id, cmd}` | `cmd` ∈ `accept` `decline` for a pending request (the ID must have 17 digits and a pending request) |
| | `steam_message` `{id, text}` | Message to a friend (max. 400 characters); the text does not go into the log |
| | `steam_status` `{status}` | `status` ∈ `online` `away` `busy` `invisible` `offline` (`client.setPersona`); remembers the value in `S.persona` and with it overrides the status in the own profile until Steam reports it back |
| | `steam_owned` `{force}`, `steam_wishlist` `{force}`, `steam_wish_set` `{appid,on}` | Owned games and wishlist |
| | `steam_install` `{appid}` | Start an installation, returns `{ mode: 'direct' \| 'dialog', reason }` (section 5) |
| | `steam_app_cmd` `{appid, cmd}` | `cmd` ∈ `pause` `resume` `cancel` `uninstall` |
| | `steam_install_watch` `{appid}` | Watch the progress of a running download (again), e.g. after a restart |
| | `steam_updates` | Pending updates (`steam-updates.js`), with live values when signed in |
| | `steam_update_cmd` `{appid, cmd}` | `cmd` ∈ `pause` `resume` (start/pause an update) |
| | `open_external` `{url}`, `open_steam` `{uri}` | Open addresses (only allowed ones, see below) |
| Phone | `remote_open`, `remote_forget`, `remote_osk` | QR/server, forget devices, report the keyboard state |
| Guided setup | `qr_code` `{url}` → `{qr}` | QR code (data URL) of an `https://` page, so that part can be done on the phone |
| | `remote_status` | `{ connected, devices }`, without starting the server |
| | `remote_settings` `{…}` | Copy of the settings for the phone (the UI sends it on every change) |
| Discord | `discord_state` | State (`status`, `configured`, `user`, `channel`, `members`, `mute`, `deaf` …); never contains the secret or token |
| | `discord_setup` `{clientId, clientSecret}`, `discord_connect`, `discord_disconnect`, `discord_forget` | Set up, connect (triggers the confirmation in Discord the first time), disconnect, forget everything |
| | `discord_guilds`, `discord_channels` `{guildId}` | Servers; voice channels of a server with participants (`members: [{id, name, avatar, mute, deaf}]`) |
| | `discord_overview` | `{ guilds: [{ id, name, channels: [{ id, name, members }] }] }`: only servers and channels where someone is right now |
| | `discord_where` `{force?}` | `{ ready, people: { discordId: { id, name, avatar, guildId, guildName, channelId, channelName, self } }, links: { steamId: discordId } }`; without a link and without `force` there is no Discord request, without a connection `ready: false` (no error); 20 s cache |
| | `discord_link` `{steamId, discordId}`, `discord_unlink` `{steamId}` | Save/remove the link Steam friend ↔ Discord person; returns `{ links }` |
| | `discord_join` `{channelId}`, `discord_leave`, `discord_mute`, `discord_deafen` | Join/leave a channel, toggle microphone/sound |
| | `discord_user_volume` `{userId, volume 0–200}`, `discord_user_mute` `{userId, mute}` | Make a person quieter/louder, mute |
| Spotify | `spotify_state`, `spotify_refresh` | State (sign-in, player); query again right away |
| | `spotify_client` `{clientId}`, `spotify_login`, `spotify_signout`, `spotify_forget` | Set the client ID, sign in (PKCE, in the Iris browser), sign out, forget everything |
| | `spotify_dashboard`, `spotify_copy_redirect` | Open the developer dashboard, redirect URI to the clipboard |
| | `spotify_browse`, `spotify_devices`, `spotify_control`, `spotify_game` | Browse (playlists, albums, search …), devices, control (play/pause, track, volume, device, add to queue …), report game start/end ("When a game starts") |
| | `audio_listen` | Start capturing the sound of the PC for the visualizer (`audio-loopback.js`) |
| Overlay | `overlay_config` `{on, pause, away, playing, title, theme, accent, turn, layout, sounds, cover, since, hours}` | `on` (setting "Menu over the game"), `pause` ("Pause the game behind the menu"), plus whether/which game is running, the colors, the look of the guide menu (`layout`, setting `guideStyle`) and what its head shows (cover, session start, hours) and the clicks (`sounds`: 0 = off, else volume + 1), from the main window to the main process (on `apply()` and `updateBadge()`) |
| | event `pad-block` `{on}` | Main → window: ignore the controller (overlay menu open or window minimized); `document.hasFocus()` alone is not reliable after switching between Iris and a game |
| | `overlay_shown` | The overlay page has drawn its menu: the window (shown fully transparent until then, so no old picture flashes) becomes visible. While the menu is open, the helper parks the mouse pointer in the bottom right corner (`cursor park` / `cursor back`) |
| | `overlay_action` `{k, open}` | Action from the overlay: `resume`/`cancel`, `quit` (guide menu: quit the game; power menu: quit Iris), `exit` (quit Iris), `home` (`open: 'browse'`: then show the music view), `relaunch`, `restart`, `shutdown` |
| System | `app_info` | `{ version, dataDir }` |
| | `altstores_browse` `{term}` | Altstore tab: asks all scrapers in the folder `main/modules/altstore/scrapers` (see `scrapers.js`) → `{ sections:[{title,count,error?,items:[{title,uris,date,size,source,cover?,header?,hero?,noart?}]}], scrapers }`; with several scrapers "All" comes first |
| | `altstores_scrapers` | `{ scrapers:[{id,name}] }` (for the settings) |
| | `altstores_art` `{titles}` | Search covers/banners for titles in the Steam store (≤ 12, see `altart.js`) → `{ art:{ title: {cover,header,hero} \| null } }` |
| | `torbox_state` / `torbox_set_key` `{key}` / `torbox_clear_key` | TorBox key (encrypted in the data folder, see `torbox.js`) |
| | `torbox_add` `{uri,title}` / `torbox_list` / `torbox_control` `{kind,id,op}` | Send a link to TorBox, list with progress, delete/pause |
| | `torbox_download` / `torbox_pause` / `torbox_cancel` / `torbox_show` `{kind,id}` | Download a finished file to `Downloads\Iris`, pause, cancel, show in the file manager |
| | `repack_install`, `repack_cancel`, `repack_show` | Install a repack (also "with DirectX/VC++"), cancel, show the folder |
| | `repack_uninstall`, `repack_uninstall_game`, `repack_game_state` | Uninstall (from the downloader or the library), state of a library game |
| | `downloads_info`, `downloads_clear` | Size of `Downloads\Iris`, empty it (not while something is running) |
| | `game_admin_state`, `game_admin` | Read/set "Run as administrator" per game (`admin.js`) |
| itch.io | `itch_state`, `itch_set_key`, `itch_clear_key` | Key |
| | `itch_browse`, `itch_installs` | Feeds/search, installed games |
| | `itch_install`, `itch_cancel`, `itch_uninstall`, `itch_show`, `itch_open` | Install, cancel, uninstall, show the folder, page in the Iris browser |
| Recomps | `recomps_list` | Catalog (filtered) with installations |
| | `recomps_install`, `recomps_cancel`, `recomps_uninstall` | Install/update, cancel, uninstall |
| | `recomps_prepare` | Run the preparation step of an installed game (its own program, once) |
| | `recomps_set_rom`, `recomps_show`, `recomps_open` | Set the own file, show the game folder, open the project page in the Iris browser |
| Iris Apps | `apps_list` `{force}` | Catalog with install state and update flag |
| | `apps_install`, `apps_cancel`, `apps_uninstall` | Install/update, cancel (not while an installer with admin rights runs), uninstall |
| | `apps_open` | Open the project page (GitHub) in the Iris browser |
| Files | `fs_list` | Folder content (or places and drives) |
| | `files_paste`, `files_cancel`, `files_delete`, `files_rename`, `files_mkdir`, `files_size`, `files_open` | Paste (copy/move), cancel, recycle bin, rename, new folder, size, open |
| | `open_path` `{what}` | `what` ∈ `data` (data folder), `downloads` (`Downloads\Iris`), `log` (`launch.log`) – all in Iris' file manager – or `winsettings` (Windows settings, `ms-settings:`); only these targets |
| Browser | `browser_state`, `browser_clear`, `browser_adblock` | State (ad blocker, counter), clear data, ad blocker on/off |
| | `browser_input`, `browser_suggest` | Click/input into the page via the debugger, search suggestions |
| | `browser_download_run`, `browser_download_show`, `browser_download_cancel` | Run a finished setup, show it, cancel a download |
| | `clipboard_write`, `clipboard_text` | Write/read the clipboard |

Exact arguments and return values: in the respective file (`main.js` for games/overlay/system, `main/modules/steam-online/installs.js` for `steam_install*`/`steam_app_cmd`, `modules/<id>/index.js` for modules such as Spotify, otherwise `ipc-<area>.js`).

### Events (main process → window)

| Channel | Meaning |
|---|---|
| `guide` | Guide pressed briefly |
| `power` | Guide held long → power menu |
| `overlay-open` `{kind, playing, title, theme, accent, turn, layout, sounds, cover, since, hours}` (unset values are left out) / `overlay-close` | Main process → overlay window (`kind`: `menu` or `power`) |
| `overlay-home` `{open}` | Main process → main window: from the overlay back into the UI (close the start screen; `open`: `'browse'` shows the music view, `'go-<view>'` a page, `'open-<module>'` a window of a module via `menuRun`) |
| `game-exited` / `game-failed` | Game ended / could not start |
| `played` | Play time updated |
| `art-ready` / `art-error` | Image work finished / failed |
| `steam-state` / `steam-auth` / `steam-friends` | Steam state, QR sign-in, friend list change |
| `install-progress` | `{ appid, state, pct?, rate? }` with `state` ∈ `waiting` `downloading` `paused` `done` `cancelled` `failed` `removed` `removefailed` |
| `steam-owned-art` | `{ appid: { cover, header } }`: real cover addresses for "Not installed", come in batches after the list |
| `discord-voice-state` | Full state like `discord_state`; on every change (speaking, joining/leaving, microphone, channel change, connection), bundled to 30 ms |
| `remote-status` | Number of connected/paired phones |
| `remote-setting` / `remote-launch` / `remote-text` / `remote-text-done` / `remote-toast` | Commands from the phone |
| `spotify-state` | Spotify state (player, sign-in) on every change |
| `repack-progress` / `itch-progress` / `recomps-progress` / `apps-progress` | Progress of the installations (Altstore, itch.io, Recomps, Iris Apps) |
| `files-progress` / `files-open` | File manager: progress when pasting; show a folder or file in the file manager (`showInIris`) |
| `browser-open` / `browser-download` / `browser-blocked` / `browser-popup` / `browser-cleared` | Iris browser: open an address (links from Iris), download state, blocked scheme or popup, data cleared |
| `win-focus` | Main window got/lost the focus |

### Allowed addresses (security)

- `open_external`: only `https://store.steampowered.com/…` and `https://steamcommunity.com/…`.
- `open_steam`: only `steam://url/StoreAppPage|SteamIDPage/<id>`, `steam://nav/games/details/<id>`, `steam://install/<id>`.
- `launch_game` with `uri`: only `steam://`, `uplay://`, `com.epicgames.launcher://`.

Always add new protocols **explicitly** to these lists, never allow them wholesale.

### Scrapers run isolated (`main/modules/altstore/scrapers.js`, `scraper-host.js`)

Scrapers (the open Altstore SDK) do **not** run in the main process. On first use `scrapers.js` starts `scraper-host.js` as a process of its own (`child_process.fork`, under Electron with `ELECTRON_RUN_AS_NODE=1`) with Node's permission model: `--permission --allow-fs-read=<scraper folder> --allow-fs-read=<scraper-host.js>`.
- Allowed: network (`fetch`), reading its own folder, `process.env`.
- Forbidden (`ERR_ACCESS_DENIED`): writing, reading other files (Steam token, keys, `games.json`), starting programs, workers, native modules.
- Electron's `utilityProcess` silently ignores `--permission` (tried out); hence `fork` with `ELECTRON_RUN_AS_NODE`. Whoever later turns off the Electron fuse `RunAsNode` breaks the scrapers.
- In the packaged app `main/modules/altstore/scraper-host.js` and `main/modules/altstore/scrapers/` are in `app.asar.unpacked` (`build.asarUnpack`), because the permission model only grants real paths. Checked by hand in the built installer (December 2026).
- Everything from the process counts as untrusted: `cleanItem` checks every answer in the main process.
- Time limit 30 s per tab; then `abort`. If the process then does not even answer a ping (endless loop), it is ended and restarted on the next browse. After 5 minutes of idle it ends itself, also when Iris quits.
- Remaining: a scraper can still reach any network address, including in the local network.

---

## 5. Starting and quitting games

### Start (`launch_game`, `launcher.js`)

1. If a game is already running (`game` or `watch`): error.
   The UI only sends `{id}`. `library.find(id)` returns `exe`, `args`, `uri`, `dir` and the name: own programs fresh from `games.json`, detected games from the last scan (if the ID is missing there, it scans once more). Hidden or unknown IDs: error. This way a hole in the window cannot start an arbitrary program.
2. `lastExeName` remembers the program name, `startSession(id)` starts measuring play time.
3. **With `uri`:** `shell.openExternal(uri)`, then `watchGame(dir, appid)` (`appid` only for `steam://rungameid/<id>`). For `steam://rungameid/…`, `popup.arm([name, folder name])` is called first (popup guard, see below).
4. **Xbox/Store path** (`\XboxGames\` or `\WindowsApps\` in the exe): `storePackage(exe)` reads `MicrosoftGame.config` or `AppxManifest.xml`, asks PowerShell for the package family name and starts `explorer.exe shell:AppsFolder\<family>!<AppId>`.
5. **Otherwise:** `spawnExe(exe, args)`, a direct process. Games without their own arguments under `C:\Games\` first get the parameters of a matching shortcut (`shortcuts.argsFor`, log `launch args from shortcut`). If `spawn` fails with `EACCES` (the game demands admin rights), `shellStart` starts it via the Windows shell (ShellExecute via PowerShell, with a UAC prompt); it is then watched via the folder.

### Watching

- `watchGame(dir)` looks at intervals for processes whose program path is in the game folder (`watch.pids`). When all disappear, it calls `gameExited()`. **Steam games:** if Iris sees no process in the game folder, Steam's own flag `Running` also counts (`HKCU\Software\Valve\Steam\Apps\<appid>`, `steamAppRunning()` in `processes.js`, every 3 s only in this case, via the Rust helper). This is needed when the game runs with administrator rights: Iris itself runs without them, then cannot read the program path of the process and took the game for ended after about 48 s (the log line `watch: no process visible in the game folder, but Steam reports the game as running` shows that this path applies). Iris also finds such processes by their name: Windows gives no path for them, but the name, and `pidsByPath` includes processes without a path whose name exists as an `.exe` in the game folder (`exeNamesIn`, read once per folder in `gameExes()`). Windows services (parent process `services.exe`, e.g. an anti-cheat service) and protected system names are left out.
- `startTracking()` additionally keeps a set `tracked` of all process IDs of the game with descendants up to date (every 3 s, `GAME_POLL_MS`; watching and the process tree share a process list at most 2.5 s old, `GAME_POLL_SHARE_MS`; this way processes created shortly before quitting are captured too).
- **Directly started .exe** (`spawnExe`) are children of Iris. `closure(list, roots, keep)` excludes Iris' own tree, but keeps the game PID passed in `keep` with its tree; otherwise the check with escalation would have no effect for these games.
- **Launcher programs:** when the directly started .exe ends, the exit handler checks whether processes are still running in the game folder. If so, `watchGame(lastGameDir)` takes over watching (the play time keeps running) instead of reporting "Game closed".

### Quitting (`close_game` → `closeGently` → `killGameTree`)

0. **Politely first** (`closeGently`): `helperRequest('window close <pids>')` sends `WM_CLOSE` to the main windows (like Alt+F4); the helper reports the processes with a window (`row`). Iris waits until they are gone (at most 8 s, log `close: game closed by itself after … ms`) and then returns right away: Iris can be used again immediately. The remaining game processes (crash handlers, launchers) are recorded by `snapshotLeftovers` at this moment; `cleanupLeftovers` waits in the background up to 10 s for them to end by themselves (`close: all game processes ended by themselves …`), otherwise ends them without a UAC prompt, and whatever has admin rights is left running (`left running …`). Only the recorded PIDs, so that a game started in the meantime is never hit. Background: Call of Duty's crash handler (with admin rights), when ended forcefully, started a new one together with `dxdiag.exe` (crash report). Reason: forcefully ended games take that for a crash; Call of Duty then asked about safe mode every time. Only if the game does not end by itself does `killGameTree` run as below. If a game shows a confirmation on `WM_CLOSE`, the hard path applies after 8 s.
- **Call of Duty, "Start in safe mode?":** every 0.5 s the Rust helper looks for visible dialogs (`#32770`) of `cod.exe` that have a "No" button and whose text contains "safe mode" (or the German wording "abgesicherten Modus"), and clicks "No" (`answer_safe_mode`, log `[guide helper] answered No: …`). Other programs and other dialogs stay untouched.

1. Collect: known PIDs ∪ `tracked` ∪ processes from `pidsByPath(lastGameDir)` ∪ name fallback `lastExeName` – each with descendants (`closure()`), **without** Iris' own tree and protected system names.
2. `taskkill /F /T /PID …`.
3. Check (`stillAlive`); survivors are escalated (`forceKill`: stage 1 `Stop-Process`, stage 2 CIM `Terminate`, stage 3 `process.kill`; the first two via PowerShell), up to four rounds.
   If something is still running after that (typically: a game with administrator rights, "Access denied"), `killAsAdmin` ends the survivors once with admin rights (`iris-elevate.exe kill` via `elevate.adminKill`; without the exe this is not possible); Windows asks via UAC (log: `kill: asking for admin rights`).
   Whatever still survives is in `failed`; the UI then reports "Could not close the game" instead of "Game closed" (`closedMsg` in `electron-bridge.js`, also for `game-exited` from the overlay).
4. Clean up (`stopWatch`, `stopTracking`, `endSession`), then bring Iris to the front again (`bringToFront`, repeated only if needed).

On Windows, process lists come from the Rust helper (request `ps`: PID, PPID, name, program path), on Linux from `ps`. Without the helper the list is empty.

### Focus (`bringToFront`, `guide.js`)

Windows refuses the focus to background programs, and without focus Chromium delivers **no** controller input. Therefore:
- `bringToFront()` sets full screen, `show/focus/moveTop`, briefly *always on top* and as a last resort tries minimize/restore.
- `guide.js` takes the focus already on the button press in the helper process (`front`: Alt tap, `AttachThreadInput`, `SetForegroundWindow`, `SwitchToThisWindow`).

### Native helper (`helper/`, `iris-helper.exe`)

Rust program without third-party crates (only `user32`, `kernel32`, `ntdll`, `advapi32`, `xinput1_4`), for the Guide button, focus, freezing, the popup guard and the queries from `processes.js`. There is no PowerShell fallback anymore (removed December 2026): without the exe these features do not work, and `build.bat` stops without Rust. The main loop waits 40 ms with `MsgWaitForMultipleObjects` and processes window messages meanwhile (for the WinEvent hook). `guide.js` starts it as a child process if it finds the exe (`helperPath()`: packaged `resources\iris-helper.exe`, in development `helper\target\release\iris-helper.exe`). If it is missing, the log says `[guide] iris-helper.exe not found`. If the helper ends unexpectedly, `guide.js` restarts it after 1 s (log: `[guide helper] stopped unexpectedly (…), restarting`), at most 5 times in 10 minutes (`crashed too often, giving up`). Commands wait in the meantime, requests up to 3 s; the overlay mode (`mode`) is sent to the new helper again right away.
- **Communication only via stdin/stdout**, no files in `%TEMP%`. Iris → helper: `front <hwnd>`, `mode 1|0` (overlay mode), `suspend <pid,…>`, `resume`, `unfreeze <pid,…>`, `quit`, `popup <names>`. Helper → Iris: `ready <version>`, `guide <hwnd in front>`, `guidelong <hwnd in front>`, `guidelongup`, `popup …`.
- **Requests with an answer** (`helperRequest(request)` in `guide.js`, with a running number `<id>`): `ps` → per process `row <id>⇥pid⇥ppid⇥name⇥path` (Toolhelp snapshot, path via `QueryFullProcessImageNameW`; about 50 ms instead of about 1 s for PowerShell with CIM), `steam <appid>` → Steam's `Running` flag from HKCU, `window min|restore <pids>` → minimize the main windows or bring them to the front. Every answer ends with `done <id> <value>`. If no helper is running, it does not answer within 5 s or it ends meanwhile, `helperRequest` returns `null`: `queryProcessList` then returns an empty list, `steamAppRunning` `false`, `gameWindow` does nothing.
- `main.js` only calls `guideCommand(line)`; `guide.js` checks the line (fixed patterns) and sends it to the helper. Commands before the start wait.
- **Safety net:** if stdin ends (Iris quit or crashed), the helper resumes everything frozen and ends itself. Frozen for at most 10 minutes. Never frozen: PIDs ≤ 4, the helper itself and Iris (`IRIS_PID`).
- **Building:** `cargo build --release --manifest-path helper\Cargo.toml` (`build.bat` does this too). Needs Rust and the *Visual Studio Build Tools* with "Desktop development with C++" (for `link.exe`). In Git Bash `/usr/bin/link` hides the linker; build from PowerShell or `cmd` there. Tests: `cargo test` in `helper\` (Guide state machine, commands, PID protection, answer format, popup decision), `test/guide-suspend.test.js`, `test/helper-requests.test.js` and `test/popup-guard.test.js` (real helper once built; skipped otherwise).
- The installer takes the exe along via `build.extraResources`.
- On a Guide press the game window is minimized (`gameWindow('minimize')`), and restored on resume.

### Admin rights (`iris-elevate.exe`)

Second program in the Rust project (`helper/src/bin/iris-elevate.rs`), next to `iris-helper.exe`. It does everything that needs admin rights, **one job per UAC prompt**: `setup` (install a repack, `repack.js`), `uninstall` (uninstall a game), `kill` (end a game with admin rights, `killAsAdmin` in `launcher.js`) and `layers` (change "Run as administrator" in HKLM, `admin.js`). Callers in Node: `elevate.js` (`runElevated`, `adminKill`, `adminLayers`) and `main/modules/altstore/repack.js` (`elevateWin`, `uninstallWin`).
- **Flow:** Iris starts the exe without rights. It checks the job, restarts itself with `runas` (UAC shows "iris-elevate.exe", with a publisher once signed), checks again there and carries it out. Exit code = result; 1223 = UAC declined, 9997 = job refused, 9999 = start failed.
- **Arguments** hex-encoded (UTF-8), `-` = empty (`hexArg` in `elevate.js`). This way there are no quoting problems, and the restart with admin rights gets exactly the same arguments.
- **Check with admin rights** (`parse_job`, tested with `cargo test`): setup only for `.exe`, all paths absolute with a drive (no UNC, no `\?\`, no `..`). Folders that are installed or deleted must not be the drive itself, nothing in the Windows folder, not `Program Files`, `ProgramData` or `Users` themselves and no user profile root. The uninstaller must be `unins<digits>.exe` directly in the game folder. `kill` only PIDs > 4, at most 64. `layers` only keywords (letters, digits, `~`, `_`, spaces).
- **Scripts:** `helper/ps/setup.ps1` and `helper/ps/uninstall.ps1` (PowerShell + C#; hide windows, mute, progress, firewall, RUNASADMIN). `iris-elevate.exe` embeds them at build time (`include_str!`) and passes them to PowerShell via stdin, the job as JSON in `IRIS_JOB_JSON`. Nothing from the data folder is run with admin rights. Formerly Iris wrote the scripts to `%APPDATA%\Iris\setup-run` and started them from there with admin rights: any program of the user could have swapped them between writing and the UAC click, and the UAC prompt only showed the trustworthy "Windows PowerShell".
- `kill` (`TerminateProcess`) and `layers` (`RegSetKeyValueW` / `RegDeleteKeyValueW`) run without PowerShell.
- If the exe is missing, installing, uninstalling and ending with admin rights fail with `iris-elevate.exe is missing`. `test/repack.test.js` checks the scripts directly in `helper/ps`.
- **Tests:** `cargo test` (job check, hex, JSON) and `test/elevate.test.js`: really runs the built exe, with `IRIS_ELEVATE_NO_UAC=1`. Then the job runs without UAC with the rights of the caller; this grants no rights, it only removes the elevation. **Never call it without this switch when testing:** a valid job would otherwise open a UAC prompt that blocks the test.
- **Progress and cancel via a named pipe** (December 2026, formerly `status.json`/`cancel` in `setup-run`): before the start `main/modules/altstore/repack.js` opens `\\.\pipe\iris-setup-<32 random hex characters>` (`openStatusPipe`, one connection only) and passes the name as the argument `<pipe>`; `iris-elevate.exe` only accepts names of this form (`is_pipe_name`). `setup.ps1` connects (`NamedPipeClientStream`, asynchronous, so that reading and writing work at the same time), sends its state as JSON lines and checks in every round, without waiting, whether `cancel` came. A cancel during the UAC prompt is remembered and sent on connect. If Iris quits, the helper still finishes the installation. With this nothing writes into the data folder with admin rights anymore (before, a program of the user could have replaced `status.json` with a link to a system file). Pitfall in the script: variable names are case-insensitive (`$p` is the setup process), and inside functions the `script` scope does not hit the script's variables because of the script block; that is why the connection lives in the hashtable `$IrisPipe`.
- **Still open:** the exe is not signed yet, so the UAC prompt shows "Unknown publisher".

### Steam: install, pause, cancel, uninstall (`main/modules/steam-online/steam-remote.js`)

Iris remotely controls the **Steam client on this PC**, via the same service that the Steam app on the phone uses for "Install on this PC": `ClientComm`. It is **not publicly documented**; the message definitions can be looked up in the community-maintained dump of Steam's protobufs ([SteamDatabase/Protobufs](https://github.com/SteamDatabase/Protobufs), file `steam/steammessages_clientcomm.steamclient.proto`). The messages are small and are encoded by hand in `steam-remote.js` (with `pbVarint`, `pbParse` from `pb.js`), because `steam-user` does not know them. They are sent with the private `client._send(...)` of `steam-user` (raw bytes, `ServiceMethodCallFromClient`); the answer comes as a `ByteBuffer` (not a `Buffer`!) and has the result code in `header.proto.eresult` (1 = OK).

| Method (`ClientComm.<Name>#1`) | Request fields | Purpose |
|---|---|---|
| `GetAllClientLogonInfo` | empty | List of all signed-in Steam clients of the account (`sessions[]`: 1 `client_instanceid`, 3 `os_name`, 4 `machine_name`) |
| `InstallClientApp` | 1 `appid`, 2 `client_instanceid` | Start an installation without a dialog |
| `SetClientAppUpdateState` | 1 `appid`, 2 `action`, 3 `client_instanceid` | `action` 0 = pause, 1 = resume (confirmed by hand on real Steam) |
| `UninstallClientApp` | 1 `appid`, 2 `client_instanceid` | Uninstall; Steam has no separate "cancel download", it is the same call |

- **Which PC?** `clientSession()` asks `GetAllClientLogonInfo` up to three times (2 s pause), takes the session whose `machine_name` matches the computer name (or the only one), and remembers it in `clientInst`. It is dropped on every error and on sign-out.
- Steam must be **running and signed in** on the PC. Otherwise `installApp` reports "Steam is not running on this PC (eresult …, … bytes)".
- Iris signs in to Steam with a random `logonID`, so that the desktop client is not signed out.
- **Fallback:** if the direct path fails, `startInstall()` (`installs.js`) opens `steam://install/<id>` as before (Steam's dialog), returns `mode: 'dialog'` with the reason and writes `install direct failed, using Steam dialog …` to the log. The dialog cannot be operated with the controller.
- **Dead end:** Steam refuses `ClientComm.LaunchClientApp` (start a game remotely) with error 80. Do not try again.

**Progress (`watchInstall`, `installs.js`):** one interval per AppID (2 s). Sources in this order:
1. `steam.appProgress(appid)`: Web API `IClientCommService/GetClientAppList` with the web token from `webToken()` (fields `bytes_downloaded`, `bytes_to_download`, `bytes_download_rate`, `download_paused`). Gives live values; Steam only rarely updates the `appmanifest`, so it used to lag behind. The first time per download the log says `install live …` or `install live failed …`.
2. `scanner.steamInstallState(appid)`: `StateFlags` and bytes from the `appmanifest`. Finished = bit 4 set and no bit for "downloading/unpacking/writing" (2, 256, 1024, 1048576, 2097152, 4194304); paused = bit 512.

The interval reports `install-progress` (only on change) and ends on `done`, when the manifest disappears (`cancelled`), after 10 minutes without a manifest (`failed`) or after 12 hours. After an uninstall, `watchUninstall` waits in 1.5 s steps for the manifest to disappear (`removed`, after 3 minutes `removefailed`).

`scanner.scanSteam` now also returns games with an unfinished installation with `installing: true`, so that they stay in the library after a restart; the UI calls `steam_install_watch` for them.

**Covers for "Not installed":** `steam.owned()` first guesses the image address (`store.cover(appid)`), which gives 404 for newer games (paths with a hash). `enrichOwned()` then fetches the real addresses in batches of 50 (`store.lookup`) and reports them via `steam-owned-art`.

### Popup guard ("Starting…", Windows only)

On game start Steam shows a small window (class `SDL_app`, 600×286, title depending on the language, e.g. "Starting…"). It cannot be turned off in Steam and appears no matter how the game is started. That is why Iris hides it:

- `start()` from `popup-guard.js` (at program start, after the Guide helper): the Rust helper watches (`arm` sends `popup <names, separated by tabs>`, messages come back as `popup HID|KEEP|BIG …`; without the helper the log says `popup guard: helper not running`). It sets a hook on `EVENT_OBJECT_SHOW` via `SetWinEventHook` (Windows reports every show right away) and additionally looks at all windows every 40 to 50 ms. In the test the helper hides a window about 10 ms after the process starts.
- It is only active for 25 s after `popup.arm(names)`.
- **Windows with the game name are never hidden** (`IsGameWindow`, `KEEP …` in the log; only letters and digits are compared, case-insensitive, names of 4 characters or more): for some games Steam opens dialogs with the game name as the title (administrator confirmation, launch options …) that need to be operated. Formerly every small Steam window was hidden, and so e.g. Arknights: Endfield could not be started from Iris (log: `steam window HID … [Arknights: Endfield]`, then `watch: no process found`). The actual "Starting…" popup does not carry the game name in its title and is still hidden. `launcher.js` passes `[name from the library, folder name]`.
- Affected are visible top-level windows of the processes `steam` and `steamwebhelper`. **Smaller than 800×450** → hide (`ShowWindow`/`ShowWindowAsync` with `SW_HIDE`; the same window is reported at most every 0.5 s); larger ones (Steam itself, Big Picture) stay untouched and are only logged once. Size is deliberately the criterion, because the title depends on the language.
- In the log: `steam window HID <class> <W>x<H> [<title>]` or `steam window BIG …`. At most 200 lines per program run.
- Limit: Windows only reports the show once the window is visible; a brief flash (one or two frames) remains possible.

---

### Discord (`main/modules/discord/`, `src/modules/discord/`)

**Path:** Iris ↔ Discord app on the PC via a local socket (Windows: named pipe `\\?\pipe\discord-ipc-0…9`, Linux: `discord-ipc-N` in `XDG_RUNTIME_DIR`/`/tmp`, also Snap/Flatpak). No bot, no server, no internet except the token exchange (`https://discord.com/api/v10/oauth2/token`). Frame: 4 byte opcode, 4 byte length (little endian), JSON (`encodeFrame`/`FrameReader`, tested).

**Flow (`connect()`):** handshake `{v:1, client_id}` → `READY` → `AUTHENTICATE` with the saved token (`refresh_token` first if needed); otherwise `AUTHORIZE` (scopes `rpc`, `rpc.voice.read`, `rpc.voice.write`; Discord asks in the client, time limit 2 min), exchange the code for a token (`redirect_uri` `http://127.0.0.1`, must be set in the Developer Portal), `AUTHENTICATE` → `GET_VOICE_SETTINGS`, `SUBSCRIBE` to `VOICE_SETTINGS_UPDATE` and `VOICE_CHANNEL_SELECT`, `GET_SELECTED_VOICE_CHANNEL`. Per channel, `VOICE_STATE_CREATE/UPDATE/DELETE` and `SPEAKING_START/STOP` are subscribed and unsubscribed again on a channel change.

**Who is where:** `GET_CHANNEL {channel_id}` returns the `voice_states` for a voice channel. `channels(guildId)` uses it to query all voice channels of a server (at most 50, 6 at a time), `overview()` all servers (4 at a time, parallel calls share one query) and keeps only occupied channels. The UI fetches the overview in the background as soon as the server list is there ("Checking who is in voice…") and moves servers with people to the top without changing the selected row. Channels or servers that cannot be read are skipped without an error. Checked by hand on real Discord (December 2026).

**Friends (links instead of a friend list):** according to the Discord docs (`developers/topics/rpc.mdx`) there is no RPC command for friends; only the event `RELATIONSHIP_UPDATE` (a friend with `presence`, but only on changes) with the permission `relationships_read`, which is granted via the Social SDK. A complete list of online friends cannot be obtained this way, and the extra permission would put the sign-in of the whole integration at risk. Therefore: link a Steam friend ↔ Discord person by hand (`link`/`unlink`), location from `where()` (builds on `overview()`). The friend list (`steam-friends.js`: `loadDc`, `stHTML`, `dcCard`, `linkDiscord`, options menu on Y) asks when opened and then every 60 s and shows "Server › Channel" for linked friends. **Menu entries (`menu()` in `view-kit.js`):** an entry is `[label, function, extra?]`; the gray extra is on the right. The label (`.ml`, at most 70 %) and the extra are shortened with "…" when long, so that long channel names (also with emoji) do not break the window.

**Joining a friend:** `joinFriend(f)` in `steam-friends.js` fetches the location fresh (`discord_where` with `force`), joins with `discord_join` (`force: true`, so it also switches from another channel) and reports errors from Discord (e.g. no permission, channel full) as a message. Triggers: the "Discord" button on the card (`data-fa="join"`, `Y`) and the first entry in the options menu. Open: automatic matching by name was deliberately not built (false matches).

**Commands:** `SELECT_VOICE_CHANNEL` (join with `force`, leave with `channel_id: null`), `SET_VOICE_SETTINGS` (`mute`, `deaf`), `SET_USER_VOICE_SETTINGS` (`volume` 0–200, `mute`), `GET_GUILDS`, `GET_CHANNELS` (only voice `type` 2 and stage 13). IDs are checked before sending (15–25 digits).

**Errors:** Discord not running → `Discord is not running`, **not** fatal; not set up, sign-in declined, token exchange 400/401 → `fatal: true` (no silent retries). An error in a single command does not disconnect. After a lost connection Iris quietly retries every 30 s, but only if the connection was established before and Discord did not report an application error (close code ≥ 4000). Everything runs through `guard()`.

**Security:** the secret never leaves the main process; `discord_state` contains neither secret nor token. Without `safeStorage` nothing is saved.

**UI:** `irisDiscord.open({ onClose })` (Settings → Discord, "Discord" in the guide menu without a game, which reopens the menu on close; for daily use there is the area Voice). Views: `connecting`, `error`, `setup`, `servers`, `channels`, `voice`. The overlay first closes the start screen of a game (otherwise it would stay invisible, as with the power menu), and the power menu takes precedence. Entering the client ID and the secret uses `irisViewKit.askText`; the input window (`#mgr`) lies above the overlay via CSS.

**Requirement on the Discord side:** an own application with the redirect `http://127.0.0.1`. The voice scopes are not freely available at Discord (private beta), but the owner of an application can use them with their own account; nothing else has to be set up.

---

### Overlay over the game (`overlay-window.js`, `src/overlay.html`, `src/overlay.js`)

**Purpose:** Guide and power menu directly over the game, without minimizing the game and without bringing the UI to the front. Experimental: settings `S.overlay` (0 = Off, default; 1 = On) and `S.overlayPause` (0 = On, default; 1 = Off) under Settings → Experimental; the main window reports them with `overlay_config`. If the overlay is off, the old behavior applies (Guide brings the UI to the front).

**Flow:** if the overlay is on (`overlay.enabled()`, Windows), Guide **never** brings the Iris UI to the front: `onGuide()` shows `overlay.show('menu', gameRunning())`, `onGuideLong()` `overlay.show('power', …)`; only if **no game is running** and Iris itself has the focus (`irisFocused()`) does Guide go to the UI as usual (`send('guide')`/`send('power')`). If a game is running, the overlay always comes: the log showed Iris with focus, but behind the game. `gameRunning()` (`game`/`watch` in the main process or `playing` from the UI) only determines the entries: without a game the menu shows "Close menu" and no "Quit game"; a second Guide press or `onGuideLong` with the overlay open closes or switches. The window is created in advance (`configure` with `on`) so that it is there right away: `transparent`, `frame: false`, `skipTaskbar`, `alwaysOnTop` at level `screen-saver`, size of the primary screen. The page only gets `overlay-open` after `did-finish-load`. Actions go through `overlay_action` and share functions with the menus of the UI (`closeGame()`, `powerAction()`).

**Focus:** the controller only operates the menu when the overlay has the input focus. The Guide helper process (`guide.js`) is used for that: `main.js` sends `guideCommand('front <window number>')`, the helper process reads the command in its 40 ms loop and brings the window to the front (Alt tap, attaching the input thread …). As long as the overlay is on, `mode 1` applies (`syncFrontMode()`, on `overlay_config`); then the helper process **no longer** brings the Iris UI to the front itself on Guide. Additionally `overlay-window.js` follows up to 6 times at 150 ms intervals (`overlay: no focus` in the log if it does not work); `onGuideLongEnd` takes the focus back on release. **Back to the game:** on the press, the helper process remembers the foreground window (`XI.Fg()`) and reports it along (`guide <hwnd>`, `guidelong <hwnd>`); `noteFront()` keeps it if it is not Iris or the overlay. `backToGame()` (Resume, Cancel, B, Guide with the overlay open) minimizes Iris while a game is running, has the helper process bring this window to the front (`front`) and hides the overlay 120 ms later; `gameWindow('restore')` is the fallback. This way Windows does not activate the UI when hiding. **Debugging:** on every Guide press `launch.log` contains a line `guide {overlay, irisFocused, game, watch, playing, visible, front}` (or `guide long`) and `overlay front mode on|off`. If Guide brings up the UI despite the overlay, it shows which condition was not met.

**Pausing the game:** games read the controller (XInput) directly from Windows, regardless of the focus; this cannot be intercepted from outside. That is why the Guide helper process freezes the game's processes while the overlay is open: `overlay-window.js` calls `onVisible(true/false)`, `main.js` (`setGamePaused()`) sends `guideCommand('suspend <pids>')` or `resume` (`tracked` + `gamePids()`, i.e. the game's whole process tree), the helper process calls `NtSuspendProcess`/`NtResumeProcess`. **Order:** on open, `overlay-window.js` only reports `onVisible(true)` once the overlay has the focus (at the latest after the 6 follow-up attempts); when going back to the game, `backToGame()` resumes the game **first** and then brings it to the front. It used to be the other way round: the focus change ran against an already frozen game that no longer answered Windows' messages; the helper process hung (no menu), and games crashed. Additionally the Rust helper sends no window commands to a frozen process (`note_frozen`: no attaching to its input thread, no `ShowWindow`). Safety nets so that a game never stays frozen: (1) `will-quit` resumes and waits 250 ms; (2) the helper process checks every ~2.5 s whether Iris is still running and resumes otherwise; (3) after 10 minutes it resumes by itself; (4) Iris remembers the frozen PIDs in `suspended.json` in the data folder and resumes them with `unfreeze` at the next start. Drawback: online games may lose the connection, anti-cheat systems might notice the pause; hence it can be turned off.

**Limits:** no window can lie over exclusive full screen (DirectX); Windows only; games that read input even without focus react too; several screens: the primary screen is used. Setting up Discord and browsing Spotify stay in the UI (`overlay-home`).

### Guide menu (`src/guide/`)

The menu during a game, the same code in the Iris window (`electron-bridge.js`) and in the overlay (`overlay.js`). The host calls `Iris.guide.open(element, {playing, title, cover, since, hours, layout, act})`, passes buttons to `Iris.guide.act()` and carries out what `act(what)` asks for (`resume`, `quit`, `home`, `browse`, `exit`, `relaunch`, `restart`, `shutdown`).

- **Areas** hold data and actions and know nothing about the look: Game and Power in `guide-menu.js`, Friends, Voice and Music in `src/modules/<id>/…-guide.js`, registered with `Iris.guide.tab()`. The contract (rows, hints, `key`, `back`, `global`, `mini`, `badge`) is described at the top of `guide-menu.js`.
- **Without a game** (`playing: false`) the pages of Iris take the place of Resume/Quit/Back to Iris: `links` in `guide-menu.js`, extended with `Iris.guide.link({key, label, icon, order})`; `act` gets the key (`go-<view>` or `open-<module>`).
- **Looks** hold layout and navigation, registered with `Iris.guide.layout(nr, …)` and built with the helpers in `Iris.guide.kit` (selection, rows, "Press A again", scrolling): 0 side blade (`guide-menu.js`), 1 command deck (`guide-deck.js`), 2 orbit dock (`guide-orbit.js`). The setting `guideStyle` picks one. A new area appears in all looks (the command deck needs a place for its panel in `css/guide.css`).

---

## 6. Input and input layers

All sources (controller via the Gamepad API, keyboard, phone) produce the same actions: `up down left right a b x y lb rb`. Controller and keyboard also send `view` (View button / key F, the friends list); `Iris.app.repeating` is true while an action comes from holding a direction. In addition the controller sends `lt` and `rt` (the triggers, buttons 6 and 7 of the Gamepad API); they mostly switch the tab (Library, Stores, Friends, Media, Recomps, itch.io …), in the browser and file manager they page, in the Discord window `lt` opens the channel selection, in the guide menu `lt`/`rt` set the music volume. They have no keyboard or phone equivalent. Areas that do not know them ignore them. Everything goes through `Iris.app.act` = `irisInput.dispatch` (set at the end of `input.js`).

```js
irisInput.layer('name', priority, function (a) {
  // true  = action consumed, stop here
  // false = pass on to the next layer
  return false;
});
```

Higher priority first. If no layer consumes the action, the current area handles it (`act()` in `app.js`: Home, Library, Settings, stores, browser …). If a layer throws an exception, it is logged and skipped.

| Priority | Layer | File |
|---|---|---|
| 1000 | `hide-cursor` | electron-bridge.js |
| 900 | `osk` | osk.js |
| 800 | `manager` | manager.js |
| 700 | `friends-drawer` | modules/steam-online/friends-drawer.js |
| 700 | `remote-qr` | electron-bridge.js |
| 650 | `discord-overlay` | modules/discord/discord-ui.js |
| 600 | `power-menu` | electron-bridge.js |
| 500 | `game-menu` | electron-bridge.js (guide menu) |
| 450 | `setup` | setup.js (guided setup; `setup-guard` at 710 only keeps the friends list from opening over it) |
| 400 | `game-quit` | electron-bridge.js |

**Rule for new windows/menus:** an own layer, priority above whatever should lie below, and return `true` as long as the window is open (so that nothing "falls through"). `irisInput.names()` lists all layers in the browser console.

The keyboard mapping is in `KEYS` in `input.js`. The controller is read in `input.js` via the Gamepad API (repeat while holding: first 380 ms, then 95 ms, or 55 ms after 1.2 s).

`noteMove(a)` (in `input.js`, for keyboard and controller) marks fast direction changes (class `fast` on `#stage`), so that animations do not lag behind. Actions from the phone go directly to `Iris.app.act` without this marking.

---

## 7. The UI (`src/`)

Load order in `index.html`:

```
util.js → logo.js → pad-buttons.js → morph.js → app.js → home.js → input.js → glass-pill.js → library-view.js → sgdb-key.js → ui-sounds.js → sound.js → boot.js
→ games.config.js → guide/guide-menu.js → guide/guide-deck.js → guide/guide-orbit.js → electron-bridge.js → manager.js → view-kit.js → modules/steam-online/steam-account.js → modules/steam-online/steam-library.js → modules/steam-online/steam-store.js → modules/altstore/altstore-view.js → modules/itch/itch-view.js
→ modules/recomps/recomp-view.js → modules/apps/apps-view.js → modules/spotify/spotify-visual.js → modules/spotify/spotify-view.js → downloads.js → files-view.js → store-hub.js → browser-view.js
→ modules/steam-online/profile-backdrop.js → modules/steam-online/steam-profile.js → modules/steam-online/steam-friends.js → modules/steam-online/friends-drawer.js → settings.js → modules/altstore/torbox-key.js → osk.js → modules/discord/discord-ui.js
→ modules/spotify/spotify-card.js → modules/steam-online/friends-guide.js → modules/discord/discord-guide.js → modules/spotify/spotify-guide.js → modules/spotify/spotify-ui.js → modules/itch/itch-ui.js → modules/altstore/altstore-ui.js → modules/recomps/recomps-ui.js → modules/apps/apps-ui.js → modules/steam-online/steam-downloads.js
```

`overlay.html` only loads `util.js`, `ui-sounds.js`, `morph.js`, `pad-buttons.js`, the three files in `guide/`, `modules/spotify/spotify-card.js`, the three `…-guide.js` of the modules and `overlay.js`. Its CSP also allows `https:` and `file:` pictures (friend avatars, game cover).

| File | Role |
|---|---|
| `app.js` | Core: state (`G`, `stage`, `$`), saved setting values (`S`, `DEF`, `ACC`, `save`, `apply`), navigation (`go(view)`, `act`, `NAV`/`TABS`, `PARENT` for views without a tab such as library and friends, bumpers), start overlay (`launch`, `closeLaunch`), toast, clock, shared helpers (`cssUrl`, `cs`, `pop`, `irisEnter`) |
| `morph.js` | `irisMorph(el, html)` (take over new HTML without throwing away existing elements) and `restartAnim`; runs before `app.js` |
| `home.js` | Home: banner (`setHero`), shelf (`list`, `build`, `select`, `setFilter`), `homeAct`, title (`shortTitle`, `playedText`, `setTitle`) |
| `input.js` | Keyboard (`KEYS`), controller (`pad`, repeat while holding), controller display (`padState`), focus list `FOCSEL` and the input layers (`irisInput`); runs after `app.js` (needs `act`) |
| `glass-pill.js` | Glass pill under the selected tab of the top bar (`navPill`) and the fill of the store tabs (`chipFill`, `pillsGlass`) |
| `library-view.js` | Library: tabs (with *Apps*: store `App`, tile "Get more apps" at the end), sorting, store filter, grid (`buildLib`, `selLib`, `libAct`), info line and button hints, the tab *Not installed* (`OWN`, `INST`; filled and installed by the Steam module: hooks `notInstalled` for loading, texts and the menu entry, `installGame` for A) |
| `sgdb-key.js` | Window for the SteamGridDB key (`sgKey`, `openKey`, `saveKey`, `clearKey`) |
| `util.js` | `esc`, `hue`, `clamp`, `clean`: small helper functions for all files (loaded first) |
| `ui-sounds.js` | Clicks of the menus (`Iris.sound.snd`), Web Audio; used by the window and the overlay, reads `Iris.app.S` (theme, sound, vol) |
| `sound.js` | Startup sound (`playBoot`) and background music (`updateMusic`); reads `S` from `app.js` |
| `logo.js` | The logo (faceted gem with one ring), `Iris.logo.inner()`; fills every `<svg data-logo>`. Its colors are the classes `.gf0`–`.gf4`, `.gring` in `css/base.css`. `remote.html` has a copy, `icon.png` (also in the root folder, for the README) is a rendering in the Reactor blue |
| `setup.js` | Guided setup: first start (`Iris.app.fresh`, state in `iris_setup`: `open` / `done`) and **Settings → System**. Core steps: welcome, phone, games, covers, extras, done; modules add theirs with `setupStep` / `setupExtra`. API: `Iris.setup.open()`, `dismiss()`, `isOpen()`; the header of the file describes screens and items; CSS in `css/setup.css` |
| `pad-buttons.js` | Marks the button hints A/B/X/Y with `data-pad`, so a theme can color them |
| `boot.js` | Boot animation in two styles, "Reactor" and "Legacy" (`S.boot` 0 / 1; 2 = off; the CSS is in `css/boot.css`), functions `startBoot`, `skipBoot`, `exitBoot`, `enterMenu` and the first `build()` call; runs after `app.js` and `sound.js` |
| `settings.js` | The Settings page: categories left, rows right (see below) |
| `games.config.js` | Optional manual setting: SteamGridDB key (`window.IRIS_SGDB_KEY`). Custom launch commands no longer exist (start by ID only, section 5) |
| `electron-bridge.js` | Connection to the main process: loads `G` from `scan_games`, starts games, host of the guide menu, power menu, mouse pointer, phone integration; gives its library helpers to modules as `Iris.bridge` (`ago`, `loadFavs`, `toGame`, `restat`, `refreshAll`, `refreshView`) |
| `manager.js` | Management: search/add programs, edit games, covers/banners, options of a game (module entries via `gameOptions`/`gameOptionRun`). Provides `window.irisGames` (`search`, `addExe`, `restore`) to the settings |
| `view-kit.js` | Shared frame of the store-like tabs (formerly the core of `steam-ui.js`): section `#steamv`, helpers (`img`, `menu`, `askText`, `agoText` …) as `window.irisViewKit` (name kept from the Steam days), tabs it drives (`K.tabs`; modules add their own), integration into Iris (`irisViews.enter/act`), store list switching (`K.openStore`, `K.storeBack`) |
| `modules/steam-online/steam-account.js` | Module Steam online in the main window: account (`K.A`) and avatar at the top right, QR sign-in (`K.signIn`), the account row in Settings (hooks `accountSettings`, `settingRun`), `K.needLogin`, store cards (`K.gameCard`, `K.moneyLine`), tabs `friends`/`profile` in `K.tabs`, Steam tile in the store list (hook `stores`); creates the module's one `Iris.mods` entry `K.steamHooks` |
| `modules/steam-online/steam-library.js` | Module Steam online in the library: games bought but not installed (`Iris.library.OWN`, `window.irisLoadOwned`), play time from the account (hook `playtime`, `window.irisSteamChanged`), running Steam downloads (`Iris.library.INST`, `irisAddInstalling`/`irisDropInstalling`, `install-progress`), installing (`installOwned`, also `K.installOwned` for `steam-store.js`), the Steam entries in the options of a game (install, pause/resume, cancel, uninstall); hooks `libraryLoaded`, `libraryChanged`, `installGame`, `gameOptions`, `gameOptionRun` |
| `modules/steam-online/steam-store.js` | Store with wishlist (`storeView`) and detail page (`openGame`) |
| `modules/steam-online/profile-backdrop.js` | Background of the own profile (`irisProfileBg.set/clear`): picture or video (animated Steam backgrounds, `bannerVideo`) behind the header; the video pauses when the profile is not visible or Iris has no focus |
| `modules/steam-online/steam-profile.js` | Profile (`profileView`, `profileBody`, `profileScreen`), status menu, account menu |
| `modules/steam-online/steam-friends.js` | Friend list with profile card, requests, messages (`friendsView`) |
| `modules/steam-online/friends-drawer.js` | Friends list that slides in over any page (View button, key F); joins Discord voice |
| `osk.js` | On-screen keyboard. Windows with a text field (`#mgr .mg-box`, key window `#keybox .kb`) move up via `dodge()` when the keyboard opens, if they would otherwise be behind it, and come back on close |
| `remote.html` | Standalone phone page (served by the server, not part of the window) |
| `css/base.css` … `css/tweaks.css` | Base look, formerly `styles.css` (split in December 2026, order = cascade): `base` (variables, fonts, themes), `home` (header, navigation, Home), `dialogs` (key windows, toast), `boot`, `settings`, `launch`, `library`, `anim` (animations, focus), `tweaks` (fine-tuning). `index.html` and `overlay.html` include them in the same order |
| `css/bridge.css` | Power menu, running indicator, QR window (belongs to `electron-bridge.js`) |
| `guide/guide-menu.js`, `guide-deck.js`, `guide-orbit.js`, `css/guide.css` | Guide menu during a game (section 5, "Guide menu") |
| `css/manager.css` | Management windows (belongs to `manager.js`) |
| `css/steam.css` | Shared styles of the store-like tabs: rows and cards (`sv-*`), cover grid (`sg-grid`), Altstore, store list, Recomps |
| `modules/steam-online/steam-online.css` | Steam's own styles: detail page, QR sign-in, friends, profile (loaded right after `css/steam.css`) |
| `overlay.html`, `overlay.js` | Page of the overlay window: hosts the guide menu and draws the power menu of a long Guide press (its entries exist twice, here and as `POPTS` in `electron-bridge.js`), input via the Gamepad API and keyboard |
| `modules/discord/discord-ui.js` | Module Discord in the main window: voice window (`irisDiscord.open/close/isOpen`), input layer `discord-overlay`, category Settings → Discord |
| `modules/discord/discord.css` | Voice window (belongs to `discord-ui.js`) |
| `modules/discord/discord-guide.js` | Area Voice of the guide menu |
| `modules/steam-online/friends-guide.js` | Area Friends of the guide menu |
| `css/osk.css` | On-screen keyboard (belongs to `osk.js`) |
| `store-hub.js` | Stores: selection of the game stores (Steam, Altstore, itch.io, Recomps), rows *Apps* (stores with `section: 'apps'`), *Downloads* and *Updates*; "Stores opens" |
| `modules/altstore/altstore-view.js` | Altstore store and downloader tab (`irisViewKit.views.altstore`, texts of the downloads `window.irisAltDl`) |
| `modules/altstore/torbox-key.js` | Enter the TorBox key (`window.irisTorbox`) |
| `modules/altstore/altstore-ui.js` | Module Altstore in the main window: tile in the store selection, TorBox entries in the Downloads row (query every 20 s, every 4 s while visible, right away after `repack-progress`), rows under Settings → Stores (scrapers, TorBox key). Loads after `itch-ui.js`, so that its rows come after those of itch.io |
| `modules/itch/itch-view.js` | itch.io store (`window.irisItch`, `irisViewKit.views.itch`) |
| `modules/itch/itch-ui.js` | Module itch.io in the main window: tile in the store selection, entries in the Downloads row, rows under Settings → Stores, own defaults (`itchArt`, `itchPad`) |
| `modules/itch/itch.css` | itch.io store (loaded after `css/steam.css` and `steam-online.css`) |
| `modules/recomps/recomp-view.js` | Recomps page, file selection for the own copy (`window.irisRecomps`, `irisRecompArt`) |
| `modules/recomps/recomps-ui.js` | Module Recomps in the main window: tile in the store selection, entries in the Downloads row (`recomps-progress`) with actions |
| `modules/apps/apps-view.js` | Iris Apps page: tiles, category tabs, detail page with install/open/update/uninstall (`irisViewKit.views.apps`, `window.irisApps`) |
| `modules/apps/apps-ui.js` | Module Iris Apps in the main window: wide tile in the row *Apps* of the store selection, entries in the Downloads row (`apps-progress`) with actions |
| `modules/apps/apps.css` | Look of the Iris Apps page and of the row *Apps* in the store selection |
| `downloads.js` | Downloads of all sources in one place (`window.irisDownloads`); browser downloads itself, everything else from the modules |
| `modules/steam-online/steam-downloads.js` | Module Steam online in the Downloads row: Steam installs (`install-progress`), pending Steam updates (`steam_updates`, polled, `steam_update_cmd`) and their actions; hooks `downloadActions`, `downloadsPoll` |
| `files-view.js` | File manager (`window.irisFiles`); data and file operations in `files.js` |
| `browser-view.js` | Iris browser (`window.irisBrowser`): `<webview>`, bar, bookmarks, pointer mode |
| `modules/spotify/spotify-ui.js` | Module Spotify in the main window: state from `spotify-state`, "now playing" pill (`window.irisSpotify`), own defaults (`spGame`, `spBar`), category in Settings; registers with `Iris.mods.add` |
| `modules/spotify/spotify-visual.js` | Visualizer of "Now Playing" (theme Reactor): canvas ring and sphere; gets the sound of the PC through `audio-loopback.js` (main process, command `audio_listen`, Windows only) and releases it as soon as the page is not visible |
| `modules/spotify/spotify-view.js` | Spotify in the Spotify tab (view id `media`; browse, search; `irisViewKit.views.media`) |
| `modules/spotify/spotify-card.js` | Playback helpers (`window.irisSpotifyCard`: set up?, track position, player bar progress), also in the overlay |
| `modules/spotify/spotify-guide.js` | Area Music of the guide menu and its small music card |
| `modules/spotify/spotify.css`, `css/browser.css` | Spotify pill and card; Iris browser |
| `css/glass.css` | "Liquid Glass": shared material and focus, loaded as the last CSS file so that it overrides the individual styles |

### Namespace `Iris`

Every file wraps itself in `(function () { … })();`. What only it needs stays inside. What other files need, it attaches to **one** global object `Iris` (December 2026; before that about 150 names like `go`, `sel`, `list` were loose in the global scope):

| Area | File | Examples |
|---|---|---|
| `Iris.util` | `util.js` (creates `Iris`) | `esc`, `hue`, `clamp`, `clean` |
| `Iris.morph` | `morph.js` | `irisMorph`, `restartAnim` |
| `Iris.app` | `app.js` | `$`, `G`, `S`, `DEF`, `ACC`, `save`, `apply`, `go`, `act`, `view`, `sel`, `lstate`, `launch`, `toast`, `irisAnim` |
| `Iris.home` | `home.js` | `build`, `list`, `homeAct`, `shortTitle` |
| `Iris.input` | `input.js` | `irisInput`, `firstPad` |
| `Iris.pill` | `glass-pill.js` | `glassPill`, `navPill`, `pillsGlass` |
| `Iris.library` | `library-view.js` | `buildLib`, `libAct`, `lsel`, `lsort`, `ltab`, `OWN`, `INST` |
| `Iris.sgdb` | `sgdb-key.js` | `sgKey`, `setKey`, `openKey`, `keyOpen` |
| `Iris.setup` | `setup.js` | `open`, `dismiss`, `isOpen`, `qr`, `qrBox`, `phoneHint`, `ask` |
| `Iris.sound` | `ui-sounds.js`, `sound.js` | `snd`, `playBoot`, `musOK` |
| `Iris.boot` | `boot.js` | `boot`, `skipBoot` |
| `Iris.mods` | `util.js` | Module hooks (below) |

Two kinds of shared names:

- **Fixed** (functions and values that are never reassigned): the file attaches them (`Object.assign(Iris.app, { go, toast, … })` at the top, variables right after their declaration). Whoever needs them and loads **after** this file fetches them at the top: `var { toast, go } = Iris.app;`. Whoever loads **before** writes the full path (`Iris.home.build()`), because at load time they do not exist there yet.
- **State** (reassigned somewhere, e.g. `view`, `sel`, `lsel`, `S`, `keyOpen`): only lives under `Iris.<area>.<name>`, also in its own file (`Iris.app.view = 'library'`). A local copy would not see changes from other files. This includes `launch` and `act`, because `electron-bridge.js` or a later file wraps them.

New shared name: attach it in its own file and import it at the user, or write the path; lint (`no-undef`) reports every forgotten place. List new areas in `util.js` where `Iris` is created. The remaining files (`manager.js`, `settings.js`, `steam-*.js` …) still put their interface on `window.irisXxx` (e.g. `irisSettings`, `irisViewKit`).

### Modules in the UI (`Iris.mods`)

A module (e.g. `src/modules/spotify/`) registers with `Iris.mods.add({ id, …hooks })`; the core calls the hooks without knowing the module. If a module is missing, the place stays empty. If a hook throws, `[module <id>] <hook>` appears in the console and the others keep running.

| Hook | Called by | Meaning |
|---|---|---|
| `guideBrowse()` | `electron-bridge.js` ("Browse music" in the guide menu) | View to show, or empty |
| `gameState(on)` | `electron-bridge.js` | Game started/ended |
| `musicBusy()` | `sound.js` | `true` = menu music stays silent |
| `settings()` | `settings.js` | Own category `{ l, rows }` (before *Experimental*) |
| `settingRun(r, j, again)` | `settings.js` (`run()`) | Action of an own row; `true` = done, `'stay'` = done, do not redraw |
| `settingSet(r)` | `settings.js` (`set()`) | A value was changed |
| `notInstalled()` | `library-view.js`, `manager.js` | Source of the tab *Not installed*: `{ l, s, load(force), empty() }` (menu entry text and subtitle, fill `Iris.library.OWN`, text when empty). Without one the menu entry is missing |
| `installGame(g)` | `library-view.js` (A under *Not installed*) | Download a game that is not installed; `true` = responsible |
| `gameOptions(g)` | `manager.js` (options, Y) | Own entries `[{ mod, k, l, s, danger?, confirm? }]` for game `g` (after *Edit game*; for a not installed game the only game entries). `mod` = module id |
| `gameOptionRun(o, g, c)` | `manager.js` | Own entry chosen (after the confirmation for `confirm`); `c.close()`, `c.closeAll()`, `c.refresh()`; `true` = responsible |
| `accountSettings()` | `settings.js` | Own account rows at the top of the category *Steam & Artwork* (Steam: *Steam account*), before the core's *SteamGridDB key* |
| `setupStep()` | `setup.js` | An own step of the guided setup (Steam: QR sign-in) |
| `setupExtra()` | `setup.js` | A row under *Anything else?* with its own pages (Spotify, Discord, itch.io) |
| `storeSettings()` | `settings.js` | Own rows in the category *Stores* (after *General*, in the load order of the modules: itch.io, Altstore; then the core's *Downloads folder* and *Clear downloads*) |
| `settingsRefresh(again)` | `settings.js` (`refresh()`) | Settings open: fetch own values from the main process, then `again()` |
| `stores()` | `store-hub.js` | Own store as a tile `{ id, order, view, name, src, c, sub(), refresh(done), section }` (`order`: Steam 10, Altstore 20, itch.io 30, Recomps 40, Iris Apps 50; `section: 'apps'`: wide tile in the row *Apps* instead of the game stores) |
| `downloadActions(it, l)` | `downloads.js` (`actions()`) | Add actions for an own entry to `l`; `true` = the entry belongs to this module, `'fixed'` = also no *Remove from this list* (pending Steam update) |
| `downloadsPoll()` | `downloads.js` (`poll()`, the store selection opens) | Query own downloads right away (Altstore: TorBox, Steam: updates) |
| `menuRun(k, c)` | `electron-bridge.js` (guide menu link `open-<k>`, `overlay-home`) | Open the module's window; `c.close()` closes the menu, `c.reopen()` opens it again; `true` = responsible. A module adds its entry with `Iris.guide.link` and its area with `Iris.guide.tab` |
| `guidePress()` | `electron-bridge.js` (Guide) | Own window open, then closed; `true` = press consumed |
| `powerOpen()` | `electron-bridge.js` (`openPower`) | Power menu opens: close the own window |
| `playtime(g)` | `electron-bridge.js` (`stat`) | `{ mins, last }` of game `g` from an account (Steam), or empty |
| `libraryLoaded()` | `electron-bridge.js` | First game scan done (Steam: fetch play time, watch downloads still running) |
| `libraryChanged()` | `electron-bridge.js` (`irisRescan`) | Library scanned again (Steam: installed games leave "Not installed") |

Helpers: `call` (all), `any` (first non-empty result, otherwise `null`), `html` (concatenated), `collect` (list), `ids`. A module adds its own defaults to `Iris.app.DEF` and `Iris.app.S` when it loads; it registers a view in the Media tab as `irisViewKit.views.media`, a store as `irisViewKit.views.<view>`. It sets entries in the Downloads row with `irisDownloads.put(key, it, show)` or `drop(key)` (an inactive entry that was never active in this session does not appear, unless `show` is set); `irisDownloads.fast()` tells whether the row is visible right now (then query more often); `irisSettings.refresh()` fetches all settings values again.

### How it fits together

- The store-like tabs share a frame: `view-kit.js` creates `window.irisViewKit` (`img`, `menu`, `askText` …, `token` for discarding stale answers, `views`, `tabs`); the Steam module adds the account (`K.A`, `K.signIn`, `K.needLogin`, in `steam-account.js`), and `steam-store.js`, `steam-profile.js` and `steam-friends.js` register their view there (`K.views.store` etc.), like the views of the other modules. Views use each other only via the frame (`K.openGame`, `K.profileScreen`, `K.acctMenu`). A view may name its A action in the button hints (`aLabel`, Steam friends: 'Profile').
- `util.js`, `morph.js`, `app.js` and the area files up to `sgdb-key.js` run first (`sound.js` and `boot.js` depend on them). Whatever already runs at load time (`fit()`, `tick()`, `apply()`, `padState()`) may only use names from the same or an earlier file. These files provide their functions under `Iris.*`. The later files extend them by
  - registering input layers (`irisInput.layer`),
  - providing their own interfaces (`window.irisXxx`, e.g. `irisGames`, `irisSettings`) or wrapping functions from `Iris.*` (`electron-bridge.js` replaces `Iris.app.launch`).
- Without Electron (`window.irisNative` missing), `electron-bridge.js`/`manager.js` mostly idle. This way the UI can be viewed in a normal browser.
- State lives under `Iris.*` (`Iris.app.view`, `Iris.app.sel`, `Iris.library.lsel`, `Iris.library.lsort`, `Iris.app.lstate`, `Iris.app.S` for settings). Whoever changes it then calls the matching build function (`build()`, `buildLib()`, `irisSettings.render()`).
- From outside (console, `tools/shot.js`, tests via DevTools) the UI is controlled through the same names: `Iris.app.go('library')`, `Iris.app.act('down')`.

### Library grid

- Store filter `lstore` (`''` = all, otherwise the value from `g.g`, e.g. `Steam`): `libStores()` returns the stores present (known ones in a fixed order), `stepStore(±1)` switches on (LT/RT in `libAct`, click on `#storeb`). `lib()` applies it, except under "Not installed" (`lsort === 3`); if the store disappears, it jumps back to "all".
- Sorting `lsort`: **0** = A–Z (default), **1** = Most played, **3** = Not installed (Steam account); **2** is unused so that 3 stays the same in all files. `SORTS` only contains the first two names; switching via `% SORTS.length`.
- Same layout as Recomps: info line `#linfo` (`.rc-info`), grid of portrait covers with title and source below, **8 columns** and **2 rows** (`COLS = 8`, `ROWS_SHOWN = 2`; `.grid` with `repeat(8, 176px)` in `css/library.css`), all other rows get the class `off`; button hints `#lkeys`. The numbers must match: `ROW_PITCH = 352` in `library-view.js` = tile 330 + gap 22 (`.grid .lg` and `row-gap` in `css/library.css`). The grid height is in `css/glass.css` (`.gridwrap`, like `.rc-grid`).
- In the grid `.gridwrap` is `overflow: hidden`; it keeps `--glow-room` as padding (see "Focus glow").
- On Home, **X** marks the selected game as a favorite (star on the card, saved in `iris_favs`); the Recent/Favorites switches are visible again.
- **Options (Y)** on a Steam game: while it is downloading there is Pause/Resume and Cancel; if it is installed there is Uninstall. Destructive entries (`confirm: true`) require A a second time.

### Friends and Profile (`modules/steam-online/`: `steam-friends.js`, `steam-profile.js`)

- **`friendsView`:** state `V.mode` (`all` | `online` | `requests`), `V.term` (name filter), `V.sel` (selection in the filtered list), `V.zone` (`chips` | `list`), `V.pc` (profile cache per ID). The rows (`rowsOf`) come from `V.list` (friends) or `V.reqs` (pending requests, `requestList` from `steam_friends`). `wantP()` fetches the profile of the selected friend via `steam_profile` with a 350 ms delay; the main process keeps it for 3 minutes. L2/R2 switch the mode (`stepMode`).
- **`profileBody(P, opts)`:** shared layout for the own profile (`profileView`) and the window of a friend (`profileScreen`). Rows: *Most played*, *Recently played*, optionally *Friends online* (`opts.friends`, added later via `V.setFriends`). Every row has a fixed height (`HG = 348` for games: title 52 + cover 255 + air; `HF = 262` for friends). When scrolling (`opts.scroll`) the page is moved up by `sum of the heights up to the selected row − opts.view`; `opts.h0` is the height of the header and stats (own view: 316 = header 210 + stats). `opts.view` is 830 instead of the visible 900 px, because `.pf` fades out softly over 70 px at the bottom and the selected row should end above that. The header (`.pf-head`) shows the profile banner with a gradient, otherwise a gradient from `--accent`; the status dot (`.pf-dot`) follows `P.game`/`P.state`. The hours are a badge on the cover (`.pv-b`), no longer text below.
- **`askText(title, sub, start, ok, cb)`:** small input window (search, message). With the controller, the on-screen keyboard opens by itself.
- **Names:** the class for the A/X badges in buttons is `.kk`, **not** `.kb` (that one belongs to the key window, `css/dialogs.css`).
- **Friend status needs an own status:** according to `steam-user`, Steam only sends friend data (`user` events, `client.users`) if the own session has set a status other than "Offline". `startPresence()` (`steam.js`, called in the `loggedOn` handler, so also after every automatic re-sign-in) asks for the account's status and sets exactly that (Offline → `7` Invisible, likewise after a 4 s timeout). A status chosen in Iris (`S.persona`) takes precedence. Without this all friends appear offline until a status is set by hand.
- **Game status of friends:** for normal Steam games, Steam only reports the AppID (`gameid`), and for "no game" the **text `"0"`**. `persona()` turns that into `gameId` (number, 0 = no game); `nameGames()` adds the name from the store (`store.lookup`, applies to the friend list and profile). A `gameId` of 2^31 or more is a non-Steam game; if Steam sent no `game_name` for it, "a non-Steam game" is shown.
- Backend (`main/modules/steam-online/steam.js`): `friends()` additionally returns the pending requests (relationship 2 in `client.myFriends`); `friendCmd` uses `client.addFriend` (accepts) and `client.removeFriend` (declines); `sendMessage` uses `client.chat.sendFriendMessage` and checks that the recipient is a friend.

### Store (`modules/steam-online/steam-store.js → storeView`)

- **Layout:** header with tabs (`chipList()`: one category each from `store_home` plus `My games`, `Wishlist` and `Search`), info line and cover grid. Steam, Altstore and itch.io share `K.info`, `K.grid`, `K.gridMove` and `K.keys` (`view-kit.js`, styles `.sg-grid` in `css/steam.css`): 8 per row, two rows, the others get `.off`.
- **State:** `V.mode` (`browse` | `wishlist` | `search`), `V.tab` (category), `V.c` (selected game), `V.zone` (`chips` = tab row, `row` = cover row), `V.det` (detail cache per AppID). `V.secs` is loaded once from `store_home`, so tab changes are instant.
- **Details** (genres, rating, release) are fetched by `want()` via `store_app` with a 250 ms delay after the selection; a redraw only happens if the game is still selected and no window lies above it.
- Input: in `V.act`; left/right in the tab row switches categories right away, A on Wishlist/Search switches the mode.

### Look

- **Styles live in `.css` files, not in JS strings:** `css/base.css` … `css/tweaks.css` (base look) and `css/<area>.css`, linked in `index.html` (and `overlay.html`) in this order (the order decides at equal specificity). Formerly `electron-bridge.js`, `manager.js`, `steam-ui.js` and `osk.js` inserted their styles via script; that is gone. New styles belong in the CSS file of the area.
- **Class names are global.** So far there were collisions with `.info`, `.kb` and `.panel`. Before adding new classes, search for the name (`grep -rn ".name" src`) and give areas their own prefixes (`.sv-` store, `.fr-` friends, `.pf-` profile, `.mg-` management, `.gm-` menus, `.sx-`/`.cat` settings, `.osk-` keyboard).
- **Fonts** (Michroma, Inter) are local in `src/fonts/` (`@font-face` in `css/base.css`, license in `src/fonts/LICENSE.md`). Iris loads nothing from Google.
- **Content Security Policy** (`<meta>` in `index.html`): only own scripts (no `eval`, no inline scripts), images and videos from `https:`/`file:`/`data:`, no network connections from the window. Whoever needs new external sources must allow them there explicitly.
- Colors and themes via CSS variables (`--accent`, `--cyan`, `--card`, `--ink` …) in `:root`, Iris is always dark: the base values are the theme "Legacy"; other themes set `data-theme`. The greens of Reactor are written as `hsl(calc(<hue> + var(--rx-turn, 0)) …)` so its accent color (`S.rxAccent`) turns all of them; write new ones the same way.
- **Theme "Reactor"** (`css/reactor.css`, `data-theme='reactor'`): own dark look (blue by default) with a floor grid and a wireframe sphere (`.rx-bg` in `index.html`). Its menu sounds are deeper (`ui-sounds.js`) and it has its own calm menu music, `sounds/menu-reactor.wav` (`sound.js`); the startup animation "Reactor" (setting `boot` 0, `sounds/boot-reactor.wav`) is chosen separately. Theme and startup animation both default to Reactor. The button hints A/B/X/Y are colored there: `pad-buttons.js` marks them with `data-pad`; a new hint class must be added to its selector and to the one in `css/glass.css`. It brings its own accent colors (`Iris.app.accent()` in `app.js`) instead of the setting "Accent color". The theme names by index are in `app.js` (`THEMES`) and `overlay.js`.
- **Font sizes and radii** come from variables in `css/base.css`: scale `--fs-2xs` 12 · `--fs-xs` 15 · `--fs-s` 17 · `--fs-m` 19 · `--fs-l` 22 · `--fs-xl` 26 · `--fs-2xl` 30 · `--fs-3xl` 38 · `--fs-4xl` 48 px, radii `--r-xs` 4 · `--r-s` 12 · `--r-m` 20 · `--r-l` 28 · `--r-xl` 36 · `--r-pill` 999 px. New styles take a step from these. Titles of 52 px and more are tuned individually and are in the code directly. Other radii (e.g. 15 px) are mostly half the height of an element (circle/pill) and therefore stay fixed values.
- **Font roles:** Michroma for page titles, section headings, numbers, the logo and the large game title on Home; names (games, people, songs), navigation and body text in Inter.
- **Button hints** are at the bottom right (at the end of the page), 19 px text, 30 px buttons.
- Focus highlighting for everything selectable is in the selector list `FOCSEL` (`input.js`) and the identical one in `css/anim.css`. New selectable elements must be added there so that they "spring up".
- Gaps around the selected carousel/grid element come from the CSS property `translate` of the neighbors (does not collide with `transform`/animations).
- **Focus glow: never cut it off.** The selected state (`.on`/`.foc`, shared look in `css/glass.css`) has a ring, a soft glow (`0 0 34px 6px`) and a drop shadow, and it scales the element up. A container that clips (`overflow` other than `visible`, also `auto`/`scroll`) cuts that light off at its inner edge. Rules (section "Do not cut off the glow" in `css/glass.css`):
  - A clipping container keeps `padding: var(--glow-room)` (52 px) on every side a selectable child can reach, plus a negative margin of the same size so the layout does not move (see `.gridwrap`, `.sv-view`, `.rc-grid`, `.ap-grid`, `.dc-list`).
  - Paged grids hide rows outside the page with a class (`.off`: `opacity:0; pointer-events:none`), not with the clip, so the grid can keep the padding (`.lg.off`, `.rc-g.off`, `.ap-g.off`).
  - Things positioned against a `.sv-view` (bars, hints) use `var(--glow-room)` as offset, not a fixed number, and a `.sv-view` gets no inline margin (use a class such as `.pf-view`).
  - The screenshot test checks this in every scene (below). A cut glow fails the run.

---

## 8. Phone remote: protocol

Server: `companion.js` (Node `http`, no extra packages). Default port 47800, otherwise a random free port. Listens on `0.0.0.0`.

### Pairing

1. The window calls `remote_open` → `companion.start()` creates a one-time password (16 random bytes, valid for **10 minutes**, only its hash is kept) and returns the addresses `http://<IP>:<port>/?pair=<password>`.
2. `main.js` turns that into an image with `qrcode`, the window shows it.
3. The phone opens the address: if the password matches, a random device ID is created, its SHA-256 is saved in `remote-devices.json` and sent to the phone via `Set-Cookie: iris_dev=<ID>; HttpOnly; SameSite=Lax; Max-Age=1 year` (302 to `/`). The old cookie `irius_dev` (phones paired before the rename) is still accepted (`authed` in `companion.js`), new pairings get `iris_dev`.
4. The password is used up with that.

`SameSite=Lax` is intentional: `Strict` prevents sending the cookie when the link is opened from another app (QR scanner).

### Routes

| Method | Path | Answer |
|---|---|---|
| GET | `/` | Phone page (`remote.html`), without pairing the hint page |
| GET | `/events` | Server-sent events: `event: state` with `{ osk: { open, value, placeholder, type }, look: { theme, rxAccent } }` (also sent again when the settings change) |
| GET | `/api/library` | `{ installed:[{id,name,store,mins,last}], owned:[{appid,name,mins}], loggedIn }` |
| GET | `/api/stats` | `{ cpu, cpuName, cores, ramUsed, ramTotal, gpu|null, uptime }` |
| GET | `/api/procs` | `{ procs:[{name,count,mb,locked}] }` |
| POST | `/api/cmd` | Command (table below) |
| POST | `/api/kill` | `{ name }` → `{ ok, left?, error? }` |
| GET | `/api/game` | `{ running, name }` |
| GET | `/api/settings` | `{ settings }` (copy of the UI settings that the UI reports via `remote_settings`) |
| GET/POST | `/api/discord` | GET: `{ state, guilds }`; POST `{ cmd: connect/mute/deafen/join/leave/volume/usermute, ... }` → `{ state }` |
| GET | `/api/discord/channels?guild=ID` | Voice channels of a server |
| GET | `/api/art?id=…` | Cover of a game for the library list |
| GET | `/icon.png` | Icon of the page |

### Commands (`POST /api/cmd`, JSON)

| `t` | Fields | Effect |
|---|---|---|
| `setting` | `k` ∈ theme/accent/rxAccent/clock/boot/sound/vol/music/overlay/overlayPause/pauseAway/guideStyle, `v` (index of the choice, with an upper limit per key in `SETTINGS`) | Change a setting → `remote-setting` |
| `closegame` | | Quit the running game |
| `launch` | `id` | Start a game → `remote-launch` |
| `install` | `appid` | `steam://install/<id>` |
| `text` | `value` (≤ 500 characters) | Text into the open field → `remote-text` |
| `textdone` | `ok` | Confirm/cancel the input → `remote-text-done` |

Restart and shutdown are **deliberately not** phone commands. A button remote (D-pad, Guide) no longer exists.

### Protections in the server

- Every request: `Host` must be an IP or `localhost` (DNS rebinding).
- Everything except the hint page needs a valid device cookie (otherwise 401).
- POST: `Origin` must be empty or equal to the own host.
- Request body max. 4 KB; commands only from a fixed list.
- `kill`: the list is read fresh when ending; protected names (system processes, Explorer, Iris itself) are refused. The check happens in the server (`sysinfo.js`), not only in the phone window.
- The server is stopped when the application quits.

---

## 9. Recipes: typical extensions

### Detecting a new store (e.g. EA app)

1. Write a function `scanXyz()` in `scanner.js` that returns a list in the game format from section 3. Important: a unique `id` with its own prefix, set `dir` (process tree!), either `uri` or `exe`.
2. Add it to the list `providers` in `scanner.js`: `{ id: 'xyz', api: 1, kinds: ['library'], scan: scanXyz }`. `scanLibrary()` catches errors (section 3, "Providers and modules").
3. If the start goes through a protocol: add the protocol to the allow list in `launch_game` (section 4).
4. Extend the user guide (`docs/GUIDE.md`, table under "Automatic detection").

### New setting

The settings are in `src/settings.js`. `cats()` returns the categories with their rows and is recomputed on every draw (dynamic values such as sign-in or counts are directly in it). There are four row kinds: `choice` (saved value `S[k]`, `o` = options), `action` (`b` = buttons, `danger[j]` colors a button red, `confirm: true` requires A twice, `off: true` locks the action with `offMsg`), `info` (display only, `v` = value, skipped when navigating) and `head` (subheading within a category, e.g. *General*, *itch.io*, *Altstore* under Stores). Actions are carried out in `run()` via `switch (r.k)`. Things the main process provides (`hidden_count`, `remote_status`, `app_info`) are fetched by `refresh()` into the cache `ST` when the page opens.

For a **saved value**:

1. Add the default value to `DEF` in `app.js` (settings of a module: in the module itself, section 7) and a `choice` row `{ k, t: 'choice', l, d, o: [...] }` in `cats()` (`settings.js`).
   If the phone should be able to change it: add the key with its highest index to `SETTINGS` (`companion.js`) and a row in `remote.html`.
2. Implement the effect in `apply()` (reads `S[k]`).
3. For an **action**, create an `action` row instead and add its case in `run()`. If it needs the main process, create an IPC command for it.

Controls (`act()` in `settings.js`): `zone` is `cats` (category list) or `rows` (rows). Left on the first value of a row leads back to the categories. The classes `.sx`, `.sx-cats`, `.cat`, `.sx-pane`, `.row`, `.rl`, `.rv`, `.opt.act` are in `css/settings.css`. The class for display rows (`t: 'info'`) is `.row.ro`, **not** `.info`: that one belongs to the info line of the library.

### New area/view

Add an entry in the navigation (`index.html`), adjust `Iris.app.go(view)` and the mapping in `act()` (`app.js`), write a build function, add the focus selectors. For areas with their own input behavior, look at `irisViews.owns()` as a model. Give the view a scene with a `walk` in `tools/shot.js` (`npm test` fails without it) and keep the rules for the focus glow (section 7, "Look").

### New window/menu above everything

Overlay element (reuse the `#gmenu` style), an own input layer with a priority above the ones below it; on close remove the element and reset the state. Model: power menu (`openPower`, `powerAct`, `closePower` in `electron-bridge.js`).

### New IPC command

1. In the matching `ipc-*.js` (or a new one, then register it in `main.js` and add it to `package.json` → `build.files`): `handle('my_command', async a => { … return {…}; })`.
2. In the window: `irisNative.invoke('my_command', {…}).then(r => { if (r && r.error) … })`.
3. System access only in the main process; check inputs (types, lengths, allow lists).

### New phone command

1. Add a case in `companion.js → command()` (check inputs, extend the list of constants).
2. In the window `listen('remote-…', …)` (in `electron-bridge.js`).
3. In `remote.html` a button and `send({t:'…'})`.
4. Only run it directly in the server (instead of via the window) if the result must go back to the phone (like `/api/kill`).

---
## 10. Conventions

- **Language:** comments, documentation and commit messages in English; visible texts in the UI also in **English** (as on a console).
- **Main process style:** modern JavaScript (`const`/`let`, arrow functions, `async/await`). **UI:** older style (`var`, function expressions), to keep browser errors low. In new files follow the style of the surroundings.
- **Errors:** in the main process `try/catch` with `log(...)`; commands via `guard`. In the window check `r.error` and report it via `toast()`. Never fail silently.
- **Logging:** write everything to `launch.log` that would be missing later when debugging (command + important parameters + result). No passwords, tokens or paths with private data.
- **Network:** always query with `fetchT` from `net.js` (time limit), never with a bare `fetch`. Otherwise the UI hangs at "Loading…" when an answer does not come.
- **Security:** input from the window and from the network is **untrusted**. Check addresses, process names, paths and lengths; allow lists instead of deny lists.
- **Windows-specific code:** always check `process.platform === 'win32'` and have a harmless fallback on Linux (empty list instead of an error).
- **Files:** one file = one job. New main process files must be listed in `package.json → build.files`, otherwise they are missing from the installer.

---

## 11. Testing and debugging

Six commands, all without network and without Steam:

| Command | What it checks |
|---|---|
| `npm test` | Automated tests (`test/*.test.js`, built-in test runner `node:test`, no extra packages) |
| `npm run lint` | ESLint with `no-undef` and others: finds misspelled or forgotten names |
| `npm run format` / `npm run format:check` | Prettier: uniform style of all `.js` files (settings in `.prettierrc.json`); `format` writes, `format:check` only reports |
| `npm run shot` | Screenshot test of the UI with test data and the glow check (below); same as `node_modules/.bin/electron tools/shot.js` |
| `npm run check` | All of the above that runs anywhere: tests, lint, prettier, screenshot test |
| `npm run channels` | Comparison of the IPC channels (Windows only): starts Iris briefly with a throwaway data folder, compares the registered channels with `tools/channels.txt` and reports UI commands without a handler. After an intended change: `node tools/channels.js --update` |

**Before every commit:** `npm run format`, then `npm run check`; when moving IPC commands also `npm run channels`.

### Automated tests (`test/`)

The pure, well-separable parts are checked; the files are named after their target:

- `processes.test.js`: `parseProcessList`, `closure` (system processes, Iris and its children stay untouched, `keep`), `pidsByPath`.
- `library.test.js`: saving, `games.json.bak`, broken files, `cleanFit`, `customId`.
- `pb.test.js`: the protobuf kit of the Steam remote control (`pbVarint`, `pbParse`, 64-bit values, broken input).
- `userdata.test.js`: taking over the old data folder (copy, overwrite nothing, fallback on errors).
- `scanner.test.js`: installation state from the `appmanifest` (`steamInstallState`).
- `game-hold.test.js`: when the game stays paused while the player is in Iris.
- `programs.test.js`: `splitArgs`, `isLikely`, `isKnown`, `parseDesktop`, `bestExe`.
- `steam.test.js`: `persona` (game ID `"0"`), `nameGames`, `startPresence`. Access comes from `steam._test`; timers are stopped with `t.mock.timers`.
- `guide-suspend.test.js`: **real processes (Windows only, about 25 s):** the helper process freezes a test process and resumes it (also with a double `suspend`; system PIDs ≤ 4 are ignored) and resumes it by itself when "Iris" disappears.
- `overlay-window.test.js`: the overlay window against a window stand-in (create, show, focus via the helper process, send only after loading, close, refocus). The behavior with real games was checked by hand.
- `discord.test.js`: **against a fake Discord server** (socket mock): frames, socket addresses, sign-in (first time and with a saved/expired token), voice state (speaking, joining/leaving, channel change), all commands, errors (Discord off, declined, command errors), PING/PONG, encryption. Real Discord was checked by hand.
- `discord.test.js` also checks the links and `where()` (cache, no requests without links).
- `steam-remote.test.js`: `installApp`/`appCommand` against a fake Steam client (choosing the own PC, refusal, pause/resume, Steam not running). Real Steam was checked by hand.
- `companion.test.js`: **phone server against a real server started briefly**: pairing, one-time password, cookie, Host/Origin check, size limit, command list, protected programs, forgetting. Without a network adapter these tests are skipped.
- `store-artwork-sysinfo.test.js`: `clean`, `setLocale`, cover cache, protection of important processes.
- `artwork-fallback.test.js`: fallback covers (e.g. itch.io) first, or only when SteamGridDB has nothing.
- `steam-updates.test.js`: pending updates from `appmanifest` files, live values.
- `helper-requests.test.js`, `popup-guard.test.js`: real Rust helper (process list, Steam flag, windows; popup guard) once built, skipped otherwise.
- `elevate.test.js`: real `iris-elevate.exe`, **always with `IRIS_ELEVATE_NO_UAC=1`** (section 5, "Admin rights").
- `admin.test.js`: "Run as administrator" (`reg.exe` and UAC replaced).
- `shortcuts.test.js`: launch parameters from shortcuts.
- `repack.test.js`: unpacking, silent install/uninstall (`tar.exe` and admin rights replaced), scripts in `helper/ps`.
- `torbox.test.js`, `dl.test.js`, `linkcheck.test.js`: TorBox flow, resume/retry/space, address check (network and name resolution replaced).
- `scrapers.test.js`, `altart.test.js`: loading and checking scrapers (errors and time limits stay with the one scraper); Altstore covers.
- `itch.test.js`, `recomps.test.js`, `apps.test.js`: itch.io (feeds, upload choice, install), Recomps (catalog, "Easy Setup", download address) and Iris Apps (what the catalog may name, install and remove with a fake installer).
- `spotify.test.js`: PKCE, token refresh, player, control, game start (network and server replaced).
- `files.test.js`: file manager (never overwrite, cancel, recycle bin, protected folders).
- `browser.test.js`: Iris browser (file names, Steam links, protection rules, downloads, direction choice).
- `glow-coverage.test.js`: every view has a scene in the screenshot test (section "Screenshot test", "Glow check"): every tab of the top bar (`NAV` in `app.js`), every view in `K.views` and every store need a scene with a `walk`; every panel that opens over the page (`window.irisX = { open: … }`) needs a scene that opens it. It reads `SCENES` from `tools/shot.js`, which runs without Electron for that.
- `build-files.test.js`: every file the main process loads is listed in `package.json → build.files` (otherwise it is missing from the installer); every relative `require` in the main process (also in the middle of a function and in `main/modules/`) hits an existing file.

New pure functions get a test; bugs that come up are first captured as a test. To make something testable, functions are rather put into small files (`pb.js`, `userdata.js`) or made accessible via a `_test` object (`steam._test`, `sysinfo._test`) instead of duplicating them.

**Not checked automatically** (needs real Steam, real Windows or real games): `ClientComm` itself (sign-in, install, pause, uninstall), the popup guard, actually ending processes, the Guide button. These parts are checked by hand; for that there is the log (`launch.log`) and the section "On the real PC".

### Lint (`eslint.config.js`)

The UI consists of several script files without a build step. A misspelled name would only show up at runtime. `no-undef` catches that. Nobody maintains the list of global names by hand: `eslint.config.js` reads it from the code (everything declared at the top level of a file in `src/` (including subfolders like `src/modules/`) or provided via `window.x = …`; `irisNative` comes from `preload.js`). Since the namespace (section 7) these are only `Iris` and the `window.irisXxx`; a forgotten import (`var { … } = Iris.app`) therefore shows up right away. Lint cannot check whether a property under `Iris.*` really exists (`Iris.app.tost` would not be an error); that is what the screenshot test is for.

### Screenshot test of the UI (`tools/shot.js`)

Renders the real UI with test data (embedded images, no network, animations off) in an invisible Electron window and saves one image per scene (Home, Library, Store, Friends, Profile, Settings, menus, keyboard …):

```
node_modules/.bin/electron tools/shot.js --baseline     # save the reference (before the rework)
node_modules/.bin/electron tools/shot.js --compare      # compare afterwards: difference in percent per scene
node_modules/.bin/electron tools/shot.js --only store   # only one scene; images in tools/out/
```

`--compare` ends with exit code 1 if a scene differs by more than 0.05 % or the window's console reports an error (e.g. a violated Content Security Policy). The clock at the top right is excluded. Images and reference are in `tools/out/` and `tools/baseline/` and are not checked in (create them locally). New views get a scene in the list `SCENES`, their test data is in `DATA`. Every run has a fresh session (localStorage only in memory).

**Glow check** (`tools/glow-check.js`): in every scene each visible, uncovered element is selected once on trial (classes `on` and `foc`). From its outer `box-shadow` (spread plus the visible part of the blur) and its scale follows the area its light covers; if that reaches past the inner edge of a clipping parent or the window, the run prints `GLOW CUT OFF` with element, container, side and pixels and fails, with or without `--compare`. A scene with `walk: { rows, cols }` also moves through the view with the controller (right and left along each row, then down) and checks what is selected after every move; this finds cuts that only appear after scrolling (paged grids, rows that move). Every view with selectable elements needs a scene with a `walk`; `test/glow-coverage.test.js` (part of `npm test`) fails for a view, store or panel without one; run `npm run shot` (or `npm run check`) after every change to the UI. Scenes so far include Home, Library, Store, Steam Store, Altstore, itch.io, Recomps, Iris Apps, Friends, Profile, Media, Settings, game search, Files, Browser, Discord and the menus.

### More testing notes

- **UI without Electron:** `src/index.html` can also be opened directly in a browser; `electron-bridge.js` and `manager.js` then idle (`window.irisNative` is missing). For everything with data `tools/shot.js` is the better way, because it feeds the real UI with test data (`tools/shot-preload.js` replaces the bridge, `__fire('power')` triggers events of the main process, also with data like `__fire('spotify-state', {…})`).
- **Phone server:** checked automatically (`test/companion.test.js`). By hand, only the path via a real phone remains.
- **New bug:** first capture it as a test or as a scene, then fix it.

### On the real PC
- Start with `npm start` in the terminal; errors of the main process appear there.
- `launch.log` (see section 3) shows the flow of game start, process tree, Steam, phone.
- Developer tools: the menu bar and with it F12/Ctrl+Shift+I are removed on purpose. If needed, temporarily add `win.webContents.openDevTools({ mode: 'detach' })` in `createWindow()` (do not check it in).
- For the process tree, the `close_game` lines in the log help (`watchPids`, `tracked`, `found …`).

### Typical pitfalls
- After changes in `main/` (`main.js` and co.) **restart Iris completely**.
- The Guide button needs an XInput controller and a disabled Windows Game Bar.
- If the phone page is not reloaded after a server change, old scripts keep running in the phone's browser.

---

## 12. Workflow: Git, backup, release

```
git add .
git commit -m "short description of the change"
```

- **Before larger reworks** make a commit (and if needed a ZIP backup in `backup\`).
- Small, self-contained commits; the description says **what and why**.
- `.gitignore` excludes `node_modules`, `backup`, `dist`, ZIPs and logs.
- Get an earlier state of a file: `git log --oneline`, then `git checkout <hash> -- file.js`.
- Build the installer: `npm run build` (NSIS on Windows, AppImage on Linux). New files in `main/` and `src/` are included automatically.

---

## 13. Known debts and ideas

State after the splits (quick wins, lint/tests, CSS out of JS, `popup-guard.js`, `installs.js`, `processes.js`, `util.js`/`sound.js`/`boot.js`, `steam-remote.js`, `steam-*.js`). By urgency:

1. **Global names of the UI:** `src/app.js` is split (December 2026: `home.js`, `library-view.js`, `input.js`, `glass-pill.js`, `morph.js`, `sgdb-key.js`; `app.js` still has about 440 lines). The shared names live under `Iris.*` since December 2026 (section 7). Open: move the remaining interfaces `window.irisXxx` (about 35) under `Iris` as well; `renderSettings` still has no prefix. Always "move, do not rewrite" and secure it with lint, tests and the screenshot test.
2. **`main.js` is split** (December 2026: about 550 lines; game start in `launcher.js`, IPC commands by area in `ipc-*.js`). What remains is the window, Guide/overlay and power. The building blocks still depend on each other (`ipc-downloads.js` needs the downloader modules and `recompInstaller`, `launcher.js` the Recomp launch arguments); `main.js` passes them on in the right order.
3. **PowerShell is started several times:** the Guide button now runs via the Rust helper (`helper/`); so do the process list, the Steam flag, the game window (`gameWindow`) and the popup guard, without a PowerShell fallback; no PowerShell keeps running anymore. Still via PowerShell (rarely, one short call each): ending in stages 1 and 2 (`forceKill`: `Stop-Process`, CIM `Terminate`), `storePackage` (Xbox package name) and `shellStart` (starting games with "Run as administrator" via ShellExecute). Admin tasks run via `iris-elevate.exe` (section "Admin rights"). Next step: sign the exe.
4. **The popup guard cannot be turned off.** A setting for it is still missing.
5. **Style:** all `.js` files are formatted with Prettier (December 2026, `npm run format`). In content the difference remains: main process modern, UI mostly `var`/ES5 (now inside the wrappers; a switch to `let`/`const` would be possible, but has not been done).
6. **Fixed numbers:** the time limits of the main process (watching, quitting, Rust helper, Guide button, log size) are in `limits.js` (December 2026). Still scattered: animation times and spacing of the UI (`src/`, partly matching CSS values) and the ports of the modules (`companion.js`, `spotify.js`).
7. **Styles:** `styles.css` is split (December 2026, `src/css/base.css` … `tweaks.css`). Individual files like `css/home.css` (about 440 lines) could be split further.
8. **Not checked automatically:** real `ClientComm`, actually ending processes, the popup guard, the Guide button, the boot animation and sounds for real. They were checked by hand on the real PC (December 2026), but no test notices when something about them changes.
9. **The Steam remote control relies on an undocumented service** (`ClientComm`) and the private `client._send` of `steam-user`. If Valve changes something or `steam-user` updates, the direct path falls back to the Steam dialog (check the log).
10. **Steam start without the popup** is only solved by hiding (a brief flash is possible). Cleaner would be to suppress the window when it is created; that would only be possible through a change in Steam itself.
11. **`npm run build`** (installer) works after the splits (checked December 2026). `build.files` takes `main/` and `src/` completely; `test/build-files.test.js` reports files of the main process outside of them.
12. **Discord is only tested automatically against a fake server**, with real Discord by hand (December 2026). If Discord reports a permission error (e.g. for `rpc.voice.*`), the overlay only shows its text.
13. **Overlay over the game:** only checked automatically with a window stand-in and a smoke test, with real games by hand (December 2026). The entries of the power menu exist twice (`electron-bridge.js` and `overlay.js`).

Functional ideas that are still missing: notifications, system quick menu (including sleep), detail page for installed games, kiosk mode/autostart, friend list on the phone, controller operation for Steam's install dialog (the fallback when the direct path fails), starting Steam itself when needed if it is not running.
