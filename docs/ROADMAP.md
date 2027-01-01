# Roadmap

Where Iris is going. There are no dates here on purpose: Iris is a side project, and things are done when they are done. Points marked **help wanted** are good places to join in. Ask in an [issue](https://github.com/insanic9yu/iris/issues) before you start on a big one, so nobody works on the same thing twice.

## Now

- **First release with an installer** on the [Releases](https://github.com/insanic9yu/iris/releases) page, so nobody has to build Iris from source to try it.
- **Testing on other hardware**, **help wanted**: Windows handhelds (ROG Ally, Legion Go, MSI Claw), Windows 10, Windows in other languages than German, other graphics cards. Install it, use it, and report what breaks.

## Next

- **More Iris Apps**, **help wanted**: Iris has a store for open source apps that work fully with a controller, picked by hand (**Stores → Apps**). The list lives in its own repository, [insanic9yu/iris-apps](https://github.com/insanic9yu/iris-apps), and has only a few entries so far. Anyone can suggest an app with a small pull request, no programming needed.
  - Only apps with full controller support get in. Installs come only from the project's own GitHub release, checked with a checksum.

## Ideas

Things that would fit Iris but are not planned yet. If you want one of them, say so, or build it.

- **More launchers as modules**, such as the EA app, Battle.net or Amazon Games. **Help wanted**: the itch.io module is a small, complete example of how a module works, see [CONTRIBUTING.md](../.github/CONTRIBUTING.md).
- **Recomps:** apply the game settings from the catalog (`boot.settings`), so recomps start with the recommended setup.
