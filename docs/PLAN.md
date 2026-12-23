# Plan

The aim: pick a project, see its files, git state and Docker setup, write a prompt comfortably, and send it to an agent. Fast and light, on Linux and macOS.

## Status

Steps 1 and 2 are done. **Step 3 is next and has not been started.**

1. **Terminal test: done.** The question was whether terminals would lag in Linux's webview. They don't: 6 ms from key to screen, 9.5 MB of output in 0.5 s. We stay with Tauri. Electron was the fallback.
2. **Projects and tree: done.** Picker with recents, live tree with git colours, tabs with light editing, and questions before anything unsaved is lost.
3. **Terminals: next.** Tabs and splits, plus one-click "New Claude" and "New Codex" in the project folder. Today there is one terminal and starting another session replaces it. Closing the window ends a running agent without asking; decide on that here.
4. **Scratch pad.** Multi-cursor, select next match, column select, move/duplicate line, regex replace. Autosaves per project, outside the repository. Ctrl/Cmd+Enter pastes the text or selection into the chosen agent without submitting it.
5. **Docker map.** Services as boxes with image, ports and live status; lines for `depends_on`, shared networks and volumes. "What it does" is inferred from image, command and labels. View-only, with environment values hidden. Some projects have several compose files, so it needs a file selector. Data comes from the installed `docker` command, so the active Docker context applies.
6. **Themes and packaging.** About five themes covering interface, editor and terminal together (colours are already CSS variables in `src/app.css`; the terminal's are in `src/terminal.ts`). Linux AppImage/.deb and a macOS .dmg.

**Extras, to choose from after step 6:** diff view of what the agent changed, "agent needs you" badge on tabs, saved prompt snippets, `@file` insertion from the tree, container logs, one git worktree per agent.

Not planned, but may be asked for: creating, renaming and deleting files from the tree.

## First session on macOS

Everything so far was built and tried on Linux (Ubuntu, KDE, Wayland). The automatic checks also build and test on macOS, but nobody has used the app there. Before step 3, run it and check:

- [ ] **Cmd+Q with unsaved edits.** The question before closing hangs on the window's close event, and Cmd+Q may skip it. Unsaved work could be lost, so check this first.
- [ ] Cmd+C and Cmd+V in the terminal, and Cmd+S and Cmd+F in the editor.
- [ ] Shift+Enter adds a line in Claude Code and in Codex. (Codex is unconfirmed on Linux too.)
- [ ] The Option key: it is sent as Meta (`macOptionIsMeta`), which blocks characters typed with Option, such as `#` on a UK keyboard.
- [ ] The "Open folder…" window. It has not been tried on Linux either.
- [ ] File watching. macOS watches the whole tree, ignored folders included, so a big build may cause many git checks. Watch the CPU during one.
- [ ] Speed: `D_IDE_BENCH=1 target/release/d_ide`.
- [ ] Agents are found when the app is opened from Finder, once there is a bundle.
