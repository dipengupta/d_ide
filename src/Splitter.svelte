<script lang="ts">
  interface Props {
    label: string;
    /** Which way the line runs. */
    direction: "vertical" | "horizontal";
    value: number;
    min: number;
    max: number;
  }
  let { label, direction, value = $bindable(), min, max }: Props = $props();

  const set = (next: number) => (value = Math.round(Math.min(Math.max(max, min), Math.max(min, next))));

  function onpointerdown(e: PointerEvent) {
    const line = e.currentTarget as HTMLElement;
    const vertical = direction === "vertical";
    const offset = value - (vertical ? e.clientX : e.clientY);
    line.setPointerCapture(e.pointerId);
    line.onpointermove = (move) => set(offset + (vertical ? move.clientX : move.clientY));
    line.onlostpointercapture = () => (line.onpointermove = null);
    e.preventDefault();
  }

  function onkeydown(e: KeyboardEvent) {
    const [less, more] = direction === "vertical" ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"];
    if (e.key === less) set(value - 20);
    else if (e.key === more) set(value + 20);
    else return;
    e.preventDefault();
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
  class={direction} role="separator" tabindex="0" aria-label={label} aria-orientation={direction}
  aria-valuenow={value} aria-valuemin={min} aria-valuemax={max} {onpointerdown} {onkeydown}
></div>

<style>
  div { flex: none; background: var(--line); position: relative; z-index: 1; touch-action: none; }
  div::after { content: ""; position: absolute; }
  .vertical { width: 1px; cursor: col-resize; }
  .vertical::after { inset: 0 -4px; }
  .horizontal { height: 1px; cursor: row-resize; }
  .horizontal::after { inset: -4px 0; }
  div:hover, div:focus-visible { background: var(--accent); outline: 1px solid var(--accent); }
</style>
