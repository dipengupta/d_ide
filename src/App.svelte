<script lang="ts">
  import { invoke } from "@tauri-apps/api/core";
  import { onMount } from "svelte";
  import { measure } from "./bench";
  import { TerminalSession, type Renderer } from "./terminal";

  let host: HTMLDivElement;
  let session: TerminalSession | undefined;
  let cwd = $state("");
  let renderer = $state<Renderer>("webgl");
  let status = $state("");
  let results = $state<string[]>([]);
  let measuring = $state(false);

  async function open(name: string, command?: string) {
    session?.dispose();
    const next = new TerminalSession(host, {
      cwd,
      command,
      renderer,
      onExit: (code) => (status = `${name} ended (exit code ${code})`),
    });
    session = next;
    next.term.focus();
    status = `${name}, drawn with ${next.renderer === "webgl" ? "WebGL" : "DOM"}`;
    try {
      await next.start();
    } catch (error) {
      status = String(error);
    }
  }

  async function runMeasure() {
    session?.dispose();
    session = undefined;
    measuring = true;
    results = [];
    status = "Measuring, about 30 seconds. Keep this window visible.";
    await measure(host, cwd, (line) => results.push(line));
    status = "Measurement finished";
    measuring = false;
  }

  onMount(async () => {
    const startup = await invoke<{ cwd: string; bench: boolean }>("startup");
    cwd = startup.cwd;
    if (startup.bench) {
      await runMeasure();
      await invoke("bench_done", { report: results.join("\n") });
    } else {
      await open("Shell");
    }
  });
</script>

<div class="app">
  <header>
    <button disabled={measuring} onclick={() => open("Shell")}>Shell</button>
    <button disabled={measuring} onclick={() => open("Claude", "claude")}>Claude</button>
    <button disabled={measuring} onclick={() => open("Codex", "codex")}>Codex</button>
    <label class="folder">Folder <input bind:value={cwd} disabled={measuring} spellcheck="false" /></label>
    <label>
      Drawing
      <select bind:value={renderer} disabled={measuring}>
        <option value="webgl">WebGL</option>
        <option value="dom">DOM</option>
      </select>
    </label>
    <button disabled={measuring} onclick={runMeasure}>Measure</button>
  </header>
  <div class="terminal" bind:this={host}></div>
  {#if results.length}<pre>{results.join("\n")}</pre>{/if}
  <footer role="status">{status}</footer>
</div>

<style>
  .app { height: 100%; display: flex; flex-direction: column; }
  header, footer { display: flex; align-items: center; gap: 8px; padding: 6px 10px; background: var(--bar); }
  header { border-bottom: 1px solid var(--line); }
  footer { border-top: 1px solid var(--line); color: var(--muted); }
  .terminal { flex: 1; min-height: 0; padding: 6px 0 0 8px; overflow: hidden; }
  .folder { flex: 1; display: flex; align-items: center; gap: 6px; }
  input { flex: 1; min-width: 0; }
  button, input, select {
    font: inherit; color: var(--text); background: var(--bg);
    border: 1px solid var(--line); border-radius: 5px; padding: 3px 10px;
  }
  button:hover:enabled { border-color: var(--accent); }
  button:disabled { opacity: 0.5; }
  :is(button, input, select):focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
  label { color: var(--muted); }
  pre { margin: 0; padding: 8px 10px; background: var(--bar); border-top: 1px solid var(--line); }
</style>
