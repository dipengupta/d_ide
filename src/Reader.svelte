<script lang="ts">
  import { invoke } from "@tauri-apps/api/core";
  import { openUrl } from "@tauri-apps/plugin-opener";
  import { onDestroy } from "svelte";
  import type { Files, OpenFile } from "./files.svelte";
  import { headingNames, target } from "./markdown";
  import type { Page } from "./page";
  import { isMac } from "./terminal";

  let { files, file }: { files: Files; file: OpenFile } = $props();
  let host = $state<HTMLElement>();
  let problem = $state<string | null>(null);
  let page: Page | undefined;
  const doc = $derived(file.state.doc); // also changes when an agent edits the file

  $effect(() => {
    const text = doc.toString();
    let wanted = true;
    void (async () => {
      try {
        const { render } = await import("./page");
        const next = await render(text, file.path, (path) => invoke<ArrayBuffer>("read_picture", { root: files.root, path }));
        if (!wanted || !host) return next.release();
        const top = file.pageTop;
        host.replaceChildren(next.content);
        host.scrollTop = top;
        page?.release();
        page = next;
        problem = null;
      } catch (error) {
        if (wanted) problem = `This file could not be shown formatted: ${error}`;
      }
    })();
    return () => (wanted = false);
  });
  onDestroy(() => page?.release());

  function reach(element: HTMLElement) {
    files.page = element;
    return () => {
      if (files.page === element) files.page = undefined;
    };
  }

  function onclick(e: MouseEvent) {
    const link = (e.target as Element).closest("a");
    if (!link) return;
    e.preventDefault(); // or the whole app would go there
    const to = target(link.getAttribute("href") ?? "", file.path);
    if (to?.to === "web") void openUrl(to.url).catch((error) => (problem = String(error)));
    else if (to?.to === "file") void files.open(to.path);
    else if (to) goTo(to.name);
  }

  function goTo(name: string) {
    if (!name || name === "top") return void (host!.scrollTop = 0);
    const headings = [...host!.querySelectorAll("h1, h2, h3, h4, h5, h6")];
    const at = headingNames(headings.map((h) => h.textContent)).indexOf(name.toLowerCase());
    const id = CSS.escape(`user-content-${name}`);
    (headings[at] ?? host!.querySelector(`#${id}, [name="${id}"]`))?.scrollIntoView();
  }

  function onkeydown(e: KeyboardEvent) {
    if (!(isMac ? e.metaKey : e.ctrlKey) || e.shiftKey || e.altKey) return;
    if (e.key === "s") void files.save(file);
    else if (e.key === "a") getSelection()?.selectAllChildren(host!);
    else return;
    e.preventDefault();
  }
</script>

{#if problem}<p class="problem" role="alert">{problem}</p>{/if}
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions, a11y_click_events_have_key_events -->
<article
  tabindex="0" aria-label="{file.path}, formatted" bind:this={host} {@attach reach}
  {onclick} onauxclick={(e) => e.preventDefault()} {onkeydown} onscroll={() => (file.pageTop = host!.scrollTop)}
></article>

<style>
  article {
    height: 100%; overflow: auto; background: var(--bg); outline: none; overflow-wrap: break-word;
    padding: 20px max(24px, calc(50% - 380px)) 48px; font-size: 14px; line-height: 1.6;
  }
  .problem { margin: 0; padding: 6px 12px; background: var(--warn); }
  article :global {
    & > :first-child { margin-top: 0; }
    h1, h2, h3, h4, h5, h6 { margin: 1.5em 0 0.6em; line-height: 1.25; font-weight: 600; }
    h1 { font-size: 1.9em; }
    h2 { font-size: 1.45em; }
    h1, h2 { padding-bottom: 0.3em; border-bottom: 1px solid var(--line); }
    h3 { font-size: 1.2em; }
    h4, h5, h6 { font-size: 1em; }
    h6 { color: var(--muted); }
    p, ul, ol, pre, table, blockquote, details, dl { margin: 0 0 1em; }
    ul, ol { padding-left: 2em; }
    li > :is(ul, ol) { margin-bottom: 0; }
    li + li, li > p { margin-top: 0.25em; }
    li:has(> input, > p > input) { list-style: none; }
    li > input, li > p > input {
      appearance: none; -webkit-appearance: none; display: inline-grid; place-items: center; width: 1em; height: 1em;
      margin: 0 0.5em 0 -1.5em; padding: 0; vertical-align: -0.12em; border: 1px solid var(--muted); border-radius: 3px;
    }
    li > input:checked, li > p > input:checked { background: var(--accent); border-color: var(--accent); }
    li > input:checked::before, li > p > input:checked::before {
      content: ""; width: 0.28em; height: 0.55em; margin-top: -0.12em; transform: rotate(45deg);
      border: solid var(--on-accent); border-width: 0 0.14em 0.14em 0;
    }
    a[href] { color: var(--accent); text-decoration: none; }
    a[href]:hover { text-decoration: underline; }
    code, kbd, samp { font-family: var(--mono); font-size: 0.88em; }
    :not(pre) > code, kbd { padding: 0.15em 0.4em; border-radius: 5px; background: var(--bar); border: 1px solid var(--line); }
    pre { padding: 12px 14px; overflow-x: auto; border-radius: 6px; background: var(--bar); border: 1px solid var(--line); line-height: 1.45; }
    blockquote { padding: 0 1em; color: var(--muted); border-left: 3px solid var(--line); }
    blockquote > :last-child, li > :last-child { margin-bottom: 0; }
    table { display: block; width: max-content; max-width: 100%; overflow-x: auto; border-collapse: collapse; }
    th, td { padding: 5px 12px; border: 1px solid var(--line); }
    th { background: var(--bar); font-weight: 600; }
    hr { height: 1px; margin: 1.6em 0; border: 0; background: var(--line); }
    img { max-width: 100%; height: auto; vertical-align: middle; }
    .missing { color: var(--muted); }
  }
</style>
