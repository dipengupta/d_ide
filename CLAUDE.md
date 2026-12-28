# d_ide

A light, agent-first IDE for Linux and macOS: Tauri 2 (Rust) with Svelte 5, CodeMirror 6 and xterm.js. "d_ide" is a working title. The owner writes prompts for Claude Code and Codex all day and wants a fast window around that, not a full IDE.

**Read `docs/PLAN.md` first.** It has the roadmap, what is done, what is next and the decisions already made. Update it when a step is finished.

## Working agreements

- Work through the plan one step at a time. After each step, show the result and wait for a go-ahead before the next.
- Commit after each step. Push only when asked.
- Light editing only: no code completion, language servers, debugging or refactoring. Closing brackets and quotes in the scratch pad is wanted.
- This repository is public. Keep private project names, personal paths and work email addresses out of it. Check `git config user.email` before the first commit on a new machine; use the GitHub noreply address already in the history.
- Two branches: `main` is the Linux version and `macos` is the Mac version, where Mac development happens. Do not merge one into the other unless asked. Still put system differences behind `cfg!(target_os = "macos")` in Rust or `isMac` in TypeScript, so that changes can move between the branches.

## Commands

    npm run app                          # run in development
    npm run tauri build -- --no-bundle   # optimised build: target/release/d_ide
    npm run tauri build                  # installers: target/release/bundle
    npm run install:linux                # build, install for this user, desktop shortcut
    cargo test                           # backend tests
    npm test                             # interface logic tests (Node 22.18+)
    npm run check                        # type checks; keep at 0 warnings
    cargo clippy --workspace --all-targets && cargo fmt --all --check

`target/release/d_ide <folder>` opens a project; with no folder it shows the picker. `D_IDE_BENCH=1` prints terminal measurements and quits; the window must stay visible.

## Layout

- `crates/core`: everything that does not need a window, with its tests. `pty.rs` terminals, `git.rs` status, `files.rs` listing/reading/saving, `watch.rs` file watching, `projects.rs` recent projects, `pads.rs` where scratch pads are kept, `docker.rs` compose files and containers.
- `src-tauri`: thin commands over the core crate, plus `quit.rs` and `menu.rs` for macOS. New permissions go in `capabilities/default.json`.
- `src`: the interface. `App.svelte` layout, `project.svelte.ts` tree and git state, `files.svelte.ts` open files and the editor, `Reader.svelte` a Markdown file shown formatted (`page.ts` makes the page and is loaded when first needed, `markdown.ts` has the plain logic), `terminal.ts` one xterm.js terminal, `sessions.svelte.ts` the tabs, splits and agents (shown by `TerminalPanel.svelte`), `pad.ts` the scratch pad (a `Files` with `autosave`, shown by `ScratchPad.svelte`), `pairs.ts` its closing brackets and quotes, `themes.ts` all colours, `theme.svelte.ts` which theme is used, `docker.svelte.ts` the Docker map's data (shown by `DockerMap.svelte`), `graph.ts` where its boxes go, `status.ts` container states, `layout.ts` how a tab is split, `keys.ts` shortcuts, `question.svelte.ts` in-app questions (shown by `Dialog.svelte`), `git.ts` and `text.ts` plain logic (tested in `logic.test.ts`, with `layout.ts`, `keys.ts`, `graph.ts`, `status.ts`, `markdown.ts` and `themes.ts`), `bench.ts` measurements.

## Things that are easy to break

- **Terminal output** is limited to a few undrawn batches (`MAX_UNDRAWN`). Sending to the webview returns at once, so without the limit every few bytes becomes a message and heavy output freezes the window. The interface must acknowledge every batch.
- **Terminal commands stay synchronous** in `src-tauri/src/terminal.rs`: that keeps keystrokes in order.
- **Saving** passes the version the edit started from. If the disk differs, nothing is written and the user is asked. Never bypass this: agents edit the same files.
- **Quitting on macOS** does not close the window first. `quit.rs` turns it into a normal close when there are unsaved edits (reported with `set_unsaved`) or busy terminals. Anything else worth asking about has to be added there too.
- **File names** must differ by more than case: macOS treats `Dialog.svelte` and `dialog.svelte.ts` imports as the same file.
- **Git** runs with `--no-optional-locks`, so it cannot disturb an agent's own git commands or trigger the file watcher.
- **Shells** start as login + interactive so that PATH and aliases load. Aliases also apply to scripted commands: a `cp` or `rm` aliased to `-i` will wait for an answer.
- **Colours** belong in `themes.ts` only, for the interface, editor and terminal alike. Style sheets use them as `var(--name)`.
- **Markdown pages** hold HTML written by anyone, agents included. `page.ts` cleans it and decides which pictures load: only those inside the project. Never put unclean HTML into the page or allow web addresses in the `img-src` rule of `tauri.conf.json`.
- **Secrets in compose files**: `docker compose config` prints all environment values. Only `docker.rs` may see them, and the test `secrets_never_leave` guards that. Docker is only ever read, never changed.
- **Cmd+W on macOS** goes to the menu bar when nothing in the page has the keyboard. `menu.rs` therefore sends it to `closeCurrent` in `App.svelte`. Do not bring back Tauri's default menu: its Cmd+W closes the window.
- **Pad file names** (`pads.rs`) must never change, or existing pads would be lost.
- **Pasting into an agent** goes through `Sessions.paste`, which drops trailing line breaks and checks for bracketed paste. Without that, text would be sent before the user has read it.
- **Panes** are drawn as one flat list placed by `arrange`. Never move a terminal to another parent in the page: that would restart it.
- **Hidden terminals** give up their WebGL context, because the webview only allows a few. They keep reading output.
- **WebGL** is the default for drawing terminals, with DOM as the fallback. In a full-screen repaint on Linux it managed 44 fps against 4 for DOM.

## Checking the interface

There is no end-to-end suite in the repository. All steps were checked by temporarily importing a driver script from `src/main.ts` that clicked through the real app on a throwaway repository, then removing it. On Linux it ran in a private display: `dbus-run-session kwin_wayland --virtual --no-lockscreen --exit-with-session <script>`, one at a time, because two at once stall for 25 seconds. Send shortcuts as real key events (`gtk_main_do_event`), not as events made in the page. Keep the driver in a copy of the source. A locked or hidden window does not draw, which makes terminal tests stall. Point `XDG_CONFIG_HOME` elsewhere on Linux to keep test projects out of the recent list. On macOS, test in a copy of the project with another `identifier` in `tauri.conf.json`, or the test shares settings with the real app. Do not rebuild the app bundle while the owner is using it.
