<script lang="ts">
  import { dialog } from "./question.svelte";

  const show = (node: Element) => {
    const before = document.activeElement as HTMLElement | null;
    (node as HTMLDialogElement).showModal();
    return () => before?.focus();
  };
</script>

{#if dialog.open}
  {const question = $derived(dialog.open)}
  {#key question}
    <dialog {@attach show} aria-labelledby="question" oncancel={(e) => { e.preventDefault(); question.answer(null); }}>
      <h2 id="question">{question.title}</h2>
      <p>{question.detail}</p>
      <div>
        <button onclick={() => question.answer(null)}>Cancel</button>
        {#each question.choices.toReversed() as choice, i}
          <!-- svelte-ignore a11y_autofocus -->
          <button
            class={{ primary: i === question.choices.length - 1 }}
            autofocus={i === question.choices.length - 1}
            onclick={() => question.answer(choice.value)}>{choice.label}</button>
        {/each}
      </div>
    </dialog>
  {/key}
{/if}

<style>
  dialog { width: min(420px, 90vw); padding: 18px 20px; color: var(--text); background: var(--bar); border: 1px solid var(--line); border-radius: 10px; }
  dialog::backdrop { background: rgb(0 0 0 / 0.5); }
  h2 { margin: 0 0 6px; font-size: 15px; overflow-wrap: anywhere; }
  p { margin: 0 0 18px; color: var(--muted); overflow-wrap: anywhere; }
  div { display: flex; justify-content: flex-end; gap: 8px; }
</style>
