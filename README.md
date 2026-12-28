# d_ide

A light, agent-first IDE for Linux and macOS. Early work in progress: so far it has a project picker, a file tree with git colours, light file editing with a Markdown preview, terminals in tabs and splits for shells, Claude Code and Codex, a scratch pad for writing prompts, and a map of the project's Docker services.

## Install on macOS

Build the installer with `npm run tauri build` (see below), open the `.dmg` in `target/release/bundle/dmg` and drag d_ide to Applications. It needs macOS 13 or newer.

It is not signed with an Apple developer account. On the Mac that built it, it opens normally. Another Mac refuses it the first time: allow it under System Settings > Privacy & Security > Open Anyway.

## Install on Linux

After the set-up below, run `npm run install:linux`. It builds d_ide and installs it for the current user, without sudo: `~/.local/bin/d_ide`, an entry in the applications menu and a shortcut on the desktop. Run it again to update.

## Set up for development

Needs Node 22.18+, [Rust](https://rustup.rs) and the system tools for your platform:

    xcode-select --install                                           # macOS
    sudo apt install pkg-config libwebkit2gtk-4.1-dev librsvg2-dev   # Ubuntu/Debian

Then:

    git clone https://github.com/dipengupta/d_ide.git
    cd d_ide
    npm install

## Run

    npm run app                          # development
    npm run tauri build -- --no-bundle   # optimised build: target/release/d_ide
    npm run tauri build                  # installers: target/release/bundle
    cargo test                           # backend tests
    npm test                             # interface logic tests
    npm run check                        # type checks

Pass a folder to open it: `target/release/d_ide ~/code/project`. Set `D_IDE_BENCH=1` to print terminal measurements and quit.

## Shortcuts

| | macOS | Linux |
|---|---|---|
| New shell tab | Cmd+T | Ctrl+Shift+T |
| Split right, down | Cmd+D, Shift+Cmd+D | Ctrl+Shift+E, Ctrl+Shift+O |
| Move between splits | Cmd+Option+arrows | Ctrl+Shift+arrows |
| Go to tab 1 to 9 | Cmd+1 to 9 | Alt+1 to 9 |
| Previous, next tab | Shift+Cmd+[ and ] | Ctrl+PageUp, PageDown |
| Close the file, terminal or pad | Cmd+W | Ctrl+Shift+W |
| Scratch pad and back | Cmd+J | Ctrl+Shift+J |
| Markdown as text or formatted | Shift+Cmd+V | Ctrl+Shift+M |

The "Docker" button shows the services of a compose file, how they connect and whether they run. It needs the `docker` command and never changes anything.

In the scratch pad, brackets and quotes close themselves, and Enter between brackets opens an indented line. These shortcuts work there too, and all but the first also in the file editor:

| | macOS | Linux |
|---|---|---|
| Paste into the agent | Cmd+Enter | Ctrl+Enter |
| Select the next match | Cmd+D | Ctrl+D |
| Add a cursor above, below | Cmd+Option+Up, Down | Ctrl+Alt+Up, Down |
| Add a cursor anywhere | Cmd+click | Ctrl+click |
| Select a column | Option+drag | Alt+drag |
| Move a line | Option+Up, Down | Alt+Up, Down |
| Duplicate a line | Shift+Option+Up, Down | Shift+Alt+Up, Down |
| Find and replace, with regex | Cmd+F | Ctrl+F |

The roadmap is in [docs/PLAN.md](docs/PLAN.md), and notes for working on the code with an agent are in [CLAUDE.md](CLAUDE.md).
