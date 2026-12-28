import { EditorView, keymap, placeholder } from "@codemirror/view";
import { invoke } from "@tauri-apps/api/core";
import { Files } from "./files.svelte";
import { pairs } from "./pairs";
import { isMac } from "./terminal";

/** A project's scratch pad: one file that saves itself, kept outside the project. */
export async function openPad(project: string, onSend: (text: string) => void): Promise<Files> {
  const { root, path } = await invoke<{ root: string; path: string }>("pad_location", { project });
  const pad: Files = new Files(root, {
    autosave: true,
    extensions: [
      EditorView.lineWrapping,
      pairs,
      placeholder(`Write a prompt here. ${isMac ? "⌘↵" : "Ctrl+Enter"} pastes it, or just the selected part, into the agent.`),
      keymap.of([{ key: "Mod-Enter", preventDefault: true, run: () => (onSend(pad.text()), true) }]),
    ],
  });
  await pad.open(path, true);
  return pad;
}
