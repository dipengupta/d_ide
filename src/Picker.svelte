<script lang="ts">
  import { invoke } from "@tauri-apps/api/core";
  import { open as pickFolder } from "@tauri-apps/plugin-dialog";
  import { onMount } from "svelte";

  interface Props {
    problem: string | null;
    onOpen: (path: string) => void;
    /** Set when there is a project to go back to. */
    onCancel?: () => void;
  }
  let { problem, onOpen, onCancel }: Props = $props();

  interface Recent { path: string; exists: boolean }
  let recents = $state.raw<Recent[]>([]);
  let loaded = $state(false);
  let query = $state("");
  let current = $state(0);
  let input: HTMLInputElement;

  const nameOf = (path: string) => path.split("/").pop() || path;
  const shown = $derived(recents.filter((r) => query.toLowerCase().split(/\s+/).every((word) => r.path.toLowerCase().includes(word))));

  const load = async () => {
    recents = await invoke<Recent[]>("recent_projects");
    loaded = true;
  };

  async function browse() {
    const path = await pickFolder({ directory: true, title: "Open a project folder" });
    if (path) onOpen(path);
  }

  async function forget(path: string) {
    await invoke("forget_project", { path });
    await load();
    input.focus();
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key === "Escape") onCancel?.();
    else if (e.target !== input) return;
    else if (e.key === "ArrowDown") current = Math.min(current + 1, shown.length - 1);
    else if (e.key === "ArrowUp") current = Math.max(current - 1, 0);
    else if (e.key === "Enter" && shown[current]?.exists) onOpen(shown[current].path);
    else return;
    e.preventDefault();
  }

  onMount(() => {
    input.focus();
    void load();
  });
</script>

<svelte:window {onkeydown} />

<main>
  <h1>Open a project</h1>
  <div class="top">
    <input bind:this={input} bind:value={query} oninput={() => (current = 0)} placeholder="Search recent projects" aria-label="Search recent projects" spellcheck="false" />
    <button class="primary" onclick={browse}>Open folder…</button>
    {#if onCancel}<button onclick={onCancel}>Back</button>{/if}
  </div>
  {#if problem}<p class="problem" role="alert">{problem}</p>{/if}
  <ul>
    {#each shown as recent, i (recent.path)}
      <li class={{ current: i === current }}>
        <button class="project" disabled={!recent.exists} onclick={() => onOpen(recent.path)}>
          <strong>{nameOf(recent.path)}</strong>
          <span>{recent.path}{recent.exists ? "" : " (folder not found)"}</span>
        </button>
        <button class="forget" aria-label="Remove {nameOf(recent.path)} from this list" title="Remove from this list" onclick={() => forget(recent.path)}>×</button>
      </li>
    {/each}
  </ul>
  {#if loaded && !shown.length}
    <p>{recents.length ? "No recent project matches." : "Projects you open will be listed here."}</p>
  {/if}
</main>

<style>
  main { width: min(640px, 92vw); max-height: 100%; margin: 0 auto; padding: 10vh 0 20px; display: flex; flex-direction: column; }
  h1 { margin: 0 0 14px; font-size: 20px; }
  .top { display: flex; gap: 8px; margin-bottom: 12px; }
  input { flex: 1; min-width: 0; padding: 6px 10px; }
  ul { list-style: none; margin: 0; padding: 2px; overflow-y: auto; }
  li { display: flex; border-radius: 7px; }
  li.current { background: var(--selection); }
  li:hover:not(.current) { background: var(--hover); }
  li button { border: 0; background: none; }
  .project { flex: 1; min-width: 0; display: flex; flex-direction: column; padding: 8px 12px; text-align: left; }
  .project span { color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .forget { width: 34px; color: var(--muted); font-size: 16px; }
  p { color: var(--muted); }
  .problem { margin: 0 0 12px; padding: 8px 12px; color: var(--text); background: var(--warn); border-radius: 7px; }
</style>
