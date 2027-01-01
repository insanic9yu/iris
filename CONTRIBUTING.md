# Contributing to Iris

Thanks for helping! Iris is a console-style launcher for Windows PCs, built with Electron and plain JavaScript (no framework). This page tells you how to set it up, what the rules are and how to send a change.

Questions and ideas are welcome on our Discord server (see [Community](README.md#community)). Bugs and feature requests belong in [GitHub issues](https://github.com/insanic9yu/iris/issues), so they stay findable.

## Setting up

You need Node.js (current LTS), npm and Git. For the native helpers you also need Rust (`rustup`) and the Visual Studio Build Tools with "Desktop development with C++".

```
git clone https://github.com/insanic9yu/iris.git
cd iris
npm install
cargo build --release --manifest-path helper/Cargo.toml
npm start
```

Iris runs mainly on Windows. Without the Rust helpers it starts, but the Guide button, focusing games and installing with admin rights do not work.

## Before you send a change

Run all checks. The CI runs the same ones on every pull request:

```
npm run format        # Prettier formats all JavaScript
npm run lint          # ESLint
npm test              # automated tests
cargo test --manifest-path helper/Cargo.toml
```

`npm run check` runs the tests, lint, prettier and the screenshot test together. Run it before you commit; for changes to the UI the screenshot test fails if a focus glow is cut off. A new view needs a scene in `tools/shot.js`; `npm test` reminds you.

If you changed the UI, also compare against the reference images:

```
node_modules/.bin/electron tools/shot.js --compare
```

If you added or removed an IPC command, run `npm run channels`.

**Important:** tests that call the admin helper must set `IRIS_ELEVATE_NO_UAC=1`. The CI does this for you. Never run `iris-elevate.exe` from a test without it.

## Rules for the code

- **English only** in code, comments, docs and commit messages. The few German strings left are functional (they match German Windows or game texts) and are marked as such.
- **Read [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) first.** It describes the structure, the IPC interface and how the UI files share names (`Iris.*`).
- **New stores, downloaders or services go in as modules**, not into the core:
  - main process: `modules/<id>/index.js`, registered in `providers.js`;
  - UI: `src/modules/<id>/`, hooked in through `Iris.mods` (the hooks are listed in DEVELOPMENT.md).

  Look at `modules/itch/` and `src/modules/itch/` for a small, complete example.
- **Don't remove existing features** as a side effect of a refactor. If something seems unused, ask in the issue or the pull request.
- **Keep changes focused:** one topic per pull request. A refactor that only moves code should say so and should not change behavior.
- **Security:** new addresses Iris may open must go into the allow lists (DEVELOPMENT.md, "Allowed addresses"). Secrets and tokens are only stored through `safeStorage` and never logged.
- **Update the docs** (docs/GUIDE.md for users, docs/DEVELOPMENT.md for developers, README.md for the overview) in the same pull request.

## Sending a pull request

1. Fork the repository and create a branch from `main`.
2. Make your change, with tests where it makes sense.
3. Run the checks above.
4. Open a pull request and fill in the template.

By contributing, you agree that your contribution is licensed under the [GPL-3.0](LICENSE), like the rest of Iris.

## Reporting security problems

Not in public issues or on Discord. See [SECURITY.md](SECURITY.md).
