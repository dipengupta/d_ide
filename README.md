# d_ide

A light, agent-first IDE for Linux and macOS. Early work in progress: right now it is a single terminal window used to test speed.

## Set up

Needs Node 22+, [Rust](https://rustup.rs) and, on Ubuntu/Debian:

    sudo apt install pkg-config libwebkit2gtk-4.1-dev librsvg2-dev

On macOS, install the Xcode command line tools instead. Then run `npm install`.

## Run

    npm run app                          # development
    npm run tauri build -- --no-bundle   # optimised build: target/release/d_ide
    cargo test                           # backend tests
    npm run check                        # type checks

Pass a folder to open it: `target/release/d_ide ~/code/project`. Set `D_IDE_BENCH=1` to print terminal measurements and quit.
