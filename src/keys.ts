import type { Direction, Side } from "./layout";

export type Action =
  | { do: "new" }
  | { do: "close" }
  /** To the scratch pad, or back to the terminal. */
  | { do: "pad" }
  /** Markdown as text or formatted. */
  | { do: "read" }
  | { do: "split"; direction: Direction }
  | { do: "focus"; side: Side }
  /** Counted from 0. */
  | { do: "tab"; index: number }
  | { do: "cycle"; by: 1 | -1 };

type Keys = Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">;

const ARROWS: Record<string, Side> = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };

/**
 * Shortcuts for terminals and tabs. macOS follows iTerm. Elsewhere plain Ctrl
 * belongs to the program in the terminal, so they take Shift as well.
 */
export function shortcut(e: Keys, isMac: boolean): Action | undefined {
  const mods = `${e.metaKey ? "M" : ""}${e.ctrlKey ? "C" : ""}${e.altKey ? "A" : ""}${e.shiftKey ? "S" : ""}`;
  const key = e.key.toLowerCase();
  const digit = /^Digit([1-9])$/.exec(e.code);
  if (isMac) {
    if (mods === "M") {
      if (key === "t") return { do: "new" };
      if (key === "w") return { do: "close" };
      if (key === "j") return { do: "pad" };
      if (key === "d") return { do: "split", direction: "right" };
      if (digit) return { do: "tab", index: Number(digit[1]) - 1 };
    }
    if (mods === "MS") {
      if (key === "v") return { do: "read" };
      if (key === "d") return { do: "split", direction: "down" };
      if (e.code === "BracketLeft") return { do: "cycle", by: -1 };
      if (e.code === "BracketRight") return { do: "cycle", by: 1 };
    }
    if (mods === "MA" && ARROWS[e.key]) return { do: "focus", side: ARROWS[e.key] };
    return undefined;
  }
  if (mods === "CS") {
    if (key === "t") return { do: "new" };
    if (key === "w") return { do: "close" };
    if (key === "j") return { do: "pad" };
    if (key === "m") return { do: "read" };
    if (key === "e") return { do: "split", direction: "right" };
    if (key === "o") return { do: "split", direction: "down" };
    if (ARROWS[e.key]) return { do: "focus", side: ARROWS[e.key] };
  }
  if (mods === "C" && e.key === "PageUp") return { do: "cycle", by: -1 };
  if (mods === "C" && e.key === "PageDown") return { do: "cycle", by: 1 };
  if (mods === "A" && digit) return { do: "tab", index: Number(digit[1]) - 1 };
  return undefined;
}
