<script lang="ts">
  import { untrack } from "svelte";
  import { arrange, neighbour, type Direction, type Side } from "./layout";
  import { KINDS, type Pane, type Sessions, type Tab } from "./sessions.svelte";
  import Splitter from "./Splitter.svelte";
  import { isMac } from "./terminal";
  import { theme } from "./theme.svelte";

  let { sessions }: { sessions: Sessions } = $props();

  const MIN = 80;
  let width = $state(0);
  let height = $state(0);
  const active = $derived(sessions.active);
  const arranged = $derived(active && arrange(active.layout, { x: 0, y: 0, width, height }));
  const several = $derived(!!arranged && arranged.panes.size > 1);
  const keys = isMac
    ? { new: "⌘T", right: "⌘D", down: "⇧⌘D", close: "⌘W" }
    : { new: "Ctrl+Shift+T", right: "Ctrl+Shift+E", down: "Ctrl+Shift+O", close: "Ctrl+Shift+W" };

  export function focusSide(side: Side) {
    const next = active && arranged && neighbour(arranged.panes, active.focused, side);
    if (!active || !next) return;
    active.focused = next;
    void sessions.focus();
  }

  const run = (pane: Pane) => (host: HTMLElement) => untrack(() => sessions.attach(pane, host));

  // Hidden terminals keep running but give up their graphics context, because
  // the webview only allows a few.
  $effect(() => {
    for (const pane of sessions.panes) pane.session?.setVisible(!!arranged?.panes.has(pane.id));
  });

  $effect(() => {
    const colours = theme.current;
    for (const pane of untrack(() => sessions.panes)) pane.session?.setTheme(colours);
  });

  const label = (tab: Tab) => sessions.panesIn(tab).map((p) => p.name).join(" | ");
  const about = (tab: Tab) => sessions.panesIn(tab).map((p) => `${p.name}${p.ended ? " (ended)" : ""}${p.title ? `: ${p.title}` : ""}`).join("\n");
  const ended = (tab: Tab) => sessions.panesIn(tab).every((p) => p.ended);
</script>

{#snippet split(direction: Direction, text: string, key: string)}
  <button disabled={!active} title="{text} ({key})" aria-label={text} onclick={() => sessions.open("Shell", direction)}>
    <svg width="14" height="12" viewBox="0 0 14 12" fill="none" stroke="currentColor" aria-hidden="true">
      <rect x="0.5" y="0.5" width="13" height="11" rx="1.5" /><path d={direction === "right" ? "M7 0.5v11" : "M0.5 6h13"} />
    </svg>
  </button>
{/snippet}

<section aria-label="Terminals">
  <div class="bar">
    <div class="tabs">
      {#each sessions.tabs as tab (tab.id)}
        <div class={["tab", { active: tab === active, ended: ended(tab) }]}>
          <button
            class="name" title={about(tab)} aria-pressed={tab === active} onclick={() => sessions.show(tab)}
            onauxclick={(e) => { if (e.button === 1) void sessions.close(sessions.panesIn(tab)); }}
          >{label(tab)}</button>
          <button class="close" aria-label="Close {label(tab)}" onclick={() => sessions.close(sessions.panesIn(tab))}>×</button>
        </div>
      {/each}
    </div>
    <div class="new">
      {#each KINDS as kind}
        <button
          aria-label="New {kind}" title="New {kind} tab{kind === 'Shell' ? ` (${keys.new})` : ''}. Shift+click opens it beside the current terminal."
          onclick={(e) => sessions.open(kind, e.shiftKey ? "right" : undefined)}>+ {kind}</button>
      {/each}
      {@render split("right", "Split right", keys.right)}
      {@render split("down", "Split down", keys.down)}
    </div>
  </div>
  <div class="area" bind:clientWidth={width} bind:clientHeight={height}>
    {#each sessions.panes as pane (pane.id)}
      {const box = $derived(arranged?.panes.get(pane.id))}
      <div
        class={["pane", { focused: several && active?.focused === pane.id }]} role="group" aria-label={pane.name}
        style:display={box ? undefined : "none"}
        style:left="{box?.x}px" style:top="{box?.y}px" style:width="{box?.width}px" style:height="{box?.height}px"
        onfocusin={() => { if (box) sessions.used(pane); }}
      >
        <div class="host" {@attach run(pane)}></div>
        {#if several}
          <button class="end" title="Close {pane.name} ({keys.close})" aria-label="Close {pane.name}" onclick={() => sessions.close([pane])}>×</button>
        {/if}
      </div>
    {/each}
    {#if active && arranged}
      {#each arranged.dividers as { split, box, at } (split.id)}
        {const across = $derived(split.direction === "right")}
        {const size = $derived(across ? box.width : box.height)}
        <div
          class={["divider", { across }]}
          style:left="{box.x + (across ? at : 0)}px" style:top="{box.y + (across ? 0 : at)}px"
          style:width="{across ? 1 : box.width}px" style:height="{across ? box.height : 1}px"
        >
          <Splitter
            label="Terminal size" direction={across ? "vertical" : "horizontal"} min={MIN} max={size - MIN}
            bind:value={() => at, (value) => sessions.resize(active, split.id, value / size)}
          />
        </div>
      {/each}
    {/if}
    {#if !sessions.tabs.length}<p>No terminal is open. Start one with the buttons above.</p>{/if}
  </div>
</section>

<style>
  section { height: 100%; display: flex; flex-direction: column; min-width: 0; }
  .bar { display: flex; flex: none; background: var(--bar); border-bottom: 1px solid var(--line); }
  .tabs { flex: 1; min-width: 0; display: flex; overflow-x: auto; scrollbar-width: none; }
  .tab { display: flex; flex: none; border-right: 1px solid var(--line); color: var(--muted); }
  .tab.active { background: var(--bg); color: var(--text); }
  .tab.ended .name { text-decoration: line-through; }
  .tab button { border: 0; background: none; border-radius: 0; color: inherit; }
  .name { padding: 6px 4px 6px 12px; max-width: 260px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .close { width: 24px; padding: 0; }
  .close:hover { color: var(--text); }
  .new { flex: none; display: flex; align-items: center; padding: 0 6px; }
  .new button { display: flex; align-items: center; height: 24px; padding: 0 7px; border-color: transparent; background: none; color: var(--muted); }
  .new button:hover:enabled { color: var(--text); background: var(--hover); }
  .area { flex: 1; min-height: 0; position: relative; overflow: hidden; }
  .pane { position: absolute; padding: 6px 0 0 8px; overflow: hidden; }
  .pane.focused::before { content: ""; position: absolute; inset: 0 0 auto; height: 2px; background: var(--accent); }
  .host { width: 100%; height: 100%; overflow: hidden; }
  .end { position: absolute; top: 5px; right: 16px; z-index: 1; width: 22px; padding: 0; color: var(--muted); background: var(--bar); opacity: 0; }
  .pane:hover .end, .end:focus-visible { opacity: 1; }
  .divider { position: absolute; display: flex; flex-direction: column; }
  .divider.across { flex-direction: row; }
  p { padding: 0 16px; color: var(--muted); }
</style>
