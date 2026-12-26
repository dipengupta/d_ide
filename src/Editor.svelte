<script lang="ts">
  import { untrack } from "svelte";
  import type { Files } from "./files.svelte";
  import Reader from "./Reader.svelte";
  import { isMac } from "./terminal";

  interface Props {
    files: Files;
    label?: string;
    /** Off where there is only ever one file. */
    tabs?: boolean;
  }
  let { files, label = "Editor", tabs = true }: Props = $props();
  const active = $derived(files.active);
  const reading = $derived(files.reading && files.readable);

  // Untracked: the editor stays when the active file changes.
  const editor = (host: HTMLElement) => untrack(() => files.attach(host));
</script>

<section aria-label={label}>
  {#if tabs}<div class="top"><div class="tabs">
    {#each files.list as file (file)}
      <div class={["tab", { active: file === active }]}>
        <button
          class={["name", { preview: file.preview }]} title={file.path} aria-pressed={file === active}
          onclick={() => { files.show(file); void files.focus(); }} ondblclick={() => (file.preview = false)}
          onauxclick={(e) => { if (e.button === 1) void files.close(file); }}
        >{file.name}</button>
        <button class="close" aria-label="Close {file.name}{file.dirty ? ' (unsaved)' : ''}" onclick={() => files.close(file)}>
          {#if file.dirty}<span class="unsaved">●</span>{/if}<span class="cross">×</span>
        </button>
      </div>
    {/each}
  </div>
  {#if files.readable}
    <button class="read" aria-pressed={reading} title="{reading ? 'Back to the text' : 'Show it formatted'} ({isMac ? '⇧⌘V' : 'Ctrl+Shift+M'})" onclick={() => files.toggleReading()}>Preview</button>
  {/if}</div>{/if}

  {#if active?.conflict === "changed"}
    <div class="notice" role="alert">
      <span>This file changed on disk while you had unsaved edits.</span>
      <button onclick={() => files.reload(active)}>Load the new version</button>
      <button onclick={() => files.keepMine(active)}>Keep my edits</button>
    </div>
  {:else if active?.conflict === "deleted"}
    <div class="notice" role="alert">
      <span>This file was deleted on disk.</span>
      {#if !active.notice}<button onclick={() => files.save(active)}>Save it again</button>{/if}
    </div>
  {:else if active?.error}
    <div class="notice" role="alert"><span>{active.error}</span></div>
  {/if}

  <!-- Covered and not hidden by the formatted page, so it keeps its place. -->
  <div class={["body", { hidden: !!active?.notice }]}>
    <div class="editor" inert={reading} {@attach editor}></div>
    {#if reading && active}<div class="page">{#key active}<Reader {files} file={active} />{/key}</div>{/if}
  </div>
  {#if active?.notice}<p>{active.notice}</p>{/if}
</section>

<style>
  section { height: 100%; display: flex; flex-direction: column; min-width: 0; }
  .top { display: flex; align-items: center; flex: none; background: var(--bar); border-bottom: 1px solid var(--line); }
  .tabs { display: flex; flex: 1; min-width: 0; overflow-x: auto; scrollbar-width: none; }
  .read { flex: none; margin: 0 6px; padding: 1px 8px; }
  .read[aria-pressed="true"] { background: var(--selection); }
  .tab { display: flex; flex: none; border-right: 1px solid var(--line); color: var(--muted); }
  .tab.active { background: var(--bg); color: var(--text); }
  .tab button { border: 0; background: none; border-radius: 0; color: inherit; }
  .name { padding: 6px 4px 6px 12px; }
  .preview { font-style: italic; }
  .close { display: grid; place-items: center; width: 24px; padding: 0; }
  .close > span { grid-area: 1 / 1; }
  .close:hover { color: var(--text); }
  .unsaved { font-size: 10px; color: var(--accent); }
  .unsaved + .cross { opacity: 0; }
  .tab:hover .unsaved, .close:focus-visible .unsaved { opacity: 0; }
  .tab:hover .cross, .close:focus-visible .cross { opacity: 1; }
  .notice { display: flex; align-items: center; gap: 8px; padding: 6px 12px; background: var(--warn); border-bottom: 1px solid var(--line); }
  .notice span { flex: 1; overflow-wrap: anywhere; }
  .body { flex: 1; min-height: 0; position: relative; }
  .editor { height: 100%; }
  .page { position: absolute; inset: 0; z-index: 1; }
  .hidden { display: none; }
  p { padding: 0 16px; color: var(--muted); overflow-wrap: anywhere; }
</style>
