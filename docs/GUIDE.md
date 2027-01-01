# Iris – User guide

Everything about using Iris: controls, the areas, how games are found, started and quit, Steam, the phone, settings and troubleshooting. Back to the [README](../README.md) · for developers: [DEVELOPMENT.md](DEVELOPMENT.md).

## Contents

1. [Getting started and requirements](#1-getting-started-and-requirements)
2. [Controls](#2-controls)
3. [The areas](#3-the-areas)
4. [Finding and starting games](#4-finding-and-starting-games)
5. [The Guide button](#5-the-guide-button)
6. [Quitting a game (process tree)](#6-quitting-a-game-process-tree)
7. [Power menu](#7-power-menu)
8. [On-screen keyboard](#8-on-screen-keyboard)
9. [Steam integration](#9-steam-integration)
10. [Phone access (PhoneLink)](#10-phone-access-phonelink)
11. [Covers and banners](#11-covers-and-banners)
12. [Settings](#12-settings)
13. [Where is the data?](#13-where-is-the-data)
14. [Project structure](#14-project-structure)
15. [Logs and troubleshooting](#15-logs-and-troubleshooting)
16. [Known limits](#16-known-limits)
17. [Building and distributing](#17-building-and-distributing)

---

## 1. Getting started and requirements

The easiest way is the installer from the [Releases](https://github.com/insanic9yu/iris/releases) page; how to install and update is in the [README](../README.md#install). It needs nothing else.

To run Iris from the source code instead:

```
cd <project folder>\Iris
npm install      # only the first time or when package.json changes
npm start
```

- Node.js and npm must be installed.
- Dependencies: `steam-user`, `steam-session` (Steam sign-in), `qrcode` (QR codes), `@ghostery/adblocker-electron` (ad blocker in the Iris browser), dev: `electron`, `electron-builder`, `eslint`, `globals`, `prettier`.
- For the Rust helpers (`helper/`): Rust with `cargo`. `build.bat` does everything in one go (npm install, build the helpers, tests, installer; `build.bat notest` skips the tests).
- Checks: `npm test` (automated tests), `npm run lint` (finds typos in names), `npm run format` (consistent style via Prettier) and `node_modules/.bin/electron tools/shot.js` (screenshot test of the UI, see the [developer docs](DEVELOPMENT.md#11-testing-and-debugging)).
- After changes to files in the `main/` folder, Iris must be **fully quit and restarted**. Changes in the `src/` folder also take effect after reloading the window.
- Only one instance runs. A second start brings the existing window to the front.
- Iris runs mainly on **Windows**. Parts (game detection for Epic, GOG, Ubisoft, Xbox, process tree, shutdown) are Windows-specific; on Linux, Steam detection and the basic features work.

### Guided setup

On the very first start Iris opens a guided setup; closing Iris in the middle brings it back on the next start. **Settings → System → Setup → Run again** opens it any time. People who already use Iris are not interrupted.

On the left is one thing at a time, on the right the sphere with a point for every step. Everything works with the controller: **A** selects, **Y** skips a step, **B** goes back; left/right changes a choice. Mouse and keyboard work too.

| Step | What happens |
|---|---|
| Welcome | Color and clock format; a note that the setup is strongly recommended (**Skip setup** still works) |
| Phone | QR code for [PhoneLink](#10-phone-access-phonelink); long keys can then be pasted on the phone |
| Games | What was found, by store; search for programs or add one by hand |
| Steam | Sign in with the QR code of the Steam app |
| Covers | Your free SteamGridDB key, with a QR code to the page that has it |
| Extras | Spotify, Discord and itch.io, each one instruction at a time |
| Done | The buttons worth knowing |

Discord asks in its own app whether Iris may access it, and Windows may ask about the network when PhoneLink starts; these two can need a mouse click.

---

## 2. Controls

Everything in the UI runs through the same actions: **Up / Down / Left / Right, A, B, X, Y, LB, RB**. It does not matter where they come from.

| Action | Controller | Keyboard | Phone |
|---|---|---|---|
| Direction | D-pad / stick | Arrow keys | D-pad (holding repeats) |
| A (confirm) | A | Enter | A |
| B (back) | B | Escape / Backspace | B |
| X | X | X | X |
| Y | Y | Y | Y |
| LB / RB | Shoulder buttons | Q / E (or Page Up/Down) | LB / RB |
| Friends list | View | F | – |
| Guide | Guide/Xbox button | Ctrl+Alt+G | Guide |
| Power menu | Hold Guide | Ctrl+Alt+P | Power menu |

The button legend (A/X/Y/B) at the bottom of the screen is hidden; the most important buttons are shown in the windows and menus themselves, and this table applies in every area.

**Mouse pointer:** It is hidden in Iris while you use a controller or keyboard. If you move the mouse, it appears and disappears again after 2.5 seconds of rest. Outside Iris (in a game, on the desktop) nothing changes.

**Menu bar:** There deliberately is none (File/Edit/View). The window is pure full screen.

---

## 3. The areas

At the top in the navigation: **Home, Stores, Spotify, Browser, Settings.** The library has no tab: you open it from Home with the tile **All games**. Friends are reached from the profile (**RT**). The **profile** is opened by the **avatar** at the top right (click it, or **RB** after *Settings*; the avatar then glows). Stores only contains game stores.

### Home
Carousel with your games. The selected game stands large in the foreground, with title, store, play time and "last played". The game's banner forms the background, the accent color adapts to the cover. A starts the game. **X** marks the game as a **favorite** (star on the card); the switches *Recent* / *Favorites* toggle between recently played games and your favorites. The last card, **All games**, opens the library; **Left** on the first card jumps straight to it.

### Library
Opened with **All games** on Home (or **Library** in the guide menu without a game); **B** leads back to Home. Built like Recomps: tabs at the top, below them an **info line** for the selected game (title, source, play time, last played, position) and the grid with **portrait covers**, title, source and play time (eight per row, two rows visible; the rows scroll along). Button hints are at the bottom right.
- **Tabs:** *All*, *Favorites*, *Recently played*, *Apps*; **LT / RT** switches. After them **Search**. *Apps* shows only the apps installed through Iris Apps; at its end the tile **Get more apps** opens Iris Apps in the Stores tab. Apps also appear under *All* and *Recently played*, like games. So the library shows what is playable on the PC. **Up** from the top row jumps to the tabs.
- **A** starts (or installs), **X** sets or removes the **favorite** (star), **Y** opens the game's **options** (edit, hide, sort A–Z / Most played, **Show games from…** as a store filter, **Not installed Steam games**, for Steam games control downloads and uninstall), **B** back (or clear the search, filter or *Not installed*). The `/` key opens the search.
- **Not installed:** your Steam games that you own but have not installed yet. You find them in the library via **Y → Not installed Steam games** (while the view is open, a tab *Not installed* is shown at the top) and under **Stores → Steam → My games**. **A** starts the download **directly in Steam, without a dialog**. The game appears in the normal library right away and shows the progress in the hexagon on the card (… → percent, ❚❚ when paused). It can only be started once the download is done. Iris then reports "… is installed".
  - Requirement: Steam runs on the PC and is signed in, and you are signed in to Steam in Iris (*Profile*). Otherwise Steam's install dialog opens as before; it cannot be used with the controller.

#### Controlling downloads and uninstalling games (Steam)
Y (options) on a Steam game:
- **While it downloads:** *Pause download* / *Resume download* and *Cancel download* (removes the started download, press A twice).
- **When it is installed:** *Uninstall game* (deletes the game files from the PC, press A twice). While Steam works, the card shows "…"; afterwards the game is back among the not installed ones.
- Epic, GOG and other stores are not affected.

### Recomps (`main/modules/recomps/`, `src/modules/recomps/`)
Native PC versions of console games (recomps, decomps, ports) directly in Iris: list, install, update, start. **Stores → Recomps**.
- **Catalog:** `https://recomplauncher.com/pc-catalog.json` (the stripped-down `pc-catalog-web.json` is no good for installing; not an officially documented API, so it is read defensively: fields are checked, `catalogVersion` is compared). Iris asks at most once per hour (**Y → Refresh** right away) and stores it as `recomps-catalog.json`; without a network the stored state applies. The source is shown on the page and in every detail view.
- **Only "Easy Setup":** a launch .exe, Windows download as .zip, no setup/script (a preparation step only from a `launcher` recipe, see below), at most one file or folder as your own copy, no multiple discs/keys/BIOS. Iris reads the launch data from the catalog's `boot` field, or else from its `launcher` recipe (start program, arguments, which file or folder you bring; not recipes with environment variables). State of the catalog on 2026-12-05: 577 of 2391 games. The filter is `easyReason()` in `recomps.js` (it says for every game why it is left out).
- **Preparation step:** some games are first built from your copy by a program that comes with the download. After installing, pick your copy and choose **Prepare the game** (press A twice). Iris runs that program once, only an `.exe` inside the game folder, without a shell and without admin rights; options the project switches on by default are passed along, except ones with their own license, for one graphics card or loading from archive.org. It can take a long time and may download build tools. **Cancel** ends it; the game appears in the library when it is done. This runs third-party code, like starting the game itself.
- **Controller:** the catalog names controller support for many games. Games without that note are still listed, marked **No controller info** (they may need a keyboard or mouse).
- **Grid** with covers (title = original game, below it the project name), tabs *All*, *Installed*, *Console* (A opens the list of all platforms with a count; also under Y) and *Search* (LT/RT). **A** opens the detail page: what you need to bring, project, author, license, **Install** / **Play** / **Update to …**, choose your own file, game folder, **Uninstall**, project page on GitHub.
- **Installing:** directly from the project's GitHub release (`files.windows.name`, otherwise the pattern from `assets.windows` with version or tag; direct release links, no API limit). Space is checked beforehand, the download can be canceled and resumes after errors, the **SHA-256** from the catalog is checked. It is unpacked into a temp folder (`C:\Games\Recomps\.iris-<id>`, ASCII because of `tar.exe`), checked (nothing outside, no links) and moved to **`C:\Games\Recomps\<game>`**. **Update** copies the new files over the old install: saves and settings in the game folder stay. State per game in `recomps.json`. Progress also in the Downloads row.
- **Your copy of the game:** Iris never downloads ROMs or games. `how: self`: the game asks in its own menu (hint on the detail page). `how: flag`: choose a file, Iris appends e.g. `--rom <file>` at launch. `how: folder`: Iris puts the file (hard link, otherwise a copy) under the expected name into the game folder. `how: args` (launcher recipe): choose a file or folder, Iris fills it into the game's launch arguments. Where a folder is expected, open it and choose **Use this folder**. The file picker works entirely with the controller (places, drives, folders; matching extensions highlighted).
- **Uninstalling:** on the detail page (**Uninstall**) or in the library under **Y → Uninstall game**. The whole game folder is deleted, including saves inside it.
- **Starting:** installed recomps are in the library (source *Recomp*) and start like any game (play time, overlay, back to Iris). Iris does not apply settings from `boot.settings` in version 1; the games start with their own defaults.
- **Images:** from SteamGridDB (key from Settings) through the library's image chain, searched by the name of the original game; with several matches the release year from IGDB (`about.released`) decides. Without a match: cover from the catalog, otherwise a placeholder.
- The old integration with the RecompLauncher app has been removed; library entries that started via `RecompLauncher.exe` are removed by Iris on the next scan.

### Iris Apps (`main/modules/apps/`, `src/modules/apps/`)
A small, curated store of open source apps that work fully with a controller (for example YouTube or Twitch clients for the TV). **Stores → Apps → Iris Apps**, or **Library → Apps → Get more apps**.
- **Catalog:** `catalog.json` in the repository `insanic9yu/iris-apps` on GitHub. Iris asks at most once per hour (**Y → Refresh the list** right away) and stores it as `apps-catalog.json`; without a network the stored state applies. Only apps that meet the rules of that repository get in: open source, full controller support, an official Windows installer in the project's own GitHub release.
- **Page:** wide tiles in the color of each app, tabs **All, Installed** and one per category (*Video, Music, Streaming, Social, Tools*; only those with apps), **LT / RT** switches. **A** opens the detail page: **Install**, later **Open**, **Update to …** (when the catalog has a newer version), **Uninstall** (press A twice) and **Project page** (the GitHub page in the Iris browser).
- **Installing:** Iris downloads the installer from the project's GitHub release (only from there; the catalog has to name its **SHA-256**, Iris checks it), runs it **silently** with fixed arguments (NSIS: `/S`, Inno Setup: `/VERYSILENT`) and deletes it afterwards. Most apps install for the current user only, without admin rights. Apps for all users (only Inno Setup installers) ask for admin rights through Windows. Progress also in the Downloads row; downloading can be canceled.
- **In the library:** the app lands in the library with the source *App* and starts like a game (play time, recently played, guide menu, back to Iris).
- **Uninstalling:** on the detail page or in the library under **Y → Uninstall game**. Iris runs the app's own uninstaller silently and takes it out of the library.

### File manager (`files.js`, `src/files-view.js`)
Iris' own file manager for the controller, instead of Windows Explorer. It opens under **Settings → System → File manager** and wherever Iris used to open Explorer (Altstore, itch.io, recomp and browser downloads, data folder, log). Only **Settings → System → Windows Settings** still opens Windows itself.
- **A** opens a folder or file (programs only after confirmation), **B** one level up, **X** marks, **Y** actions: copy, cut, paste, rename, new folder, move to recycle bin, size. **LT/RT** page by page.
- Safety: pasting never overwrites ("(2)"); deleting goes to the **recycle bin**; Windows, program and Iris folders, drives and the user folders themselves cannot be deleted, moved or renamed. Moving to another drive deletes the source only after a complete copy; copying can be canceled and checks the free space.

### Downloads (store list)
Below the stores in **Stores** is the row **Downloads**: everything that is downloading or installing right now, from all sources in one place: Steam installs, itch.io, Altstore/TorBox (with unpacking and installing), Recomps, Iris Apps and downloads from the Iris browser. Each card shows source, name, state (size, speed, remaining time) and a progress bar. **Down** moves into the row, **A** opens the matching actions: *Pause*, *Resume*, *Cancel*, *Install again*, *Show in folder*, *Run it now* (browser setups); Steam downloads are paused in Steam itself. Finished entries stay until the restart (or *Remove from this list*). Code: `src/downloads.js`.

**Steam updates** are below in their own row **Updates** (up/down switches between stores, apps, downloads and updates): every game with a pending update, with size, estimated duration (from the last measured speed) or remaining time while downloading, and the time if Steam scheduled it itself. **A** opens *Update now* / *Pause* and *Update all*. Starting and pausing only works if you are signed in to Steam in Iris and Steam is running; otherwise Iris offers *Open Steam downloads*. Steam can still download updates on its own schedule. Code: `steam-updates.js`.

### Store / Friends / Profile
Steam areas (see [Steam integration](#9-steam-integration)): store with wishlist, friend list, own profile and sign-in.

**Stores** is a hub for all stores (`store-hub.js`): large tiles for **Steam**, **Altstore**, **itch.io** and **Recomps**, below them the row **Apps** with a wide tile for **Iris Apps** (apps are not games, so they have their own row). **A** opens the store, **B** at the start of a store leads back to the list, **B** in the list to Home. What "Stores" shows when opened is set in **Settings → Stores → Stores opens**: the last visited store (default) or always the list.

**itch.io store** (`main/modules/itch/`, `src/modules/itch/`): indie games for Windows from itch.io's public RSS feeds, tabs **Popular, Top rated, New & popular, Free, On sale, Installed, Search**. **A** opens the detail page with **Install** (for paid games only if you bought them on itch.io), **Open on itch.io**, later **Open game folder** and **Uninstall**.
- Installing needs an **itch.io API key** (itch.io → Settings → API keys; in Iris under **Settings → Stores → itch.io** or on the first install). It is stored encrypted and only goes to itch.io.
- Flow: game ID (`data.json`) → the game's uploads → a fitting Windows upload (no soundtracks/demos if the full version exists, 64 bit preferred) → download to `Downloads\Iris\itch` → unpack to `C:\Games\itch\<name>` → the game `.exe` goes into the library with the source **itch.io**. Games with their own setup are not installed by Iris (then **Open on itch.io**).
- While downloading Iris shows **speed and remaining time**; if the connection drops, Iris resumes by itself (see *Robust download* in the Altstore). If an attempt still fails, what was started stays and **Install** continues there. Iris reports too little disk space before the download.
- **Controller only** (default: on; in the store **Y → Controller only** or **Settings → Stores**): every tab only shows games for which the developer stated gamepad or Xbox controller support (itch.io filters `input-gamepad` and `input-x360`, both feeds are merged).
- Search: with a key via the itch.io API, without a key or with *Controller only* via the tag feed (e.g. "horror").
- **Covers:** installed itch.io games get the itch.io cover first in the library (banners still from SteamGridDB); **Settings → Stores → itch.io covers** reverses that (SteamGridDB first, itch.io as a fallback). Without a SteamGridDB key there is always the itch.io cover. Under **Edit game → Cover** the itch.io cover comes first in the choice (`artwork.setFallback`).
- Uninstalling deletes the game folder (only below `C:\Games\itch`) and removes the game from the library; no admin rights needed.

**Recomps** (`main/modules/recomps/`, `src/modules/recomps/`): list, install and start recomps (native PC versions of console games) directly in Iris; see the section *Recomps*.

**Iris Apps** (`main/modules/apps/`, `src/modules/apps/`): open source apps that work with a controller, installed with their official installer; see the section *Iris Apps*.

**Steam, Altstore and itch.io** are laid out like Recomps: tabs at the top, an **info line** for the selected entry and a grid of covers (eight per row, two rows), button hints at the bottom right. The description of a game is on its detail page.

**Steam store:** the info line shows price and discount, genres, rating and release date. The categories **Specials, Top sellers, New releases, Coming soon** as well as **My games**, **Wishlist** and **Search** are tabs in the top row. **My games** shows your bought, not yet installed games (**A** installs, **X** details).
- **L2 / R2** (controller triggers) switch one category back or forward directly (Specials … Coming soon, then My games and Wishlist), wherever the focus is.
- **Left/Right** picks the game; **Up** moves into the tab row (there the categories switch right away, **A** on Wishlist/Search opens them), **Down** back to the covers.
- **A** opens the detail page (screenshots, trailers), **X** adds the game to the wishlist or removes it, **Y** opens the options (refresh, sign in/out), **B** goes back or to Home.
- The description of the selected game loads shortly after selection.

**Friends** (**RT** or the *Friends* button on your profile; **B** leads back to the profile): the list on the left (*In game*, *Online*, *Offline*), on the right a **profile card** of the selected friend with avatar, status, level, game count, total play time and their favorite games as covers. The card loads the profile shortly after selection. Tabs at the top: **All**, **Online**, **Requests** and **Search**.
- **A** opens the friend's full profile, **X** sends them a **message** (typed with the on-screen keyboard; sending only, there is no receiving), **Y** opens the options, **B** back or back to *All*.
- **Up** at the start of the list moves into the tab row; **L2 / R2** switch between *All*, *Online* and *Requests*. **Search** filters the list by name.
- **Requests** shows open friend requests: **A** accepts, **X** declines.

**Friends list from anywhere:** the **View** button (the small one left of the Guide button; keyboard **F**) slides in a list of your online friends from the left, over any page in Iris: first those in a Discord voice channel, then in game, then online. **A** joins their voice channel right away (otherwise it opens their profile), **Y** has message, profile and *Link to a Discord person*, **B** or **View** closes it. Joining needs a friend linked to Discord once (see Discord). While a game runs, the button belongs to the game.

**Profile** (via the avatar at the top right; **RT** opens Friends): your profile background lies over the whole width behind the header and fades into the page, as the banner does on Home (animated Steam backgrounds play while the profile is open; the window of a friend keeps a boxed header). On it avatar, name, **status with a colored dot** (green: in game, blue: online, yellow: away, gray: offline) and level ring. Below it the key figures (games, play time with days, never played, wishlist) and large cover rows: **Most played**, **Recently played** and **Friends online** (A opens the friend's profile). The play time is a badge on the cover. The page scrolls with the selected row and fades out softly at the bottom.
- **Friend status:** Steam only sends data about your friends (who is online, what they play) if you are not "Offline" yourself. So after sign-in Iris automatically sets **the same status your account has** right now (nothing changes for your friends). If Steam runs nowhere and the account is offline, Iris goes online **invisibly**: friends keep seeing you as offline, but you see their status. If you choose *Offline* in Iris yourself, Iris shows no friend status anymore.
- **Changing the status:** **X** (or the "Change status" button in the header, or **Y → Set status…**) opens the choice **Online, Away, Busy, Invisible, Offline**. The status applies to your whole Steam account, so also to the Steam client on the PC, until something else is chosen there (or in Iris). *Invisible* shows you as offline to friends, but you still see everything.

### Altstore: downloader and install (`main/modules/altstore/`: `torbox.js`, `repack.js`)
What is special about a source (e.g. for FitGirl the setup names, the name from the folder and skipping QuickSFV) is in a recipe under `main/modules/altstore/installers/` (developer docs, "Install recipes").
Entries from the Altstore go to your TorBox account via **Send to TorBox**; the **Downloader** tab shows the progress and loads finished downloads to `Downloads\Iris`.
- **Automatically to the PC:** whatever you send to TorBox, Iris downloads by itself as soon as TorBox is done (Iris asks every 20 seconds in the background, also after a restart). Meanwhile the downloader shows *… · saves to this PC when done*.
- **Robust download** (`dl.js`, also for itch.io): if the connection drops, Iris tries again up to five times (after 2, 4, 8, 15, 30 seconds, each time with a fresh link) and **resumes where it stopped** instead of starting over. A started download also survives a restart of Iris (it then shows as *Paused*, **A** continues). Beforehand Iris checks whether enough **disk space** is free (twice the size for ZIPs, for unpacking). The downloader shows **speed and remaining time**.
- A torrent with several files (e.g. a FitGirl repack) is downloaded **file by file** into a folder (`Downloads\Iris\<name>`, `<name>.part` while downloading), not as a ZIP: TorBox only builds ZIPs while downloading, and those cannot be resumed after a pause. This way pause/resume works without starting over, and unpacking is not needed. Once everything is there, Iris automatically starts the **install**: it runs `setup.exe` **with admin rights** (Windows asks once) and the Inno Setup parameters `/SILENT /SUPPRESSMSGBOXES /NORESTART /DIR="C:\Games\<name>" /COMPONENTS=""`, so without clicking and without DirectX/VC++.
- The setup runs **invisible and silent** in the background: a small helper (`iris-elevate.exe` with embedded PowerShell + C#, `helper/ps/setup.ps1`, with the same admin rights) hides the setup's windows, mutes only its sound and reads its progress bar. The downloader then shows *Installing · 42 %*. **Y → Cancel install** aborts (the setup runs without a visible window after all).
- Afterwards the helper skips FitGirl's file check (QuickSFV), the web page and `host.cmd` as soon as the setup log reports a successful install, and creates **firewall rules** for the programs in the game folder (allow private, block public, group "Iris"). This way Windows does not ask with a dialog on the first network access, which cannot be operated with the controller. It also removes "Run as administrator" (`RUNASADMIN`), which repack setups often set for the game; if a game does need it, turn it back on in the library with **Y → Run as administrator** (`admin.js`; an entry for all users can only be changed with a UAC prompt, and if the `.exe` itself requires admin rights it cannot be turned off at all).
- Done: the game `.exe` is found and added to the library with the source **FitGirl** (store filter in the library via **Y → Show games from…**); Iris brings itself back to the front (at the end the setup opens the FitGirl page in the browser).
- Meanwhile the downloader shows *Unpacking · %*, *Installing…*, *Installed* or *Install failed: <reason>* (reason from the exit code and the setup log). **A** or **Y → Install again** starts over without unpacking again; **Y → Install with DirectX / VC++** takes both along this time. Only one install runs at a time.
- **Uninstalling:** in the library **Y → Uninstall game** (or in the downloader **Y → Uninstall game**). A helper with admin rights (one UAC prompt) starts the game's uninstaller (`unins000.exe /VERYSILENT`), waits until it is done, removes the firewall rules and leftovers in the game folder; then the game disappears from the library. Iris only deletes folders below `C:\Games`; `iris-elevate.exe` additionally refuses system folders, drives and user profiles.
- **Clearing the download folder:** **Settings → Stores → Clear downloads** shows how much is in `Downloads\Iris` and deletes ZIPs and unpacked setups (installed games stay). Not possible while something is downloading, unpacking or installing.
- DirectX (old extra files) and VC++ are only needed once per PC; after that all games can be installed without them.

### Browser (`browser.js`, `browser-preload.js`, `src/browser-view.js`)
Iris' own web browser, fully usable with the controller, e.g. to buy in the **Steam Store**. Without an open page it shows a start page with the search and your bookmarks as tiles (defaults: Steam, Spotify, FMHY; all removable, restorable via **X → Restore default bookmarks**).
- **D-pad / left stick:** jumps to the next link, button or field in that direction (focus frame in the page). If the next target is far away, the page scrolls a bit first. At the very top it continues into the bar (back, forward, reload, address, start).
- **A:** clicks (as a real mouse click). In a **text field** an input window with the on-screen keyboard opens; the text is then typed into the field and confirmed with Enter. **Select lists** appear as an Iris menu.
- **B:** one page back (on the first page: start page, there: Home) · **X:** reload · **Y:** enter an address or search term (search via DuckDuckGo) · **LT/RT:** page up/down · **right stick:** smooth scrolling.
- With the mouse everything works as usual; the focus frame then disappears until you jump with the controller again.

**Page menu (X):** *Pointer mode* (the left stick moves a mouse pointer, **A** clicks, the right stick scrolls, **B** ends it; for pages and video players that cannot be jumped to), *Add/Remove bookmark*, *Reload*, *Zoom in/out/reset* (75 to 200 %, applies to all pages), *Copy address*, *Full screen* (the page fills the screen, **B** leaves it; videos in full screen turn it on themselves), *Start page*. **Bookmarks** (up to 15, only on this PC) are tiles on the start page; there **X** on a bookmark removes it.

**Embedded areas (iframes)**, e.g. video players or maps of other websites, can be jumped to (A clicks the middle) and used with the pointer. For this Iris sends clicks through the Chromium debugger interface (`browser.js input`), because `sendInputEvent` does not arrive there. The first **A** on such an area clicks its middle (e.g. Play), a second **A** on the same area enters it: inside you jump with the D-pad as on the page; **B** or a jump over the edge leads out again. For this `browser-preload.js` also runs in embedded areas (still in the sandbox and an isolated context). If an area has nothing to jump to or does not report, A clicks its middle.

**Popup blocker:** new windows only open (in the same view) if you clicked a link yourself or the target belongs to the same website. Everything else is blocked; Iris reports that at the bottom, and **X → Open blocked popup** opens it anyway.

Web pages are isolated from Iris: their own persistent storage (sign-ins are kept), a sandbox without Node, no permissions except full screen (no camera, no microphone, no location, no notifications), only `http`/`https`. `steam://` links (e.g. "Install" in the Steam Store) go to the Steam client, other schemes are blocked. New windows (`target=_blank`, popups) open in the same browser. **Downloads** land in `Downloads\Iris`; the progress is shown in the address bar, finished `.exe`/`.msi` files can be started right away ("Run it now", Windows asks for rights if needed). **Links from Iris** (game pages from itch.io, Steam pages, recomplauncher.com) also open here instead of in the Windows default browser. With the Guide button you also reach the browser from the quick menu.

**Ad blocker:** the Ghostery ad blocker is built in (`@ghostery/adblocker-electron`, run `npm install` once after the update). It uses ready-made lists for ads and trackers (EasyList, uBlock Origin filters …), blocks requests and hides ad spaces. The lists are cached in `adblock-engine.bin` in the data folder and renewed once a week. Turn it on and off under **Settings → Browser → Ad blocker** (default: on); it also shows how much was blocked since the start. **Clear browser data** deletes the browser's cookies, sign-ins, history and cache.

Limits (stage 1): the jump navigation does not reach content in embedded foreign frames (e.g. PayPal windows, captchas); the pointer mode covers that. Only one tab. Pages with copy protection (Netflix …) do not work. Redirects from other programs (e.g. installers) still land in the Windows default browser.

### Settings
The **categories** are on the left, the settings of the selected category on the right, each with a short description.
- **Up/Down** picks the category, **Right** or **A** goes in, **B** (or **Left** on the first value of a row) back out. There **Left/Right** change the values, **A** cycles.
- **Actions** (buttons like *Search*, *Sign in*, *Forget*) are triggered with A. Dangerous actions (forget phones, quit Iris, reset settings) ask again with "Press A again".
- Display rows (for example *Status* or *Version*) are only for information and are skipped.

| Category | Content |
|---|---|
| Appearance | Theme, Accent color, Guide menu, Clock, Startup animation |
| Sound | UI sounds, UI sound volume, Menu music |
| Library & Games | Search programs, add your own program (.exe or shortcut), restore hidden games (with count) |
| Steam & Artwork | Sign in to/out of the Steam account (shows the name), set/change/remove the SteamGridDB key |
| Stores | **General:** *Stores opens* (last visited store or the store list). **itch.io:** API key, *Controller games only*, *Covers* (itch.io or SteamGridDB covers first). **Altstore:** installed scrapers (modules in the `scrapers` folder that provide the entries; contract at the top of `main/modules/altstore/scrapers.js`, example `main/modules/altstore/scrapers/fitgirl.js`), TorBox key, open the download folder (`Downloads\Iris`), *Clear downloads* |
| Browser | *Ad blocker* (with the number of blocked requests), *Clear browser data* |
| PhoneLink | Status (paired and connected phones), address, QR code to connect, forget all phones |
| Discord | Status, *Voice chat* (set up or open the overlay), *Forget Discord* |
| Spotify | Status, Redirect URI, *Spotify app* (Client ID), *Account* (sign in/out), *When a game starts*, *Now playing in the top bar*, *Forget Spotify* |
| Experimental | Menu over the game, Pause the game behind the menu, Pause the game while in Iris |
| System | Version, *Setup* (run the guided setup again), *File manager*, *Windows Settings*, data folder and log (in the file manager), restart or quit Iris, reset settings |

### Managing games
Games can be renamed, covers/banners adjusted, hidden or added (see [Covers and banners](#11-covers-and-banners) and the section on your own programs).

---

## 4. Finding and starting games

### Automatic detection (`scanner.js`)
At start and on demand Iris looks for installed games from:

| Store | How detected | How started |
|---|---|---|
| **Steam** | `appmanifest_*.acf` in all Steam libraries (incl. other drives) | `steam://rungameid/<id>` |
| **Epic** | Manifests in `ProgramData\Epic\EpicGamesLauncher\Data\Manifests` | `com.epicgames.launcher://…` |
| **GOG** | Registry `HKLM\SOFTWARE\WOW6432Node\GOG.com\Games` | directly via .exe |
| **Ubisoft Connect** | Registry `…\Ubisoft\Launcher\Installs` | `uplay://launch/<id>/0` |
| **Xbox / Game Pass** | Folder `<drive>:\XboxGames\<title>\Content` with `MicrosoftGame.config` (all drives) | via the package identity (AUMID) |

Notes:
- Games installed through **Steam** that need Ubisoft Connect (e.g. Rainbow Six Siege) start correctly via the Steam entry. Steam then starts Ubisoft Connect, which starts the game. That is how the game is built and cannot be avoided. A second Ubisoft tile for the same game is suppressed.
- Ubisoft names come from the install folder and may differ slightly from the original title. They can be renamed via "Edit game".
- The Xbox scan reads the title from `MicrosoftGame.config`; if it is not stored there in plain text, the folder name is used.
- For security reasons Iris only allows the addresses `steam://`, `uplay://` and `com.epicgames.launcher://` at launch.
- **Steam launch window:** when a game starts, Steam shows a small window ("Starting…"). Iris hides small Steam windows in the 25 seconds after the launch. A short flash may still remain. Large Steam windows (Steam itself) stay untouched.

### Adding your own programs (`programs.js`)
If something is not detected automatically, Iris can search the computer on request (Start menu shortcuts, the registry program list, typical game folders on all drives) and suggests candidates. Chosen programs land in the library as **Custom**. On Linux, `.desktop` entries are read.

### Library, names, hiding (`library.js`)
The library is: detected games + your own programs + your changes (renames, image crops, hidden games, play time). Everything is in `games.json` in the data folder. Hidden games can be restored.

### Play time
Iris measures the time a game it started is running and adds it to the play time. For Steam games, values from the Steam account are also used if you are signed in.

### Launch flow
1. A on the game: launch animation, title and progress bar.
2. Iris starts the game (depending on the store via protocol, package identity or .exe).
3. Iris remembers the folder and process names to reliably detect and quit the game later.
4. At the bottom "… is running · press Guide" appears.

---

## 5. The Guide button

The Guide/Xbox button is read **system-wide**, even when Iris is in the background (a small background process polls XInput: the Rust helper `iris-helper.exe` from the `helper/` folder; file `guide.js`). If it crashes, Iris restarts it. On Linux Iris reads the button itself from `/dev/input/js0`–`js3` (without the Rust helper).

- **Short press** (on release): Iris comes to the front and opens the game menu. The running game is minimized.
- **Without a running game** a short press opens the same guide menu (section below), with the pages of Iris (Home, Library, Stores, Spotify, Browser, Discord, Settings) in place of *Resume*, *Quit game* and *Back to Iris*. **B** or a second Guide press closes it.
- **Long press** (from 0.5 s; in the Rust helper, on Linux `GUIDE_LONG_MS` in `limits.js`): power menu. On release Iris takes the focus back if needed (otherwise the menu would be visible in the game, but without controller input).
- If Iris is already in front and focused, the press is only passed on to the UI, so the game is not minimized again.

Why so complicated? Windows normally does not allow background programs to bring themselves to the front, and without focus the browser delivers no controller input. Iris uses several tricks for this (Alt tap, thread attachment, `SetForegroundWindow`, `SwitchToThisWindow`). The Alt tap was also why the menu bar used to appear briefly. It has been removed for that reason.

Extra shortcuts: **Ctrl+Alt+G** (Guide) and **Ctrl+Alt+P** (power menu). The Windows Game Bar should be turned off so it does not catch the Guide button.

### Guide menu
After the Guide press you get the guide menu, during a game and without one. Everything happens inside it; you do not have to go back to Iris for friends, voice chat or music. It clicks like the rest of Iris, also over the game (**Settings → Sound**: *UI sounds* and their volume).

| Area | What you can do |
|---|---|
| Game | **Resume**, **Quit game** (see the next section; also **Y**), **Back to Iris** (the game keeps running) |
| Go to (without a game, in place of Game) | Open Home, Library, Stores, Spotify, Browser, the Discord window or Settings |
| Friends | Who is in a voice channel, in game or online. **A** joins a friend's Discord voice channel (friends without one: opens their entry), **Y** opens the entry with ready-made messages (**A** twice to send) |
| Voice | Who is in your Discord channel and who is talking. Left/right change a person's volume, **A** mutes them; **X** your microphone, **Y** sound; change or leave the channel. Set Discord up once under Settings → Discord |
| Music | Play/pause, next and previous track, volume, shuffle, like; **Y** browses in the Spotify tab of Iris. **X** play/pause and **LT/RT** volume also work from the other areas |
| Power | Close or restart Iris; restart or shut down the PC (**A** twice) |

**B** goes one level back, then back to the game. **Settings → Appearance → Guide menu** (also on the phone) chooses the look:

- **Side blade**: a column on the left, the game stays visible on the right. Head with the game, **Resume** and **Quit game**; **LB/RB** switch the areas, shown in a bar like the top bar of Iris.
- **Command deck** (default): everything on screen at once, in four panels (game and power, friends, voice, music). **LB/RB** change the panel, as do left/right where they do not change a value.
- **Orbit dock**: a row of round buttons at the bottom; the chosen area opens above it. Left/right or **LB/RB** choose, up or **A** goes into the area, **B** back to the buttons.

**Menu over the game (Windows, experimental):** with **Settings → Experimental → Menu over the game → On**, the guide menu and the power menu appear as a **transparent window directly over the running game**. The default is **Off**: then Guide switches into the Iris UI as before. The game stays visible behind it, is not minimized, and there is no switch into the Iris UI. The mouse pointer is hidden and moved to the bottom right corner while the menu is open (it comes back when you really move the mouse, and returns to its place on close). The guide menu is the same as above; **Resume**, **B** or the Guide button go back into the game, only **Back to Iris** and **Browse music** switch into the UI. **Guide never brings the Iris UI to the front:** short = guide menu, long = power menu, always as an overlay. If no game is running, it is the menu without a game (see above). Only if no game is running and the UI is already in front does Guide operate it as usual. **The game is paused while the menu is open** (Settings → Experimental → "Pause the game behind the menu", default **On**): games read the controller directly from Windows, even without focus, otherwise you would keep playing behind the menu. For this Iris freezes the game's processes and resumes them on close. The menu acts on A, B and Y when you **release** them, so the game does not catch the press that closes it. Some games cannot be paused (for example when anti-cheat protects them); they keep reading the controller, and `launch.log` says `could not pause`. **Online games may lose the connection** (then choose "Off", but the game then reacts to the controller). **Settings → Experimental → Pause the game while in Iris** (default **Off**) keeps the game frozen after **Back to Iris** (or after Guide when the menu over the game is off), so it does not react to the controller while you are in Iris; it goes on when you return to the game, quit it or leave Iris. If Iris quits or crashes while the game is frozen, a guard resumes it by itself (at the latest on the next start of Iris or after 10 minutes). On close Iris returns exactly to the window that was in front at the Guide press (the game), and puts its own UI aside so it does not jump in between.

Limits: it works over games **in a window or in borderless full screen** ("Borderless"). Over **exclusive full screen** (the DirectX full screen mode of some games) Windows cannot put a window on top; set such games to "Borderless" or "Windowed" in their graphics options. The menu needs the input focus so the controller drives it; games that read the controller even without focus may then react as well. If the menu cannot be operated after the Guide press, a second Guide press closes it again.

---

## 6. Quitting a game (process tree)

Many games start further processes (launchers, anti-cheat, helper programs). Closing one window is not enough. So Iris does this:

1. At launch it remembers the game folder and program names.
2. Every 3 seconds the process list is read (Windows: via the Rust helper, with path, parent process and name; Linux: `ps`). Watching and the process tree share a list that is at most 2.5 seconds old (`limits.js`).
3. Game processes are all whose program path lies in the game folder (for store games also by name), together with all their descendants. **Iris' own processes and protected system processes are excluded.**
4. When quitting, **politely first** (like Alt+F4): Iris asks the game's windows to close and waits up to 8 seconds until the processes with a window are gone. This way the game can save and end cleanly; games ended hard otherwise treat it as a crash (Call of Duty then asks about safe mode on the next start). Whatever still runs after that: `taskkill /F /T`. Leftover helper processes (crash handlers, launchers) are cleaned up by Iris in the background; "Quit game" does not wait for them.
5. **Check:** Iris looks whether everything really ended. If not, an escalation follows (`Stop-Process`, CIM `Terminate`, `process.kill`), up to four rounds. If processes with administrator rights are still running then, Windows asks once via UAC, and `iris-elevate.exe` ends them.
6. Everything is in `launch.log`.

**Call of Duty:** if it still asks "Start in safe mode?" (e.g. after a real crash), the Rust helper automatically clicks **No** (only this dialog of `cod.exe`; `answered No` in the log).

This has been checked on a real PC with games from other launchers too (Epic, EA, GOG, Ubisoft, Xbox).

---

## 7. Power menu

Open it: hold Guide or **Ctrl+Alt+P** (or "Power menu" on the phone).

- **Close Iris**: quits Iris right away.
- **Restart Iris**: quits Iris and starts it again (without confirmation). Useful after code changes or when something hangs.
- **Restart PC** / **Shut down PC**: with confirmation (preselected is "Cancel"). Runs `shutdown /r` or `/s` with a 3 second delay.
- A running game is minimized so the menu is visible.

Restarting and shutting down are deliberately **only available through this menu on the TV**, not directly through phone commands.

---

## 8. On-screen keyboard

File `src/osk.js`. It opens when a text field gets the focus **and** the controller was used last (or with A on a focused field).

- German QWERTZ layout with three levels: letters, capital letters, symbols.
- **A** types, **B** deletes (empty field: cancel), **X** space, **Y** shift, **LB/RB** cursor left/right.
- "OK" or "Search" confirms like Enter, "Cancel" like Escape. The UI reacts as to real key presses.
- Also usable with the mouse. An open keyboard takes precedence over all other input.
- An input window (for example for a message or the search) moves out of the keyboard's way: it moves up so it is not covered.
- Password fields show dots.

---

## 9. Steam integration

Module `main/modules/steam-online/` (main process; `steam.js` for the account, `store.js` in the core for store data). Detecting installed Steam games is part of the core (`scanner.js`). Iris uses the public Steam interfaces via `steam-session` and `steam-user`, **not** the Steam client itself for sign-in and data.

- **Sign-in** under *Profile*: via **QR code** (confirm in the Steam Mobile app). There is no username and password input in Iris. The token is stored encrypted with Electron's `safeStorage` (Windows user account) in the data folder.
- **Friends**: list with status and game activity.
- **Store**: game overview with details and **wishlist** (add/remove).
- **Profile**: your own Steam profile with play times.
- **Owned games** (`GetOwnedGames`): the basis for "Not installed" in the library. Results are cached for 5 minutes; Steam's tools (Proton, Steam Linux Runtime and the like) are filtered out.
- **Install, pause, cancel, uninstall**: Iris sends the commands remotely to the **Steam client on this PC**, through the same service the Steam phone app uses for "Install on this PC". So there is no install dialog. The download goes to Steam's default library folder.
  - Steam must be running on the PC and signed in.
  - The service is **not publicly documented** by Valve. If it does not work (or Valve changes it), Iris falls back to `steam://install/<AppID>`, i.e. to Steam's dialog. `launch.log` then shows `install direct failed …` with the reason.
- **Progress:** Iris asks the Steam client directly for the state (bytes, percent, pause). If that fails, it reads the game's `appmanifest` instead, which Steam only updates rarely.
- **Covers in "Not installed":** the list appears right away; Iris then fetches the correct cover addresses from the Steam store in the background. The cards fill in bit by bit.
- If a Steam sign-in is not possible or has expired, "Not installed" shows a hint to sign in under Profile.

### Discord (voice with the controller)

Iris talks to the **Discord app on this PC** (Local RPC, no bot, no server). You see which voice channel you are in, who is there and **who is talking right now**, and you control microphone, sound, channel and the volume of single people with the controller. The overlay opens in **Settings → Discord → Open** or from **Discord** in the guide menu without a game; the area **Voice** of the guide menu covers daily use without leaving the game (section 5).

**Setup (once):** Discord only allows voice control through your own application.
1. Create an application at discord.com/developers/applications.
2. Under **OAuth2** add the redirect `http://127.0.0.1` and copy the **Client ID** and **Client secret**.
3. In Iris: Settings → Discord → **Set up**, enter the Client ID and secret (on-screen keyboard). **Discord** then asks once whether Iris may access it. Confirm that in the Discord app.

The client secret and access token are stored encrypted with `safeStorage` in the data folder (`discord.json`, `discord-auth.json`); without encryption (e.g. a missing keyring on Linux) they stay only in memory. At start Iris connects quietly, but only if you confirmed once before.

| Button | In the channel |
|---|---|
| Up / Down | choose a person (at the very bottom: "Leave channel") |
| Left / Right | volume of the person (0–200 %) |
| **A** | mute/unmute the person for you; on yourself: microphone; on "Leave channel": leave the channel |
| **X** | your own microphone on/off |
| **Y** | your own sound on/off ("Deafen") |
| **LT** | choose a server and another channel. The server list shows **who is in which channel on which server** ("# Gaming: Kai, Mara · # Lobby: Tom", plus "3 in voice"); servers with people are at the top. The channel list shows the members of each channel. |
| **B** | close (from the channel choice: back) |

**Discord friends in the friend list:** through the local interface Discord gives out **no friend list and no online status** (Discord only grants that permission through its Social SDK). So you link a Steam friend once by hand with their Discord person: in **Friends** choose the friend → **Y** (options) → **Link … to a Discord person…**. The list shows everyone who is in a voice channel right now (with server and channel), so your friend has to be in voice once for this; names similar to the Steam name are at the top. After that the friend list shows **"Server › Channel"** below their Steam status, and their card shows **"In Discord voice · Server › # Channel"**. If they are linked but not in voice, the card says so. **Joining them:** if a linked friend is in voice, their card has the **"Discord"** button (**Y**). In the options menu **"Join … in Discord"** is the first entry; a click on the button joins directly. Iris asks for the current location first. If they have left in the meantime, a message appears. If you are already in another channel, you switch there. Requirement: Discord is connected (Settings → Discord). Remove: **Y → Unlink Discord**. The links are in `discord-links.json` (plain text, not secret) and stay even after "Forget Discord". The list asks Discord again every 60 s, but only if at least one friend is linked.

If Discord is not running, the overlay shows that; Iris is unaffected. After a Discord restart Iris reconnects by itself (a quiet attempt every 30 s).

### Spotify (`main/modules/spotify/`, `src/modules/spotify/`)
Iris shows what plays on your Spotify account and controls it with the controller, through the **Spotify Web API**. Controlling only works with **Premium**; with Spotify Free Iris only displays.
- **Guide menu:** the area **Music** (section 5) with a card showing cover, title, artist and progress; **X** play/pause and **LT/RT** volume in steps of 10 from every area, next and previous track as entries (previous: after 3 seconds it jumps to the start of the track, as in Spotify). Also in the overlay over the running game.
- **Top bar:** while Iris knows a track, it is shown at the top left, before the navigation (the cover spins, green bars while it plays). Can be turned off under **Settings → Spotify → Now playing in the top bar**.
- **Game start:** **Settings → Spotify → When a game starts**: *Keep playing* (default), *Quieter* (30 % of the volume) or *Pause*. When the game ends, the old volume comes back or the music continues on the same device. Iris' menu music is silent while Spotify plays.
- **Browsing:** the **Spotify** tab, or **Y** in the area Music of the guide menu. Tabs *Recently played*, *Playlists*, *Liked Songs*, *Albums*, *Queue* and *Search* (LT/RT switches). Like Recomps, the page has an info line for the selected entry and a grid of covers with two rows; the player bar is at the bottom. *Queue* shows what comes next; **A** there plays from that song on. With the theme **Reactor** there is also **Now Playing** before the other tabs (it opens first while something plays): title, artist, album and the next song, and a **visualizer** in which the wireframe sphere pulses with the bass and a ring of bars around the cover shows the sound. When you open the page, the sphere flies into the middle and the cover bursts out of it; when you leave, the cover sinks back and the sphere returns to the background. For this, Iris listens to the sound of this PC while the page is open (Windows only); it is only analyzed, never recorded or sent. All sounds of the PC count; while Spotify plays on another device, the bars only breathe slowly. **A** plays a track (continuing through the list) or opens a playlist, album or artist with *Play*, *Shuffle play* and the single tracks. **X** play/pause, **Y** options: *Add to queue* (for the selected song, also in a playlist or album), *Play on …* (choose a device: PC, phone, speaker), shuffle, repeat, liked song. For some of Spotify's own playlists the Web API does not give out the tracks; *Play* works anyway.
- **No active device:** when you press Play, Iris takes the active device, otherwise this PC, otherwise the first in the list. If there is none at all, Iris starts the Spotify app and waits briefly.

**Setup (once):**
1. At [developer.spotify.com/dashboard](https://developer.spotify.com/dashboard) (also via **Settings → Spotify → Open dashboard**) create an app, tick **Web API** and enter exactly `http://127.0.0.1:43821/callback` as the **Redirect URI**.
2. Enter the app's **Client ID** in **Settings → Spotify → Spotify app**. Iris needs no client secret (sign-in with PKCE).
3. **Account → Sign in:** the Spotify sign-in opens in the Iris browser. Spotify then sends the browser back to a small Iris server on `127.0.0.1:43821`, and Iris jumps to Settings.

The refresh token is stored encrypted with `safeStorage` in `spotify.json` in the data folder and only goes to Spotify. Iris polls the player every 3 seconds while something plays (otherwise every 10 seconds, right away at the end of a track). New Spotify apps run in development mode; that is enough for your own account. Other accounts would first have to be allowed in the dashboard under **User Management**.

---

## 10. Phone access (PhoneLink)

Files: `companion.js` (server), `sysinfo.js` (system values), `src/remote.html` (phone page).

### Connecting
1. In Iris: **Settings → PhoneLink → Connect**. A QR code appears.
2. Phone on the **same Wi-Fi**: scan the QR code with the camera and open the link.
3. On the first start the **Windows Firewall** asks for access. Allow it for private networks.

The address has the form `http://<PC IP>:47800`. If the port is taken, Iris takes a free one. With several network adapters, virtual ones (Docker, VMware, VPN …) are ignored and private IPs (192.168.x.x / 10.x / 172.16–31.x) are preferred.

### Security
- The QR code contains a **random one-time password**, valid for **10 minutes** and only for the **first** device that redeems it. After that the phone gets a permanent cookie (`SameSite=Lax`, `HttpOnly`); the PC only stores a **hash** of it.
- Other devices on the Wi-Fi only get the "Scan the QR code" page.
- Requests with a foreign `Host` (protection against DNS rebinding) or a foreign `Origin` (protection against foreign web pages) are rejected.
- Commands are a fixed list: change a setting, quit the game, control Discord, start a game, install, text, end a program. Everything else is refused.
- **X** in the QR window ("Forget all phones") removes all paired phones.
- The server only runs while Iris runs and is stopped when Iris quits.

### "Game" tab
Shows the running game. **Close game** (with the confirmation "Sure?") quits it on the PC.

### "Settings" tab
Theme, accent color, clock, startup animation, sounds, volume, menu music, the look of the guide menu and the experimental overlay settings. Changes apply on the PC right away. With the theme Reactor the phone page has the same look, in the accent color chosen on the PC.

### "Discord" tab
Microphone and sound on/off, join a channel (choose a server, tap a channel) or leave it, volume and mute per person in the channel. Discord has to be set up once on the PC.

**Text input:** when Iris opens a text field, an input field with the normal phone keyboard appears on the phone automatically.

### "Library" tab
All installed games with search and a **Start** button. Under "Not installed" your Steam games with **Install**; that starts the download directly in Steam (as on the PC, see [Steam integration](#9-steam-integration)).

### "System" tab
- Load of **CPU** and **memory**, for Nvidia cards also **GPU**, **video memory** and **temperature** (via `nvidia-smi`), plus the PC's uptime. Refreshed every 2 seconds.
- **Program list** by memory use, grouped per program. "Close" with the confirmation ("Sure?") ends all processes of the program including subprocesses and then checks that they are gone.
- **Locked** (gray, without a button): Windows system processes, Explorer, Iris itself. The lock is also checked in the PC server, not only in the page.
- Every termination is logged in `launch.log`.

---

## 11. Covers and banners

File `artwork.js`, UI in `src/manager.js`.

- Covers (grid) and banners (background) come from **SteamGridDB**. For this you enter your own free API key in *Settings → Steam & Artwork → SteamGridDB key*.
- Alternatively you can choose **your own image file**.
- **Image crop** (zoom and position) can be set per game; the previews show the Home card and the Library card in their own proportions, because both crop a cover differently.
- The images are cached in the data folder (`art`). A hue is computed from the image that colors the accents and the background of the Home view. Nearly colorless images give a calm blue.
- The key is stored in the UI's local storage (`iris_sgdb`) and can be changed or removed in Settings.
- For Altstore entries Iris looks for the cover in the Steam store (`altart.js`); for itch.io games it takes the itch.io cover (see *itch.io store*).

---

## 12. Settings

| Setting | Values |
|---|---|
| Theme | Reactor (default), Legacy |
| Accent color | Reactor: Blue, Green, Orange, Pink; Legacy: Blue, Orange, Green, Pink (each theme keeps its own) |
| Clock | 12-hour, 24-hour |
| Guide menu | Side blade, Command deck (default), Orbit dock |
| Startup animation | Reactor (default), Legacy, Off (Reactor: the sphere draws itself, with its own sound; Legacy: a saucer beams up the logo, with its own sound) |
| UI sounds | On, Off |
| UI sound volume | Low, Medium, High |
| Menu music | Off, Quiet, Low, Medium, High |
| Stores opens | Last store, Store list |
| itch.io: Controller games only | On, Off |
| itch.io: Covers | itch.io cover, SteamGridDB |
| Ad blocker | On, Off |
| Spotify: When a game starts | Keep playing, Quieter, Pause |
| Spotify: Now playing in the top bar | On, Off |
| Menu over the game | Off, On |
| Pause the game behind the menu | On, Off |
| Pause the game while in Iris | Off, On |

The first value is the default (exceptions: UI sound volume Medium; Guide menu Command deck; Menu music follows the UI sounds on the first start, so usually Medium). Everything else in Settings (adding games, accounts, keys, phones, restart) are actions, not stored values, see [Settings](#settings). The values above are stored locally (key `iris`) and applied at start; **Reset settings** resets them. The UI has menu music (paused while a game runs), navigation and boot sounds.

---

## 13. Where is the data?

Everything personal is in the Electron data folder:

`C:\Users\<Name>\AppData\Roaming\Iris\`

The folder used to be called `irius`. On the first start with the name Iris, its data is copied to `Iris` once; the old folder stays as a backup and can be deleted when everything is fine. If copying fails, Iris keeps working with the old folder.

| File / folder | Content |
|---|---|
| `games.json` | own programs, renames, image crops, hidden games, play time. Next to it `games.json.bak` (last good state); an unreadable file is set aside as `games.json.broken-<time>` instead of being overwritten |
| `art\` | cached covers and banners, one folder per game (`meta.json` inside remembers the chosen SteamGridDB game and the last search attempt) |
| `altstore-art.json` | Steam covers found for Altstore entries |
| `launch.log` | log (start, quit, Steam, PhoneLink) |
| `suspended.json` | frozen game processes (menu over the game); Iris resumes them on the next start |
| `steam-auth.json`, `steam-data\` | Steam sign-in (token, encrypted with `safeStorage`) and data of `steam-user` |
| `remote-devices.json` | hashes of the paired phones |
| `discord.json`, `discord-auth.json`, `discord-links.json` | Discord: client ID/secret and token (encrypted), links Steam friend ↔ Discord person |
| `spotify.json` | Spotify: client ID and refresh token (encrypted) |
| `itch.json`, `itch-installs.json` | itch.io key (encrypted) and state of the itch.io installs |
| `recomps-catalog.json`, `recomps-catalog.meta.json`, `recomps.json` | Recomps: stored catalog, when it was fetched, state of the installs |
| `apps-catalog.json`, `apps-catalog.meta.json`, `apps.json`, `app-setups/` | Iris Apps: stored catalog, when it was fetched, installed apps, installers while they download |
| `torbox.json`, `torbox-downloads.json` | TorBox key (encrypted) and state of the downloads |
| `repacks.json` | state of the installs from the Altstore (unpacked folder, target folder, errors) |
| `setup-logs\` | logs of the silently started setups (`<name>.log`) |
| `adblock-engine.bin` | cached lists of the ad blocker |
| `Partitions\iris-browser\` | storage of the Iris browser (cookies, sign-ins, cache) |

The UI settings are in the window's local storage: `iris` (setting values), `iris_favs` (favorites), `iris_sgdb` (SteamGridDB key), `iris_store` (last visited store), `iris_recomp_dir` (last chosen folder for recomps), `iris-browser-bookmarks`, `iris-browser-history`, `iris-browser-zoom`, `iris-browser-seeded` (browser), `irisSteamRate` (measured Steam download speed).

The project folder only contains program code.

---

## 14. Project structure

```
Iris/
├─ main/             Main process
│  ├─ main.js           Main process: window, Guide/overlay, power menu, shortcuts;
│  │                    connects the building blocks
│  ├─ launcher.js       Start, watch and quit games, process tree, play time
│  ├─ ipc-library.js    IPC commands of the library (search, add, edit games)
│  ├─ ipc-art.js        IPC commands for covers & banners, hue
│  ├─ ipc-downloads.js  IPC commands for installed games (uninstall), download folder, run as administrator
│  ├─ ipc-files.js      IPC commands of the file manager, show folders
│  ├─ ipc-browser.js    IPC commands of the Iris browser and the clipboard
│  ├─ ipc-remote.js     Phone remote (server, pairing)
│  ├─ preload.js        Bridge UI ⇄ main process (invoke / listen)
│  ├─ game-hold.js      When the game stays paused while you are in Iris
│  ├─ audio-loopback.js Lets the window hear the sound of the PC (Spotify visualizer)
│  ├─ userdata.js       Set the data folder, take over the old folder
│  ├─ limits.js         Times and limits in one place (intervals, timeouts)
│  │
│  │  Games and library
│  ├─ providers.js      Provider list: parts with the same task (e.g. the scanners) behind one interface
│  ├─ scanner.js        Detects installed games (Steam, Epic, GOG, Ubisoft, Xbox)
│  ├─ library.js        Library: detected + own games, changes, play time
│  ├─ programs.js       Finds more programs/games to add
│  ├─ shortcuts.js      Takes launch parameters from Windows shortcuts
│  ├─ admin.js          "Run as administrator" per game (RUNASADMIN)
│  ├─ processes.js      Process list, process tree, quitting games with their child processes
│  ├─ artwork.js        Covers and banners (SteamGridDB, own images, hue)
│  │
│  │  Guide, overlay, system integration
│  ├─ guide.js          System-wide Guide button, focus, freezing (starts helper/)
│  ├─ overlay-window.js Overlay window over the game (guide and power menu)
│  ├─ popup-guard.js    Guard against Steam's "Game starting…" window
│  ├─ modules/altstore/ Module Altstore: scrapers (scrapers.js, scraper-host.js, scrapers/ e.g. fitgirl.js; isolated process),
│  │                    covers (altart.js), TorBox (torbox.js), unpack repacks and install them silently (repack.js),
│  │                    install recipes (installers/), IPC commands (index.js)
│  ├─ modules/discord/  Module Discord: connection to the local client (discord.js, Local RPC), IPC commands (index.js)
│  ├─ modules/spotify/  Module Spotify: connection via the Web API (spotify.js) and its IPC commands (index.js)
│  ├─ modules/recomps/  Module Recomps: native PC versions of console games (recomps.js), IPC commands (index.js)
│  ├─ modules/apps/     Module Iris Apps: catalog and silent install of open source apps (apps.js), IPC commands (index.js)
│  ├─ modules/itch/     Module itch.io: browse (RSS), install, uninstall (itch.js), IPC commands (index.js)
│  ├─ files.js          File manager: list, copy, move, recycle bin
│  ├─ companion.js      PhoneLink web server (pairing, commands, events)
│  ├─ sysinfo.js        CPU/RAM/GPU and process list for the phone
│  │
│  │  Steam
│  ├─ store.js          Steam store data and image addresses (also used by the Altstore and the phone)
│  ├─ modules/steam-online/  Module Steam online: sign-in, friends, owned games, wishlist (steam.js),
│  │                    install, pause, cancel, uninstall Steam games (installs.js; first via the remote control,
│  │                    otherwise Steam's own dialog), remote control of this PC ("ClientComm", steam-remote.js,
│  │                    protobuf kit pb.js), pending updates (steam-updates.js), IPC commands (index.js)
│  │
│  │  More stores and downloads
│  ├─ install-kit.js    Shared by installs from downloads: unpack, names, find the game .exe
│  ├─ elevate.js        Jobs with admin rights via iris-elevate.exe (setup, uninstall, end, run as administrator)
│  ├─ dl.js             Shared file download (resume, retry)
│  ├─ linkcheck.js      Check addresses (only allowed targets, no local addresses)
│  ├─ net.js            Network requests with a time limit (fetchT)
│  │
│  │  Browser
│  ├─ browser.js        Iris browser, main process part (own storage, ad blocker)
│  └─ browser-preload.js Runs in every web page: controller use ("jump navigation")
│
├─ helper/           Rust: iris-helper.exe and iris-elevate.exe (admin tasks), ps/ = setup scripts embedded by iris-elevate.exe
│                    (Cargo project; build output in helper/target, not in Git)
│
├─ docs/             Developer docs (DEVELOPMENT.md)
├─ test/             Automated tests (npm test)
├─ tools/            Screenshot test of the UI (tools/shot.js), IPC channel comparison (tools/channels.js)
├─ eslint.config.js  Lint settings (npm run lint)
├─ .prettierrc.json  Style settings for Prettier (npm run format), .prettierignore
├─ build.bat         Build everything: npm install, Rust helpers, tests, installer
├─ package.json      Dependencies, build settings
└─ src/              UI
   ├─ index.html        Skeleton
   ├─ css/              Styles per area: base, home, dialogs, boot, settings, launch, library,
   │                    anim, tweaks, bridge, manager, steam, osk, browser, glass,
   │                    reactor (theme)
   ├─ fonts/            Fonts Michroma and Inter (local, free license)
   ├─ util.js           Namespace Iris, small helpers (esc, hue, clamp, clean), module hooks (Iris.mods)
   ├─ logo.js           The Iris logo
   ├─ setup.js          Guided setup (first start)
   ├─ pad-buttons.js    Marks the button hints, so a theme can color them
   ├─ morph.js          irisMorph: take over new HTML without rebuilding unchanged elements
   ├─ app.js            Core: state, setting values, navigation
   ├─ home.js, library-view.js, input.js   Home, Library, keyboard/controller
   ├─ glass-pill.js     Glass pill under the selected tab (top bar, store tabs)
   ├─ sgdb-key.js       Enter the SteamGridDB key
   ├─ ui-sounds.js      Clicks of the menus (also in the overlay)
   ├─ sound.js          Startup sound and music
   ├─ boot.js           Boot animation
   ├─ settings.js       Settings: categories left, settings right
   ├─ electron-bridge.js  Connection to the main process: game start, game menu,
   │                      power menu, mouse pointer, phone integration, game detection
   ├─ manager.js        Manage games, search programs, edit covers
   ├─ games.config.js   Presets for games
   ├─ osk.js            On-screen keyboard
   ├─ store-hub.js      Stores: store list
   ├─ downloads.js      Downloads of all sources in one place
   ├─ view-kit.js       Shared frame of the store-like tabs: helpers (menu, text input, images), integration
   ├─ modules/steam-online/  Module Steam online: account and QR sign-in, Steam tile (steam-account.js),
   │                    "Not installed", play time, running downloads and game options in the library (steam-library.js),
   │                    Steam installs and updates in the Downloads row (steam-downloads.js),
   │                    store and detail page (steam-store.js), profile (steam-profile.js, profile-backdrop.js),
   │                    friends (steam-friends.js, friends-drawer.js)
   ├─ modules/spotify/  Module Spotify: pill, Spotify tab, visualizer, guide menu area, Settings
   ├─ modules/recomps/  Module Recomps: Recomps page, tile in Stores, downloads
   ├─ modules/apps/     Module Iris Apps: Iris Apps page, tile in the row Apps of Stores, downloads
   ├─ modules/altstore/ Module Altstore: store and downloader, TorBox key, tile in Stores, downloads, rows in Settings
   ├─ modules/itch/     Module itch.io: store, tile in Stores, downloads, rows in Settings
   ├─ modules/discord/  Module Discord: voice window (controller), guide menu area, Settings
   ├─ guide/            Guide menu during a game: shared base and the three looks
   ├─ browser-view.js   Iris browser (Browser tab)
   ├─ files-view.js     File manager
   ├─ overlay.html      Overlay page (menu only, transparent)
   ├─ overlay.js        Controls of the overlay
   ├─ remote.html       Page for the phone
   ├─ sounds/          Boot sounds, menu music (one per theme), move sound (made by tools/make-sounds.js)
   └─ icon.png          Icon
```

### How the parts work together
- The UI (`src/`) runs in a window without access to the system. Everything that concerns the system (starting games, processes, Steam) it requests from the main process via `irisNative.invoke(...)`. The main process sends events back with `irisNative.listen(...)` (e.g. `guide`, `power`, `remote-setting`).
- Input runs through **input layers** (`irisInput` in `input.js`). Every part registers with `irisInput.layer(name, priority, fn)`; higher priority comes first. If `fn(a)` returns `true`, the action is consumed, otherwise it goes to the next layer and finally to the current area (Home, Library, Settings …). Phone commands take the same path as controller input. Current layers:

  | Priority | Layer | File | Purpose |
  |---|---|---|---|
  | 1000 | `hide-cursor` | electron-bridge.js | hide the mouse pointer (consumes nothing) |
  | 900 | `osk` | osk.js | on-screen keyboard while open |
  | 800 | `manager` | manager.js | manager windows, options (Y), games row |
  | 710 | `setup-guard` | setup.js | keeps the friends list from opening over the guided setup |
  | 700 | `friends-drawer` | modules/steam-online/friends-drawer.js | friends list that slides in |
  | 700 | `remote-qr` | electron-bridge.js | PhoneLink QR window |
  | 650 | `discord-overlay` | modules/discord/discord-ui.js | Discord overlay while open |
  | 600 | `power-menu` | electron-bridge.js | power menu |
  | 500 | `game-menu` | electron-bridge.js | guide menu |
  | 450 | `setup` | setup.js | guided setup while open |
  | 400 | `game-quit` | electron-bridge.js | Y quits the running game |

  New windows or menus get their own layer with a fitting priority. `irisInput.names()` in the console lists all registered layers.
- The phone server does not know the UI directly. It sends events to the main process, which forwards them to the window; state changes (e.g. a text field is open) go the other way to the phone via server-sent events.

---

## 15. Logs and troubleshooting

`launch.log` in the data folder records: started games, the process tree when quitting, Steam queries, install triggers, the phone address and ended programs. Steam-specific lines:

| Line | Meaning |
|---|---|
| `install direct <id>` | The download was started in Steam without a dialog. |
| `install direct failed, using Steam dialog <id> <reason>` | The direct path failed (e.g. "Steam is not running on this PC (eresult …)"); Steam's dialog was opened. |
| `install live <id> {…}` / `install live failed <id> …` | Live progress from the Steam client works / does not work (then Iris only reads the `appmanifest`). |
| `steam app cmd <id> pause\|resume\|cancel\|uninstall` | A command to Steam was accepted. |
| `steam window HID\|BIG <class> <size> [<title>]` | A Steam window was hidden (HID) or only seen because it is large (BIG). |

| Problem | Cause / solution |
|---|---|
| The Guide button does not react or needs two presses | Turn off the Windows Game Bar. The controller must be an XInput controller. |
| The phone shows "Scan the QR code" | Create a fresh QR code (the old one is used up). Restart Iris if the file was changed. |
| The phone does not load the page | Same Wi-Fi? Firewall prompt confirmed? The address used is in `launch.log` (`remote_open`). Some routers separate Wi-Fi devices from each other ("client isolation"). |
| "Quit game" does not end everything | Look at `launch.log` (lines `close_game`, `found …`); report the game's name and path. |
| A game is missing from the library | Is it installed through Steam/Epic/GOG/Ubisoft/Xbox in the default folders? Otherwise add it as your own program. |
| Not installed stays empty | Sign in to Steam under *Profile*. |
| Steam's dialog opens anyway when installing | Steam must be running and signed in. The reason is in `launch.log` (`install direct failed …`). |
| Download progress lags behind | Search `launch.log` for `install live failed`; then the live state is missing and Iris only reads the `appmanifest`. |
| The Steam launch window still flashes / is not hidden | Look at the `steam window …` lines in `launch.log`. The window must be smaller than 800×450 and belong to `steam`/`steamwebhelper`. |
| A Ubisoft game has a wrong name | Edit the game and rename it. |
| Developer tools are missing | The menu bar and the default shortcuts (F12) are removed. Add your own shortcut if needed. |

---

## 16. Known limits

- Much has been checked step by step on a real PC (Guide button, quitting Halo Infinite, power menu, on-screen keyboard, Steam install, PhoneLink with the System tab). This also includes the detection of Xbox and Ubisoft games, quitting games from Epic/EA/GOG/Ubisoft, Discord, the menu over the game and the Altstore scrapers in the installed build (as of December 2026).
- The phone frontend shows no friend list and cannot set up accounts (Steam, Discord, Spotify); that only works on the PC.
- Windows Firewall and router settings can prevent the phone connection.
- GPU values only exist with Nvidia cards.
- Suspending a game ("sleep") and notifications do not exist yet.
- Installing, pausing and uninstalling Steam games uses an **undocumented Steam service** and needs a running, signed-in Steam client on the PC. If the direct path fails, Steam's dialog remains, and it cannot be operated with the controller.
- The Steam launch window ("Starting…") is only hidden, not prevented. It may flash briefly.
- The on-screen keyboard currently only has a German QWERTZ layout.

---

## 17. Building and distributing

```
npm run build
```

`electron-builder` creates an NSIS installer on Windows and an AppImage on Linux (settings in `package.json`). The folders `main/` and `src/` are taken along completely. `build.bat` additionally builds the Rust helpers and runs the tests first.

**Backup:** the easiest way to create a backup is from the last commit: `git archive --format=zip -o backup\iris-backup-<date>-<HHMM>.zip HEAD` (the folder `backup\` is ignored by Git).
