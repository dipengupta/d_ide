# Plan

The aim: pick a project, see its files, git state and Docker setup, write a prompt comfortably, and send it to an agent. Fast and light, on Linux and macOS.

## Status

All six steps and the Markdown preview are done on both branches, and both have been tried on their own system. `main` started from everything on `macos` up to 9efad4e; what was added on `main` since is listed under "Only on `main`". **Next: choose from the extras below.**

1. **Terminal test: done.** The question was whether terminals would lag in Linux's webview. They don't: 6 ms from key to screen, 9.5 MB of output in 0.5 s. We stay with Tauri. Electron was the fallback.
2. **Projects and tree: done.** Picker with recents, live tree with git colours, tabs with light editing, and questions before anything unsaved is lost.
3. **Terminals: done.** Tabs and splits, with one-click Shell, Claude and Codex in the project folder. Decisions:
   - Closing a pane, a tab, the project or the app asks first if an agent or a command is running, including one typed into a plain shell.
   - Typing `exit` closes a shell. An agent that ends stays on screen, and Enter starts it again.
   - Cmd+W closes the current file or terminal, never the window.
   - Splitting opens a shell. Shift+click on "+ Claude" or "+ Codex" opens that beside the current terminal.
4. **Scratch pad: done.** A column on the right, shown with Cmd+J or Ctrl+Shift+J. Decisions:
   - Saved half a second after the last key, in the app's settings folder under `pads/`, one file per project folder. Moving a project leaves its pad behind.
   - Cmd+Enter pastes into the last agent used, or the one picked in the pad, and never sends it. The text stays in the pad.
   - A program that does not support pasting would treat each line break as Enter, so the app asks before pasting several lines into one.
   - Column select and multiple cursors work in the file editor too.
5. **Docker map: done.** The "Docker" button appears when the project has a compose file. View-only. Decisions:
   - Environment values and commands never leave the Rust side. The map shows variable names, and what a service does in fixed phrases guessed from its image or command, unless a `description` label says it.
   - Lines for `depends_on`, and for networks and volumes that several services share. A network that joins every service is left out.
   - A main compose file is read with its override file. Another one, such as `compose.prod.yaml`, is read alone, or together with the main file if it is not complete by itself.
   - Live status is asked for every 3 seconds while the map is open.
   - Tried on a real project with ten services and a running Docker: the map shows in about 0.3 s, and none of its secrets reached the interface.
6. **Themes and packaging: done.** Decisions:
   - Three themes: Light, Dim (in between) and Dark. There were five and a "Like the system" choice at first; the owner asked for fewer. A test keeps all text at a contrast of 4.5 or more.
   - The light theme also darkens the colours that programs in the terminal choose themselves, which are often meant for a dark background.
   - The macOS `.dmg` is for Apple silicon and is not signed with an Apple developer account, so another Mac refuses it until it is allowed in System Settings.
   - On Linux, `npm run install:linux` installs for the current user, with a menu entry and a desktop shortcut. The `.deb` builds but has not been installed. The AppImage (85 MB) builds and opens.

**Only on `main`, not yet on `macos`:**

- **Pairs in the scratch pad** (`src/pairs.ts`). Brackets, quotes and backticks close themselves, typing the closing one moves past it, Backspace removes an empty pair, a selection is wrapped, and Enter between brackets opens an indented line. Apostrophes in words stay single. The owner asked for it in the pad; the file editor does not have it.
- Dropdowns and Markdown checkboxes are drawn by the app, because GTK's own looked out of place.
- The Linux installer.

**Extras done:**

- **Markdown preview.** The "Preview" button beside the file tabs, or Shift+Cmd+V, shows a Markdown file formatted, in place of its text. The choice stays on for the next Markdown files and follows changes made by agents. Decisions:
  - Files may contain HTML, so the result is cleaned with DOMPurify: no scripts, styles or forms.
  - Pictures from the web are not loaded and show as a link or their description. Loading them would tell their server that the file was opened, and could leak text an agent was tricked into writing into the address.
  - Mermaid diagrams and formulas show as code.

**Extras, to choose from after step 6:** diff view of what the agent changed, "agent needs you" badge on tabs, saved prompt snippets, `@file` insertion from the tree, container logs, one git worktree per agent.

Not planned, but may be asked for: creating, renaming and deleting files from the tree.

## First session on macOS

Steps 1 and 2 were built and tried on Linux (Ubuntu, KDE, Wayland). On macOS, key presses were checked by posting real key events inside a test copy of the app:

- [x] **Cmd+Q with unsaved edits.** It did skip the question and lose the edits. Fixed in `src-tauri/src/quit.rs`, which also covers Quit in the Dock and logging out. Running agents are asked about too.
- [x] Cmd+C and Cmd+V in the terminal, and Cmd+S and Cmd+F in the editor.
- [ ] Shift+Enter adds a line in Claude Code and in Codex. The terminal sends the right keys (Escape, Enter), but neither agent has been tried on macOS. (Codex is unconfirmed on Linux too.)
- [x] The Option key is sent as Meta (`macOptionIsMeta`), as intended. This blocks characters typed with Option, such as `#` on a UK keyboard; the owner's layout is US, so it stays.
- [ ] The "Open folder…" window. It has not been tried on Linux either.
- [x] File watching. A build in an ignored folder caused about 15 git calls a second. Now it causes none, because changes inside ignored folders skip the git check.
- [x] Speed: 5 ms from key to screen, 9.5 MB of output in 0.3 s, full repaint at 54 fps with WebGL and 10 with DOM.
- [x] Agents are found when the app is opened from Finder. Checked with an installed copy: `claude`, `codex`, `docker` and `git`.
