import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { getIndentUnit, indentString } from "@codemirror/language";
import { EditorSelection, EditorState, Prec, type Extension, type StateCommand } from "@codemirror/state";
import { keymap } from "@codemirror/view";

const between = (state: EditorState, at: number) => ["()", "[]", "{}"].includes(state.sliceDoc(at - 1, at + 1));

/** Enter between two brackets puts the cursor on an indented line of its own. */
export const openBrackets: StateCommand = ({ state, dispatch }) => {
  if (state.readOnly || !state.selection.ranges.every((r) => r.empty && between(state, r.head))) return false;
  const change = state.changeByRange(({ head }) => {
    const column = /^\s*/.exec(state.doc.lineAt(head).text)![0].replaceAll("\t", " ".repeat(state.tabSize)).length;
    const inside = state.lineBreak + indentString(state, column + getIndentUnit(state));
    return {
      changes: { from: head, insert: state.toText(inside + state.lineBreak + indentString(state, column)) },
      range: EditorSelection.cursor(head + inside.length),
    };
  });
  dispatch(state.update(change, { scrollIntoView: true, userEvent: "input" }));
  return true;
};

/**
 * Typing an opening bracket or quote adds the closing one. Typing that closing
 * one moves past it, Backspace removes an empty pair, and with text selected
 * the pair goes around it. An apostrophe inside a word stays single.
 */
export const pairs: Extension = [
  closeBrackets(),
  // First, because Markdown has its own list and its own Enter.
  Prec.highest([
    EditorState.languageData.of(() => [{ closeBrackets: { brackets: ["(", "[", "{", '"', "'", "`", "```"] } }]),
    keymap.of([{ key: "Enter", run: openBrackets }, ...closeBracketsKeymap]),
  ]),
];
