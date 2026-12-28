<script lang="ts">
  import Editor from "./Editor.svelte";
  import type { Files } from "./files.svelte";
  import type { Sessions } from "./sessions.svelte";
  import { isMac } from "./terminal";

  let { pad, sessions, onSend, onClose }: { pad: Files; sessions: Sessions; onSend: (text: string) => void; onClose: () => void } = $props();
  const open = $derived(sessions.panes.filter((p) => !p.ended));
</script>

<div class="all">
  <div class="bar">
    <strong>Scratch pad</strong>
    <select
      aria-label="Paste into" title="The terminal that gets the text" disabled={!open.length}
      bind:value={() => sessions.target?.id ?? 0, (id) => sessions.aimAt(id)}
    >
      {#if !sessions.target}<option value={0} disabled>No agent</option>{/if}
      {#each open as pane (pane.id)}<option value={pane.id}>{pane.name}</option>{/each}
    </select>
    <button title="Pastes the selected text, or all of it, without sending it" onclick={() => onSend(pad.text())}>Paste {isMac ? "⌘↵" : "Ctrl+↵"}</button>
    <button class="close" aria-label="Hide the scratch pad" title="Hide ({isMac ? '⌘W' : 'Ctrl+Shift+W'})" onclick={onClose}>×</button>
  </div>
  <div class="text"><Editor files={pad} label="Scratch pad" tabs={false} /></div>
</div>

<style>
  .all { height: 100%; display: flex; flex-direction: column; }
  .bar { flex: none; display: flex; align-items: center; gap: 6px; height: 31px; padding: 0 4px 0 12px; background: var(--bar); border-bottom: 1px solid var(--line); }
  strong { flex: 1; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  select { min-width: 0; max-width: 130px; padding: 1px 22px 1px 8px; }
  .bar button { flex: none; padding: 1px 8px; }
  .bar .close { border: 0; background: none; color: var(--muted); }
  .close:hover { color: var(--text); }
  .text { flex: 1; min-height: 0; }
</style>
