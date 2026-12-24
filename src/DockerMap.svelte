<script lang="ts">
  import { onMount } from "svelte";
  import type { Docker, Port } from "./docker.svelte";
  import { around, draw, idOf } from "./graph";
  import { dialog } from "./question.svelte";
  import { summary } from "./status";

  let { docker, onClose }: { docker: Docker; onClose: () => void } = $props();
  onMount(() => docker.watch());

  let picked = $state<string | null>(null);
  let pointed = $state<string | null>(null);
  let room = $state(0);

  const services = $derived(docker.project?.services ?? []);
  const graph = $derived(draw(services.map((s) => ({
    name: s.name,
    needs: s.needs.map((n) => n.service),
    networks: s.networks,
    volumes: s.mounts.flatMap((m) => (m.volume && m.source ? [m.source] : [])),
  }))));
  /** Shrinks to fit, but never so far that it cannot be read. */
  const scale = $derived(graph.width ? Math.max(0.7, Math.min(1, room / graph.width)) : 1);
  const byName = $derived(new Map(services.map((s) => [s.name, s])));
  const chosen = $derived(services.find((s) => idOf("service", s.name) === picked));
  const center = $derived([pointed, picked].find((id) => id && graph.nodes.some((n) => n.id === id)));
  const near = $derived(center ? around(graph, center) : null);

  const own = (name: string) => (docker.containers ?? []).filter((c) => c.service === name);
  const short = (p: Port) => {
    const both = p.published === p.target ? p.target : `${p.published ?? "any"}→${p.target}`;
    return `${p.address ? `${p.address}:` : ""}${both}${p.protocol === "tcp" ? "" : `/${p.protocol}`}`;
  };
  const from = (folder: string | null) => `built from ${folder === "." ? "the project folder" : folder}`;
  const ports = (all: Port[]) => all.slice(0, 2).map(short).join(", ") + (all.length > 2 ? ` +${all.length - 2}` : "");
  function onkeydown(e: KeyboardEvent) {
    if (e.key !== "Escape" || e.defaultPrevented || dialog.open || document.activeElement?.closest(".pad")) return;
    if (picked) picked = null;
    else onClose();
  }

  const pick = (id: string) => (picked = picked === id ? null : id);
</script>

<svelte:window {onkeydown} />

