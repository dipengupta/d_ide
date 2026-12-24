<script lang="ts">
  import { invoke } from "@tauri-apps/api/core";
  import { getCurrentWindow } from "@tauri-apps/api/window";
  import { onMount, tick } from "svelte";
  import Dialog from "./Dialog.svelte";
  import { choose } from "./question.svelte";
  import Editor from "./Editor.svelte";
  import { Files } from "./files.svelte";
  import Picker from "./Picker.svelte";
  import { Project } from "./project.svelte";
  import Splitter from "./Splitter.svelte";
  import { TerminalSession } from "./terminal";
  import Tree from "./Tree.svelte";

  let host = $state<HTMLDivElement>();
  let project = $state.raw<Project | null>(null);
  let files = $state.raw<Files | null>(null);
  let picking = $state(false);
  let problem = $state<string | null>(null);
  let status = $state("");
  let ready = $state(false);

  let session: TerminalSession | undefined;
  let agent = $state<string | null>(null); // the agent running now, if any

  const stored = (key: string, fallback: number) => Number(localStorage.getItem(key)) || fallback;
  let treeWidth = $state(stored("treeWidth", 260));
  let editorHeight = $state(stored("editorHeight", 380));
  let windowWidth = $state(1200);
  let windowHeight = $state(800);
  $effect(() => localStorage.setItem("treeWidth", String(treeWidth)));
  $effect(() => localStorage.setItem("editorHeight", String(editorHeight)));

  const git = $derived(project?.git);

  // Cmd+Q on macOS never reaches this window, so the backend has to know.
  const unsaved = $derived(!!files?.unsaved.length);
  $effect(() => void invoke("set_unsaved", { unsaved }));

  async function mayEndAgent(): Promise<boolean> {
    if (!agent) return true;
    return !!(await choose(`End the ${agent} session?`, `${agent} is running in the terminal, and this closes it.`, [
      { value: "end", label: "End session" },
    ]));
  }

  async function mayCloseFiles(): Promise<boolean> {
    for (const file of files?.unsaved ?? []) {
      if (!(await files!.close(file))) return false;
    }
    return true;
  }

  async function openProject(path: string) {
    if (path === project?.root) return void (picking = false);
    if (!(await mayEndAgent()) || !(await mayCloseFiles())) return;
    problem = null;
    try {
      const next = await Project.open(path);
      const nextFiles = new Files(next.root);
      next.onFiles = (paths) => nextFiles.changed(paths);
      project?.close();
      project = next;
      files = nextFiles;
      picking = false;
      void getCurrentWindow().setTitle(`${next.name} - d_ide`).catch(() => {});
      await startTerminal("Shell");
    } catch (error) {
      problem = String(error);
      picking = true;
    }
  }

  async function startTerminal(name: string, command?: string) {
    if (!project || !host) return;
    session?.dispose();
    agent = command ? name : null;
    status = "";
    const next = new TerminalSession(host, {
      cwd: project.root,
      command,
      renderer: "webgl",
      onExit: (code) => {
        agent = null;
        status = `${name} ended${code ? ` (exit code ${code})` : ""}`;
      },
    });
    session = next;
    await tick(); // the picker may still cover the terminal
    next.term.focus();
    try {
      await next.start();
    } catch (error) {
      agent = null;
      status = String(error);
    }
  }

  async function replaceTerminal(name: string, command?: string) {
    if (await mayEndAgent()) await startTerminal(name, command);
  }

  onMount(() => {
    const unlisten = getCurrentWindow().onCloseRequested(async (event) => {
      if (!(await mayCloseFiles())) event.preventDefault();
    });
    void (async () => {
      const startup = await invoke<{ project: string | null; bench: boolean }>("startup");
      ready = true;
      if (startup.bench) {
        const { measure } = await import("./bench");
        const lines: string[] = [];
        await measure(host!, startup.project ?? "/", (line) => lines.push(line));
        await invoke("bench_done", { report: lines.join("\n") });
      } else if (startup.project) await openProject(startup.project);
      else picking = true;
    })();
    return () => void unlisten.then((stop) => stop());
  });
</script>

<svelte:window bind:innerWidth={windowWidth} bind:innerHeight={windowHeight} onfocus={() => project?.refresh()} />

{#if picking && ready}
  <div class="cover"><Picker {problem} onOpen={openProject} onCancel={project ? () => (picking = false) : undefined} /></div>
{/if}

<!-- Hidden and not removed while picking, so the terminal keeps running. -->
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
    <button onclick={() => replaceTerminal("Shell")}>Shell</button>
    <button onclick={() => replaceTerminal("Claude", "claude")}>Claude</button>
    <button onclick={() => replaceTerminal("Codex", "codex")}>Codex</button>
  </header>
  <div class="body">
    {#if project && files}
      {const open = $derived(files)}
      <nav style:width="{treeWidth}px">
        {#key project}
          <Tree {project} selected={files.active?.path ?? null} onOpen={(path, keep) => open.open(path, keep)} />
        {/key}
      </nav>
      <Splitter label="File tree width" direction="vertical" bind:value={treeWidth} min={140} max={windowWidth - 300} />
    {/if}
    <div class="main">
      {#if files?.list.length}
        <div class="files" style:height="{editorHeight}px">
          {#key files}<Editor {files} />{/key}
        </div>
        <Splitter label="Editor height" direction="horizontal" bind:value={editorHeight} min={120} max={windowHeight - 200} />
      {/if}
      <div class="terminal" bind:this={host}></div>
    </div>
  </div>
  {#if status || project?.problem}<footer role="status">{[status, project?.problem].filter(Boolean).join(" · ")}</footer>{/if}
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
  .body { flex: 1; min-height: 0; display: flex; }
  nav { flex: none; background: var(--bar); }
  .main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
  .files { flex: none; min-height: 0; }
  .terminal { flex: 1; min-height: 0; padding: 6px 0 0 8px; overflow: hidden; }
</style>
