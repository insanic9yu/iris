<div align="center">

<img src="icon.png" alt="Iris logo" width="128">

# Iris

**A polished console experience for your Windows device.**
Iris gives you the simplicity of a console and the freedom of a PC, right in your hands.

[![CI](https://github.com/insanic9yu/iris/actions/workflows/ci.yml/badge.svg)](https://github.com/insanic9yu/iris/actions/workflows/ci.yml)
[![License: GPL-3.0](https://img.shields.io/badge/license-GPL--3.0-blue.svg)](LICENSE)
[![Discord](https://img.shields.io/badge/Discord-join%20the%20community-5865F2?logo=discord&logoColor=white)](https://discord.gg/8JSqBnXFRJ)
![Platform: Windows](https://img.shields.io/badge/platform-Windows-0078D6?logo=windows&logoColor=white)

[Why Iris](#why-i-made-iris) · [Features](#features) · [Screenshots](#screenshots) · [Getting started](#getting-started) · [User guide](docs/GUIDE.md) · [Help wanted](#help-wanted) · [Discord](https://discord.gg/8JSqBnXFRJ)

<img src="docs/images/home.jpg" alt="The Iris home screen" width="900">

</div>

## What is Iris?

Iris turns your PC into something that feels like a game console. It runs full screen, works entirely with a **controller** (keyboard, mouse and even your **phone** work too) and brings games from all your stores into **one library**. Start a game, press the **Guide button** at any time to get a menu over it, and quit it cleanly when you are done.

Iris is free and open source, built with Electron and plain JavaScript, with small Rust helpers for the parts that need to be close to Windows.

## Why I made Iris

I played on consoles for years before I switched to PC. What I have missed ever since is how simple a console is: pick up the controller, switch it on, play. A PC doesn't work like that. You can play on the couch, sure, but nothing I tried really gave me that simplicity. Everything was fiddly, and in the end I needed the mouse again anyway. The alternatives weren't real alternatives for me.

So I started Iris to solve my own problem. The longer I worked on it, the more features I came up with that it needed, and the more I noticed that the project is getting too big for one person. I don't think I'm the only one who wants the simplicity of a console without giving up the freedom of a PC. That's why Iris is open source now, and why I'm looking for people who want to help.

## Features

- **Guided setup:** the first start walks you through phone, games, Steam, covers and your accounts, with the controller.
- **Made for the controller:** every screen works with a gamepad, including an on-screen keyboard and a power menu.
- **One library for everything:** finds your games from **Steam, Epic, GOG, Ubisoft and Xbox**, plus any program you add yourself. Covers and banners come from SteamGridDB (with a free key).
- **Guide button, even in games:** a menu over the running game with friends, Discord voice, music, resume and quit, in three looks. Quitting closes the whole process tree, so nothing is left running.
- **Stores built in:** the **Steam** store with your wishlist, plus **itch.io**, **Recomps** (console classics as native PC ports) and the **Altstore**.
- **Iris Apps:** open source apps that work with a controller, such as YouTube made for the TV, installed from the Stores page.
- **Downloads in one row:** Steam installs and updates, store downloads and browser downloads, all in one place. Steam games install **without Steam's dialog**.
- **Steam friends and profile:** see who is online and what they play, send messages, set your status. A friends list slides in over any page, to join their Discord voice channel.
- **Spotify and Discord:** music controls in the menu and the Spotify tab, Discord voice with the controller.
- **PhoneLink:** pair your phone with a QR code and use it to start games, type and control Iris.
- **Two looks:** the theme **Reactor** (blue, green, orange or pink) and **Legacy**.
- **Browser and file manager** that you can use with the controller, with an ad blocker.
- **Modular:** Steam, Spotify, Discord, the Altstore, itch.io, Recomps and Iris Apps are separate modules, and new ones plug in the same way.

## Screenshots

<table>
  <tr>
    <td><img src="docs/images/library.jpg" alt="Library"><br><b>Library</b> · all your games, with favorites, search and store filters</td>
    <td><img src="docs/images/steam-store.jpg" alt="Steam store"><br><b>Steam store</b> · specials, top sellers, your games and your wishlist</td>
  </tr>
  <tr>
    <td><img src="docs/images/store.jpg" alt="Stores"><br><b>Stores</b> · Steam, Altstore, itch.io, Recomps and Iris Apps, with your downloads below</td>
    <td><img src="docs/images/friends.jpg" alt="Friends"><br><b>Friends</b> · who is online, what they play, their profile</td>
  </tr>
  <tr>
    <td><img src="docs/images/game-menu.jpg" alt="Guide menu over a game"><br><b>Guide menu</b> · over the running game</td>
    <td><img src="docs/images/settings.jpg" alt="Settings"><br><b>Settings</b> · themes, accent colors, sounds, accounts and more</td>
  </tr>
</table>

<sub>The pictures are taken from the app with a real library. People, friends and music in them are test data.</sub>

## Getting started

Iris runs on **Windows**.

### Install

1. Download the installer (`.exe`) from the [Releases](https://github.com/insanic9yu/iris/releases) page.
2. Run it. The installer is **not signed yet**, so Windows SmartScreen may show "Windows protected your PC". If you downloaded the file from the page above and want to install it, choose **More info → Run anyway**.
3. To check the download first, compare its SHA-256 with the one in the release notes (in PowerShell: `Get-FileHash <file>`).

**Updates:** Iris does not update itself and does not tell you about new versions yet. Look at the [Releases](https://github.com/insanic9yu/iris/releases) page now and then, quit Iris, and run the new installer over the old version. Your library, settings and sign-ins are stored separately in `%APPDATA%\Iris` and stay.

### Build it yourself

1. Install [Node.js](https://nodejs.org) (LTS), [Git](https://git-scm.com) and [Rust](https://rustup.rs) with the Visual Studio Build Tools ("Desktop development with C++").
2. Get the code and start Iris:

   ```
   git clone https://github.com/insanic9yu/iris.git
   cd iris
   npm install
   cargo build --release --manifest-path helper/Cargo.toml
   npm start
   ```

3. Or run `build.bat` to create the installer in `dist\`.

Then sign in to Steam under **Profile** (top right) to see your friends, your wishlist and the games you own. Everything else is explained in the **[user guide](docs/GUIDE.md)**.

## Help wanted

Iris is early, and I'm looking for:

- **Testers.** Especially if you have a Windows handheld (ROG Ally, Legion Go, MSI Claw), Windows 10, or Windows in a language other than German, because that is what I can't test myself. Install it, use it, and tell me what breaks, in a [GitHub issue](https://github.com/insanic9yu/iris/issues) or on [Discord](https://discord.gg/8JSqBnXFRJ).
- **Developers.** Iris is plain JavaScript in Electron, no framework. New stores and services go in as modules, and the itch.io module is a small, complete example to start from. See [CONTRIBUTING.md](CONTRIBUTING.md).

What is planned and where help is needed most: see the **[roadmap](ROADMAP.md)**.

## How Iris is made

I build Iris with a lot of help from an AI coding assistant (Claude Code), which is why it shows up as co-author in the commits. I have a lot of experience in backend programming myself, but frontend development was never my thing, so for the frontend I rely on Claude to turn my vision of it into code. Claude helps with the backend too, but there I know what the code does and steer it myself. The idea, the design, the decisions about what goes in and the testing on real hardware are mine. Every change goes through the same checks: automated tests, lint, and a screenshot comparison of the whole UI.

## Documentation

| | |
|---|---|
| [User guide](docs/GUIDE.md) | Controls, every area of Iris, Steam, PhoneLink, settings, where your data is, troubleshooting |
| [Developer docs](docs/DEVELOPMENT.md) | Architecture, IPC interface, modules and hooks, testing |
| [Contributing](CONTRIBUTING.md) | Setting up, checks, rules and pull requests |
| [Roadmap](ROADMAP.md) | What is planned and where help is needed |
| [Security](SECURITY.md) | How to report a vulnerability privately |

## Community

- **Discord:** [discord.gg/8JSqBnXFRJ](https://discord.gg/8JSqBnXFRJ), for questions, help, screenshots and ideas.
- **Bugs and feature requests:** [GitHub issues](https://github.com/insanic9yu/iris/issues), so they stay findable.
- **Contributing:** see [CONTRIBUTING.md](CONTRIBUTING.md).
- **Security problems:** privately, see [SECURITY.md](SECURITY.md), never in public issues or on Discord.

## License

Iris is free software under the **GNU General Public License v3.0** (see [LICENSE](LICENSE)). The fonts in `src/fonts/` have their own free license ([src/fonts/LICENSE.md](src/fonts/LICENSE.md)). The sounds in `src/sounds/` are made from scratch by [tools/make-sounds.js](tools/make-sounds.js) and are part of Iris.

## Legal notice

**No affiliation.** Iris is an independent community project. It is not affiliated with, endorsed by or sponsored by Valve (Steam), Spotify, Discord, Microsoft (Xbox), Epic Games, GOG, Ubisoft, itch.io, TorBox, SteamGridDB or any other company or service it works with. All product names, logos and trademarks belong to their owners and are used only to name the services Iris connects to.

**Unofficial interfaces.** Several features use interfaces that their providers do not officially offer to third-party apps, above all the Steam features (sign-in, friends, store, and the remote control of the Steam client through `ClientComm`, see [section 9](docs/GUIDE.md#9-steam-integration)). They can stop working at any time, and their use may be limited by the terms of the service. You use them on your own responsibility.

**Downloads.** Iris does not host, upload or share any game files. The Altstore shows entries from third-party websites through scrapers and downloads only through your own TorBox account; itch.io and Recomps download from the official pages of those projects. Whether downloading or installing a particular file is legal depends on the file and on the laws of your country. Only download games you are allowed to download. The authors of Iris do not support piracy.

**No warranty.** Iris is provided as is, without any warranty, as described in sections 15 and 16 of the [GPL-3.0](LICENSE). This includes the features that install, uninstall or end programs with admin rights.