<section aria-label="Docker map" tabindex="-1" {@attach (map: HTMLElement) => map.focus()}>
  <div class="bar">
    <strong>Docker</strong>
    {#if docker.files.length > 1}
      <select aria-label="Compose file" bind:value={() => docker.file, (file) => { picked = null; if (file) docker.choose(file); }}>
        {#each docker.files as file}<option value={file}>{file}</option>{/each}
      </select>
    {:else}<span>{docker.file}</span>{/if}
    {#if docker.project && docker.project.files.length > 1}
      <span class="with">read together with {docker.project.files.filter((f) => f !== docker.file).join(", ")}</span>
    {/if}
    <span class="state" role="status">{docker.offline ? `No live status: ${docker.offline}` : ""}</span>
    <button class="close" aria-label="Close the Docker map" title="Close (Esc)" onclick={onClose}>×</button>
  </div>

  <div class="body">
    <div class="view" bind:clientWidth={room}>
      {#if docker.problem}
        <div class="message" role="alert"><strong>This file could not be read</strong><pre>{docker.problem}</pre></div>
      {:else if !docker.file}
        <p class="message">There is no compose file in this project any more.</p>
      {:else if !docker.project}
        <p class="message">Reading {docker.file}…</p>
      {:else if !services.length}
        <p class="message">This file has no services.</p>
      {:else}
        <div class="graph" style:width="{graph.width}px" style:height="{graph.height}px" style:zoom={scale}>
          <svg width={graph.width} height={graph.height} aria-hidden="true">
            <defs>
              {#each ["plain", "lit"] as look}
                <marker id="arrow-{look}" class={look} viewBox="0 0 8 8" refX="7.5" refY="4" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 0.5L7.5 4L0 7.5z" /></marker>
              {/each}
            </defs>
            {#each graph.edges as edge}
              {const lit = $derived(edge.from === center || edge.to === center)}
              <path class={["edge", edge.kind, { lit, dim: near && !lit }]} d={edge.path} marker-end={edge.kind === "needs" ? `url(#arrow-${lit ? "lit" : "plain"})` : undefined} />
            {/each}
          </svg>
          {#each graph.nodes as node (node.id)}
            {const service = $derived(node.kind === "service" ? byName.get(node.name) : undefined)}
            {const now = $derived(docker.containers && summary(own(node.name)))}
            <button
              class={["node", node.kind, { dim: near && !near.has(node.id), picked: picked === node.id }]} aria-pressed={picked === node.id}
              style:left="{node.x}px" style:top="{node.y}px" style:width="{node.width}px" style:height="{node.height}px"
              onclick={() => pick(node.id)} onpointerenter={() => (pointed = node.id)} onpointerleave={() => (pointed = null)}
            >
              {#if service}
                <b title={service.name}>{service.name}</b>
                {#if now}<span class={["now", now.tone]}>{now.label}</span>{/if}
                <span class="about">{service.about ?? ""}</span>
                <span class="image">{service.image ?? from(service.build)}</span>
                <span class="ports">{service.ports.length ? ports(service.ports) : service.profiles.length ? `only with profile ${service.profiles.join(", ")}` : ""}</span>
              {:else}
                <span class="shared">{node.kind} <b>{node.name}</b></span>
              {/if}
            </button>
          {/each}
        </div>
      {/if}
    </div>

    {#if chosen}
      <aside aria-label="About {chosen.name}">
        <h2>{chosen.name}</h2>
        {#if chosen.about}<p>{chosen.about}{#if chosen.guessed}{" "}<small>(guessed from its image or command)</small>{/if}</p>{/if}
        <dl>
          {#if docker.containers}
            <dt>Containers</dt>
            {#each own(chosen.name) as c (c.name)}<dd>{c.name}<br /><small>{c.status}</small></dd>{:else}<dd>Not started</dd>{/each}
          {/if}
          {#if chosen.image}<dt>Image</dt><dd>{chosen.image}</dd>{/if}
          {#if chosen.build}<dt>Built from</dt><dd>{chosen.build === "." ? "the project folder" : chosen.build}</dd>{/if}
          {#if chosen.ports.length}<dt>Ports, this computer → container</dt>{#each chosen.ports as p}<dd>{short(p)}</dd>{/each}{/if}
          {#if chosen.needs.length}<dt>Needs</dt>{#each chosen.needs as n}<dd>{n.service}{n.until ? ` (waits until ${n.until})` : ""}</dd>{/each}{/if}
          {#if chosen.networkMode || chosen.networks.length}<dt>Networks</dt><dd>{chosen.networkMode ?? chosen.networks.join(", ")}</dd>{/if}
          {#if chosen.mounts.length}
            <dt>Volumes and folders</dt>
            {#each chosen.mounts as m}<dd>{m.source ?? "unnamed"} → {m.target}<small>{m.volume ? "" : " folder"}{m.readOnly ? " read-only" : ""}</small></dd>{/each}
          {/if}
          {#if chosen.profiles.length}<dt>Only with profile</dt><dd>{chosen.profiles.join(", ")}</dd>{/if}
          {#if chosen.environment.length}<dt>Environment <small>(values hidden)</small></dt>{#each chosen.environment as name}<dd class="name">{name}</dd>{/each}{/if}
        </dl>
      </aside>
    {/if}
  </div>
</section>

<style>
  section { outline: none; height: 100%; display: flex; flex-direction: column; background: var(--bg); }
  .bar { flex: none; display: flex; align-items: center; gap: 10px; height: 31px; padding: 0 4px 0 12px; background: var(--bar); border-bottom: 1px solid var(--line); color: var(--muted); white-space: nowrap; }
  .bar strong { color: var(--text); font-weight: 500; }
  .bar select { min-width: 0; max-width: 320px; padding: 1px 4px; }
  .with { overflow: hidden; text-overflow: ellipsis; }
  .state { margin-left: auto; flex: none; max-width: 50%; overflow: hidden; text-overflow: ellipsis; }
  .close { flex: none; padding: 1px 8px; border: 0; background: none; color: var(--muted); }
  .close:hover { color: var(--text); }
  .body { flex: 1; min-height: 0; display: flex; }
  .view { flex: 1; min-width: 0; overflow: auto; display: flex; }
  .graph { position: relative; flex: none; margin: auto; }
  svg { position: absolute; inset: 0; }
  .edge { fill: none; stroke: var(--git-ignored); stroke-width: 1.3; transition: opacity 0.12s; }
  .edge.volume { stroke-dasharray: 5 4; stroke: var(--code-number); }
  .edge.network { stroke-dasharray: 2 4; stroke: var(--code-type); }
  .edge.volume, .edge.network { opacity: 0.55; }
  .edge.lit { stroke-width: 2; opacity: 1; }
  .edge.needs.lit { stroke: var(--accent); }
  .plain { fill: var(--git-ignored); }
  .lit { fill: var(--accent); }
  .edge.lit { fill: none; }
  .dim, .edge.dim { opacity: 0.2; }
  .node { position: absolute; display: flex; flex-direction: column; gap: 1px; padding: 8px 12px; text-align: left; background: var(--bar); border-radius: 8px; transition: opacity 0.12s; }
  .node span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .node.picked { border-color: var(--accent); }
  .node.volume, .node.network { padding: 0 12px; border-radius: 15px; border-style: dashed; justify-content: center; text-align: center; font-size: 12px; }
  .node.volume { border-color: var(--code-number); }
  .node.network { border-color: var(--code-type); }
  .shared, .image, .ports { color: var(--muted); }
  .shared b { color: var(--text); font-weight: 500; }
  .node > b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .now { font-size: 12px; }
  .now::before { content: ""; display: inline-block; width: 7px; height: 7px; margin-right: 5px; border-radius: 50%; background: currentColor; }
  .good { color: var(--git-new); }
  .busy { color: var(--code-number); }
  .bad { color: var(--git-conflicted); }
  .off { color: var(--muted); }
  .image, .ports { font-size: 12px; }
  .ports { font-family: var(--mono); font-size: 11px; }
  aside { flex: none; width: 270px; overflow-y: auto; padding: 14px 16px; border-left: 1px solid var(--line); background: var(--bar); user-select: text; -webkit-user-select: text; }
  h2 { margin: 0 0 6px; font-size: 15px; }
  aside p { margin: 0; }
  small { color: var(--muted); font-size: 12px; }
  dl { margin: 0; }
  dt { margin: 14px 0 3px; color: var(--muted); font-size: 12px; }
  dd { margin: 0 0 3px; overflow-wrap: anywhere; }
  .name { font: 12px var(--mono); }
  .message { margin: auto; padding: 20px; max-width: 600px; color: var(--muted); }
  .message strong { color: var(--text); }
  pre { white-space: pre-wrap; overflow-wrap: anywhere; font: 12px var(--mono); }
</style>
