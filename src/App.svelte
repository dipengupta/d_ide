<script lang="ts">
  import { invoke } from "@tauri-apps/api/core";
  import { listen } from "@tauri-apps/api/event";
  import { getCurrentWindow } from "@tauri-apps/api/window";
  import { onMount, tick } from "svelte";
  import Dialog from "./Dialog.svelte";
  import { Docker } from "./docker.svelte";
  import DockerMap from "./DockerMap.svelte";
  import { shortcut } from "./keys";
  import { choose, dialog } from "./question.svelte";
  import Editor from "./Editor.svelte";
  import { Files } from "./files.svelte";
  import { openPad } from "./pad";
  import Picker from "./Picker.svelte";
  import { Project } from "./project.svelte";
  import Splitter from "./Splitter.svelte";
  import ScratchPad from "./ScratchPad.svelte";
  import { Sessions } from "./sessions.svelte";
  import { isMac } from "./terminal";
  import { setTheme, theme } from "./theme.svelte";
  import { THEMES } from "./themes";
  import TerminalPanel from "./TerminalPanel.svelte";
  import Tree from "./Tree.svelte";

  let host = $state<HTMLDivElement>(); // only for measuring
  let panel = $state<TerminalPanel>();
  let project = $state.raw<Project | null>(null);
  let files = $state.raw<Files | null>(null);
  let sessions = $state.raw<Sessions | null>(null);
  let pad = $state.raw<Files | null>(null);
  let docker = $state.raw<Docker | null>(null);
  let mapOpen = $state(false);
  let picking = $state(false);
  let problem = $state<string | null>(null);
  let ready = $state(false);
  let bench = $state(false);

  const stored = (key: string, fallback: number) => Number(localStorage.getItem(key)) || fallback;
  let treeWidth = $state(stored("treeWidth", 260));
  let editorHeight = $state(stored("editorHeight", 380));
  let padWidth = $state(stored("padWidth", 380));
  let padOpen = $state(localStorage.getItem("padOpen") === "true");
  let windowWidth = $state(1200);
  let windowHeight = $state(800);
  $effect(() => localStorage.setItem("treeWidth", String(treeWidth)));
  $effect(() => localStorage.setItem("editorHeight", String(editorHeight)));
  $effect(() => localStorage.setItem("padWidth", String(padWidth)));
  $effect(() => localStorage.setItem("padOpen", String(padOpen)));

  const git = $derived(project?.git);

  // Cmd+Q on macOS never reaches this window, so the backend has to know.
  const unsaved = $derived(!!files?.unsaved.length || !!pad?.unsaved.length);
  $effect(() => void invoke("set_unsaved", { unsaved }));

  async function mayCloseFiles(): Promise<boolean> {
    for (const file of files?.unsaved ?? []) {
      if (!(await files!.close(file))) return false;
    }
    return true;
  }

  async function mayClosePad(): Promise<boolean> {
    if (!pad || (await pad.saveAll())) return true;
    return !!(await choose("The scratch pad could not be saved", pad.active?.error ?? "It was changed in another window at the same time.", [
      { value: "leave", label: "Leave without saving" },
    ]));
  }

  /** Terminals first: saying no there should leave the open files alone. */
  async function mayLeave(): Promise<boolean> {
    return (!sessions || (await sessions.mayEnd())) && (await mayCloseFiles()) && (await mayClosePad());
  }

  function send(text: string) {
    mapOpen = false; // it covers the terminal the text goes to
    void sessions?.paste(text);
  }

  function closeMap() {
    mapOpen = false;
    void sessions?.focus();
  }

  async function togglePad(open: boolean) {
    padOpen = open;
    await tick();
    if (open) void pad?.focus();
    else void sessions?.focus();
  }

  async function openProject(path: string) {
    if (path === project?.root) return void (picking = false);
    if (!(await mayLeave())) return;
    problem = null;
    try {
      const next = await Project.open(path);
      const nextFiles = new Files(next.root);
      const nextPad = await openPad(next.root, send);
      const nextDocker = new Docker(next.root);
      void nextDocker.find().catch(() => {}); // the button just stays away
      next.onFiles = (paths) => {
        nextFiles.changed(paths);
        void nextDocker.changed(paths).catch(() => {});
      };
      project?.close();
      project = next;
      files = nextFiles;
      pad = nextPad;
      docker = nextDocker;
      mapOpen = false;
      picking = false;
      void getCurrentWindow().setTitle(`${next.name} - d_ide`).catch(() => {});
      sessions = new Sessions(next.root);
      sessions.open("Shell");
    } catch (error) {
      problem = String(error);
      picking = true;
    }
  }

  /** What Cmd+W means depends on where the keyboard is. */
  function closeCurrent() {
    const active = document.activeElement;
    if (dialog.open) return;
    if (picking) {
      if (project) picking = false;
      else void getCurrentWindow().close();
    } else if (active?.closest(".pad")) void togglePad(false);
    else if (mapOpen) closeMap();
    else if (files?.active && !active?.closest(".terminal")) void files.close(files.active);
    else void sessions?.closeFocused();
  }

  function onkeydown(e: KeyboardEvent) {
    if (picking || dialog.open || !sessions) return;
    const action = shortcut(e, isMac);
    if (!action) return;
    const inPad = !!document.activeElement?.closest(".pad");
    const inEditor = inPad || !!document.activeElement?.closest(".files");
    const inTerminal = !!document.activeElement?.closest(".terminal");
    if (action.do === "split" && inEditor) return; // the editor has its own use for these keys
    if (action.do === "focus" && !inTerminal) return;
    if (action.do === "read" && (inTerminal || inPad || !files?.readable)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat && action.do !== "cycle") return;
    if (action.do === "close") return closeCurrent();
    if (action.do !== "pad" || inPad) mapOpen = false; // it covers the terminals these act on
    if (action.do === "read") files?.toggleReading();
    else if (action.do === "new") sessions.open("Shell");
    else if (action.do === "split") sessions.open("Shell", action.direction);
    else if (action.do === "focus") panel?.focusSide(action.side);
    else if (action.do === "tab") sessions.show(sessions.tabs[action.index]);
    else if (action.do === "cycle") sessions.cycle(action.by);
    else if (inPad) void sessions.focus();
    else void togglePad(true);
  }

  onMount(() => {
    const unlisten = getCurrentWindow().onCloseRequested(async (event) => {
      if (!(await mayLeave())) event.preventDefault();
    });
    const unlistenClose = listen("close-current", closeCurrent); // from the macOS menu
    void (async () => {
      const startup = await invoke<{ project: string | null; bench: boolean }>("startup");
      ready = true;
      bench = startup.bench;
      if (bench) {
        await tick();
        const { measure } = await import("./bench");
        const lines: string[] = [];
        await measure(host!, startup.project ?? "/", (line) => lines.push(line));
        await invoke("bench_done", { report: lines.join("\n") });
      } else if (startup.project) await openProject(startup.project);
      else picking = true;
    })();
    return () => void Promise.all([unlisten, unlistenClose]).then((all) => all.forEach((stop) => stop()));
  });
