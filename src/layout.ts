/** How the terminals of one tab share its space: a pane's number, or a split of two parts. */
export type Layout = number | Split;

export interface Split {
  id: number;
  /** Where the second part sits. */
  direction: Direction;
  /** The first part's share of the space, 0 to 1. */
  share: number;
  first: Layout;
  second: Layout;
}

export type Direction = "right" | "down";
export type Side = "left" | "right" | "up" | "down";

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Divider {
  split: Split;
  /** The space the split divides. */
  box: Box;
  /** Distance from the start of `box`. */
  at: number;
}

const isPane = (layout: Layout): layout is number => typeof layout === "number";

export function panesOf(layout: Layout): number[] {
  return isPane(layout) ? [layout] : [...panesOf(layout.first), ...panesOf(layout.second)];
}

/** Halves the space of `pane` and gives the second half to `added`. */
export function addBeside(layout: Layout, pane: number, added: number, direction: Direction, id: number): Layout {
  if (isPane(layout)) return layout === pane ? { id, direction, share: 0.5, first: pane, second: added } : layout;
  return { ...layout, first: addBeside(layout.first, pane, added, direction, id), second: addBeside(layout.second, pane, added, direction, id) };
}

/** Its neighbour takes over the space. `null` when nothing is left. */
export function without(layout: Layout, pane: number): Layout | null {
  if (isPane(layout)) return layout === pane ? null : layout;
  const first = without(layout.first, pane);
  const second = without(layout.second, pane);
  if (first === null) return second;
  if (second === null) return first;
  return { ...layout, first, second };
}

export function withShare(layout: Layout, id: number, share: number): Layout {
  if (isPane(layout)) return layout;
  if (layout.id === id) return { ...layout, share };
  return { ...layout, first: withShare(layout.first, id, share), second: withShare(layout.second, id, share) };
}

/** Positions in whole pixels, leaving one pixel for the line between two parts. */
export function arrange(layout: Layout, box: Box): { panes: Map<number, Box>; dividers: Divider[] } {
  const panes = new Map<number, Box>();
  const dividers: Divider[] = [];
  const place = (part: Layout, box: Box) => {
    if (isPane(part)) return void panes.set(part, box);
    const { x, y, width, height } = box;
    const across = part.direction === "right";
    const at = Math.round((across ? width : height) * part.share);
    dividers.push({ split: part, box, at });
    if (across) {
      place(part.first, { x, y, width: at, height });
      place(part.second, { x: x + at + 1, y, width: Math.max(0, width - at - 1), height });
    } else {
      place(part.first, { x, y, width, height: at });
      place(part.second, { x, y: y + at + 1, width, height: Math.max(0, height - at - 1) });
    }
  };
  place(layout, box);
  return { panes, dividers };
}

/** The pane next to `from` on that side, preferring the one most in line with it. */
export function neighbour(panes: Map<number, Box>, from: number, side: Side): number | undefined {
  const own = panes.get(from);
  if (!own) return undefined;
  const across = side === "left" || side === "right";
  let best: number | undefined;
  let bestScore = 0;
  for (const [id, box] of panes) {
    const gap =
      side === "left" ? own.x - (box.x + box.width)
      : side === "right" ? box.x - (own.x + own.width)
      : side === "up" ? own.y - (box.y + box.height)
      : box.y - (own.y + own.height);
    if (id === from || gap < 0 || gap > 1) continue;
    const shared = across
      ? Math.min(own.y + own.height, box.y + box.height) - Math.max(own.y, box.y)
      : Math.min(own.x + own.width, box.x + box.width) - Math.max(own.x, box.x);
    if (shared > bestScore) [best, bestScore] = [id, shared];
  }
  return best;
}
