<script lang="ts">
  import type { Kind } from "./git";
  import type { Project, Row } from "./project.svelte";

  interface Props {
    project: Project;
    selected: string | null;
    onOpen: (path: string, keep: boolean) => void;
  }
  let { project, selected, onOpen }: Props = $props();

  const HEIGHT = 24;
  const EXTRA = 8;
  // Colour is never the only sign of a state.
  const LETTERS: Partial<Record<Kind, [string, string]>> = {
    conflicted: ["!", "conflicted"], modified: ["M", "modified"], staged: ["S", "staged"], new: ["N", "new"],
  };

  let view: HTMLDivElement;
  let top = $state(0);
  let height = $state(600);
  let focused = $state<string | null>(null);

  // Only rows on screen exist, so a folder with thousands of files stays quick.
  const first = $derived(Math.max(0, Math.floor(top / HEIGHT) - EXTRA));
  const visible = $derived(project.rows.slice(first, first + Math.ceil(height / HEIGHT) + EXTRA * 2));
  const current = $derived(Math.max(0, project.rows.findIndex((r) => r.path === (focused ?? selected))));

  function activate(row: Row, keep = false) {
    focused = row.path;
    if (row.dir) void project.toggle(row.path);
    else onOpen(row.path, keep);
  }

  function moveTo(index: number) {
    const at = Math.min(project.rows.length - 1, Math.max(0, index));
    if (!project.rows[at]) return;
    focused = project.rows[at].path;
    if (at * HEIGHT < view.scrollTop) view.scrollTop = at * HEIGHT;
    else if ((at + 1) * HEIGHT > view.scrollTop + height) view.scrollTop = (at + 1) * HEIGHT - height;
  }

  function onkeydown(e: KeyboardEvent) {
    const row = project.rows[current];
    if (!row || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "ArrowDown") moveTo(current + 1);
    else if (e.key === "ArrowUp") moveTo(current - 1);
    else if (e.key === "Home") moveTo(0);
    else if (e.key === "End") moveTo(project.rows.length - 1);
    else if (e.key === "ArrowRight" && row.dir) row.open ? moveTo(current + 1) : void project.toggle(row.path);
    else if (e.key === "ArrowLeft") row.open ? void project.toggle(row.path) : moveTo(project.parentRow(row) < 0 ? current : project.parentRow(row));
    else if (e.key === "Enter" || e.key === " ") activate(row, e.key === "Enter");
    else return;
    e.preventDefault();
  }
</script>

<div
  class="tree" role="tree" tabindex="0" aria-label="Files in {project.name}"
  aria-activedescendant={project.rows.length ? `row-${current}` : undefined}
  bind:this={view} bind:clientHeight={height}
  onscroll={() => (top = view.scrollTop)} {onkeydown}
>
  <div style:height="{project.rows.length * HEIGHT}px">
    {#each visible as row, i (row.path)}
      {const kind = $derived(project.git?.of(row.path))}
      {const letter = $derived(!row.dir && kind ? LETTERS[kind] : undefined)}
      <!-- The tree itself handles the keyboard. -->
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <div
        class={["row", kind, { selected: row.path === selected, current: first + i === current }]} id="row-{first + i}" role="treeitem" tabindex="-1"
        aria-level={row.depth + 1} aria-selected={row.path === selected} aria-expanded={row.dir ? row.open : undefined}
        style:top="{(first + i) * HEIGHT}px" style:padding-left="{8 + row.depth * 14}px" title={row.path}
        onclick={() => { view.focus(); activate(row); }}
        ondblclick={() => { if (!row.dir) onOpen(row.path, true); }}
      >
        <span class={["arrow", { open: row.open }]} aria-hidden="true">{row.dir ? "›" : ""}</span>
        <span class="name">{row.name}</span>
        {#if letter}<span class="letter" title={letter[1]} aria-label={letter[1]}>{letter[0]}</span>{/if}
        {#if row.dir && kind && kind !== "ignored"}<span class="dot" title="Contains changes" aria-label="contains changes"></span>{/if}
      </div>
    {/each}
  </div>
  {#if !project.rows.length}<p>This folder is empty.</p>{/if}
</div>

<style>
  .tree { height: 100%; overflow: auto; position: relative; outline: none; }
  .tree > div { position: relative; }
  .row {
    position: absolute; left: 0; right: 0; height: 24px; padding-right: 10px;
    display: flex; align-items: center; gap: 4px; cursor: default; user-select: none; -webkit-user-select: none;
  }
  .row:hover { background: var(--hover); }
  .row.selected { background: var(--selection); }
  .tree:focus-visible .row.current { box-shadow: inset 0 0 0 1px var(--accent); }
  .arrow { width: 12px; flex: none; text-align: center; color: var(--muted); font-size: 16px; line-height: 1; }
  .arrow.open { transform: rotate(90deg); }
  .name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .letter { font: 600 11px var(--mono); }
  .dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
  .modified, .deleted { color: var(--git-modified); }
  .staged { color: var(--git-staged); }
  .new { color: var(--git-new); }
  .conflicted { color: var(--git-conflicted); }
  .ignored { color: var(--git-ignored); }
  p { padding: 8px 14px; color: var(--muted); }
</style>
