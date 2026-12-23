# d_ide

A light, agent-first IDE for Linux and macOS. Early work in progress: so far it has a project picker, a file tree with git colours, light file editing and one terminal for a shell, Claude Code or Codex.

## Set up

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
    cargo test                           # backend tests
    npm test                             # interface logic tests
    npm run check                        # type checks

Pass a folder to open it: `target/release/d_ide ~/code/project`. Set `D_IDE_BENCH=1` to print terminal measurements and quit.

The roadmap is in [docs/PLAN.md](docs/PLAN.md), and notes for working on the code with an agent are in [CLAUDE.md](CLAUDE.md).