</script>

<svelte:window bind:innerWidth={windowWidth} bind:innerHeight={windowHeight} onfocus={() => { project?.refresh(); pad?.changed(null); }} onkeydowncapture={onkeydown} />

{#if picking && ready}
  <div class="cover"><Picker {problem} onOpen={openProject} onCancel={project ? () => (picking = false) : undefined} /></div>
{/if}

<!-- Hidden and not removed while picking, so the terminals keep running. -->
<div class="app" inert={picking}>
  <header>
    <button onclick={() => (picking = true)} title="Switch project">{project?.name ?? "Open a project"} ▾</button>
    {#if git}
      <span class="branch" title="Git branch">
        {git.status.branch}
        {#if git.status.ahead}<span title="Commits to push">↑{git.status.ahead}</span>{/if}
        {#if git.status.behind}<span title="Commits to pull">↓{git.status.behind}</span>{/if}
      </span>
      <span class="count">{git.count ? `${git.count} changed` : "No changes"}</span>
    {:else if project && !project.problem}
      <span class="count">Not a git repository</span>
    {/if}
    <span class="space"></span>
    <select aria-label="Theme" title="Colours" bind:value={() => theme.current.name, setTheme}>
      {#each THEMES as { name }}<option>{name}</option>{/each}
    </select>
    {#if docker?.files.length}
      <button class="toggle" aria-pressed={mapOpen} title="{mapOpen ? 'Hide' : 'Show'} the map of Docker services" onclick={() => (mapOpen ? closeMap() : (mapOpen = true))}>Docker</button>
    {/if}
    {#if pad}
      <button class="toggle" aria-pressed={padOpen} title="{padOpen ? 'Hide' : 'Show'} the scratch pad ({isMac ? '⌘J' : 'Ctrl+Shift+J'})" onclick={() => togglePad(!padOpen)}>Scratch pad</button>
    {/if}
  </header>
  <div class="body">
    {#if project && files}
      {const open = $derived(files)}
      <nav style:width="{treeWidth}px">
        {#key project}
          <Tree {project} selected={files.active?.path ?? null} onOpen={(path, keep) => { mapOpen = false; void open.open(path, keep); }} />
        {/key}
      </nav>
      <Splitter label="File tree width" direction="vertical" bind:value={treeWidth} min={140} max={windowWidth - 300} />
    {/if}
    <div class="center">
      <!-- Covered and not removed, so the terminals keep running. -->
      <div class="main" inert={mapOpen}>
        {#if files?.list.length}
          <div class="files" style:height="{editorHeight}px">
            {#key files}<Editor {files} />{/key}
          </div>
          <Splitter label="Editor height" direction="horizontal" bind:value={editorHeight} min={120} max={windowHeight - 200} />
        {/if}
        <div class="terminal">
          {#if bench}<div class="bench" bind:this={host}></div>{/if}
          {#key sessions}{#if sessions}<TerminalPanel {sessions} bind:this={panel} />{/if}{/key}
        </div>
      </div>
      {#if mapOpen && docker}
        <div class="map">{#key docker}<DockerMap {docker} onClose={closeMap} />{/key}</div>
      {/if}
    </div>
    {#if padOpen && pad && sessions}
      <Splitter
        label="Scratch pad width" direction="vertical" min={treeWidth + 300} max={windowWidth - 240}
        bind:value={() => windowWidth - padWidth, (left) => (padWidth = windowWidth - left)}
      />
      <aside class="pad" style:width="{padWidth}px">
        {#key pad}<ScratchPad {pad} {sessions} onSend={send} onClose={() => togglePad(false)} />{/key}
      </aside>
    {/if}
  </div>
  {#if project?.problem}<footer role="status">{project.problem}</footer>{/if}
</div>
<Dialog />

<style>
  .cover { position: fixed; inset: 0; z-index: 2; background: var(--bg); }
  .app { height: 100%; display: flex; flex-direction: column; }
  header, footer { display: flex; align-items: center; gap: 8px; padding: 6px 10px; background: var(--bar); flex: none; }
  header { border-bottom: 1px solid var(--line); }
  footer { border-top: 1px solid var(--line); color: var(--muted); overflow-wrap: anywhere; }
  .branch { margin-left: 6px; font-family: var(--mono); font-size: 12px; }
  .count { color: var(--muted); }
  .space { flex: 1; }
  header select { padding-left: 6px; color: var(--muted); border-color: transparent; background-color: transparent; }
  .toggle[aria-pressed="true"] { background: var(--selection); }
  .body { flex: 1; min-height: 0; display: flex; }
  nav { flex: none; background: var(--bar); }
  .center { flex: 1; min-width: 0; position: relative; }
  .main { height: 100%; display: flex; flex-direction: column; }
  .map { position: absolute; inset: 0; z-index: 2; }
  .files { flex: none; min-height: 0; }
  .pad { flex: none; max-width: 60%; min-width: 0; }
  .terminal { flex: 1; min-height: 0; }
  .bench { height: 100%; padding: 6px 0 0 8px; overflow: hidden; }
</style>
