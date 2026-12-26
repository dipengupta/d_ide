import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { bracketMatching, HighlightStyle, indentOnInput, indentUnit, LanguageDescription, syntaxHighlighting } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { Compartment, EditorState, type Extension, type StateEffect, type Text, type TransactionSpec } from "@codemirror/state";
import { crosshairCursor, drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers, rectangularSelection } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { invoke } from "@tauri-apps/api/core";
import { tick } from "svelte";
import { isMarkdown } from "./markdown";
import { choose } from "./question.svelte";
import { difference, indentation } from "./text";

type Content =
  | { kind: "text"; text: string; crlf: boolean; version: string | null }
  | { kind: "binary" }
  | { kind: "tooLarge"; bytes: number }
  | { kind: "missing" };

export const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.operatorKeyword], color: "var(--code-keyword)" },
  { tag: [t.string, t.special(t.string), t.regexp], color: "var(--code-string)" },
  { tag: [t.comment, t.meta], color: "var(--code-comment)" },
  { tag: [t.number, t.bool, t.null, t.atom], color: "var(--code-number)" },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.heading], color: "var(--code-function)" },
  { tag: [t.typeName, t.className, t.namespace, t.tagName], color: "var(--code-type)" },
  { tag: [t.propertyName, t.attributeName, t.definition(t.variableName)], color: "var(--code-name)" },
  { tag: t.heading, fontWeight: "bold" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strong, fontWeight: "bold" },
  { tag: [t.link, t.url], textDecoration: "underline" },
  { tag: t.invalid, color: "var(--git-conflicted)" },
]);

const theme = EditorView.theme(
  {
    "&": { height: "100%", color: "var(--text)", backgroundColor: "var(--bg)", fontSize: "13px" },
    ".cm-scroller": { fontFamily: "var(--mono)", lineHeight: "1.5" },
    ".cm-gutters": { color: "var(--muted)", backgroundColor: "var(--bg)", border: "none" },
    ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "var(--hover)" },
    ".cm-cursor": { borderLeftColor: "var(--accent)" },
    "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground": { backgroundColor: "var(--selection)" },
    ".cm-panels": { color: "var(--text)", backgroundColor: "var(--bar)" },
    ".cm-panels.cm-panels-bottom": { borderTop: "1px solid var(--line)" },
    ".cm-textfield, .cm-button": { color: "var(--text)", background: "var(--bg)", border: "1px solid var(--line)", borderRadius: "5px" },
    ".cm-placeholder": { color: "var(--muted)" },
    ".cm-searchMatch": { backgroundColor: "var(--match)" },
    ".cm-searchMatch-selected": { outline: "1px solid var(--accent)" },
  },
  { dark: true },
);

export class OpenFile {
  readonly name: string;
  /** Replaced by the next file clicked, until it is edited or double-clicked. */
  preview = $state(true);
  dirty = $state(false);
  /** Why it cannot be shown as text. */
  notice = $state<string | null>(null);
  error = $state<string | null>(null);
  /** The disk no longer matches what is being edited. */
  conflict = $state<"changed" | "deleted" | null>(null);

  state: EditorState = $state.raw()!;
  scroll: StateEffect<unknown> | undefined;
  /** How far down its formatted page is scrolled. */
  pageTop = 0;
  saved!: Text;
  version: string | null = null;
  diskVersion: string | null = null;
  crlf = false;
  saving = false;
  /** Goes up around every save, so a slower read cannot undo it. */
  epoch = 0;

  constructor(readonly path: string) {
    this.name = path.slice(path.lastIndexOf("/") + 1);
  }
}

/** How long to wait after the last key before saving by itself. */
const PAUSE = 500;

interface Options {
  /** Saves by itself, and starts empty when the file does not exist yet. */
  autosave?: boolean;
  /** In place of line numbers and the marked line. */
  extensions?: Extension;
}

/** The files open in one project, and the single editor view showing them. */
export class Files {
  list = $state.raw<OpenFile[]>([]);
  active = $state.raw<OpenFile | null>(null);
  /** Shows Markdown files formatted. Stays on for the next ones too. */
  reading = $state(localStorage.getItem("reading") === "true");
  /** The element with the formatted page, while there is one. */
  page: HTMLElement | undefined;
  private view: EditorView | undefined;
  private pause: ReturnType<typeof setTimeout> | undefined;

  constructor(readonly root: string, private options: Options = {}) {}

  get unsaved() {
    return this.list.filter((f) => f.dirty);
  }

  /** Whether the current file can be shown formatted. */
  get readable() {
    return !this.options.autosave && !!this.active && !this.active.notice && isMarkdown(this.active.name);
  }

  toggleReading() {
    this.reading = !this.reading;
    localStorage.setItem("reading", String(this.reading));
    void this.focus();
  }

  attach(host: HTMLElement) {
    this.view = new EditorView({ parent: host });
    if (this.active) this.display(this.active);
    return () => {
      this.view?.destroy();
      this.view = undefined;
    };
  }

  async open(path: string, keep = false) {
    let file = this.list.find((f) => f.path === path);
    if (!file) {
      file = new OpenFile(path);
      await this.fill(file);
      const already = this.list.find((f) => f.path === path); // a double click opens twice
      if (already) file = already;
      else {
        const replaced = this.list.findIndex((f) => f.preview);
        this.list = replaced < 0 ? [...this.list, file] : this.list.with(replaced, file);
      }
    }
    if (keep) file.preview = false;
    this.show(file);
  }

  show(file: OpenFile) {
    if (this.active === file) return;
    if (this.active && this.view && !this.active.notice) this.active.scroll = this.view.scrollSnapshot();
    this.active = file;
    this.display(file);
  }

  async focus() {
    await tick(); // the page may only just be appearing or going away
    if (this.reading && this.readable) this.page?.focus();
    else this.view?.focus();
  }

  /** The selected text, or all of it when nothing is selected. */
  text(): string {
    const state = this.active?.notice ? undefined : this.active?.state;
    if (!state) return "";
    const selected = state.selection.ranges.filter((r) => !r.empty).map((r) => state.sliceDoc(r.from, r.to));
    return selected.length ? selected.join("\n") : state.sliceDoc();
  }

  /** Saves without asking. False when something could not be saved. */
  async saveAll(): Promise<boolean> {
    clearTimeout(this.pause);
    for (const file of this.unsaved) {
      while (file.saving) await new Promise((r) => setTimeout(r, 10));
      if (!file.dirty || (await this.save(file))) continue;
      // Deleted meanwhile, which the first attempt found out: write it again.
      if (file.conflict !== "deleted" || !(await this.save(file))) return false;
    }
    return !this.unsaved.length;
  }

  private saveSoon() {
    if (!this.options.autosave) return;
    clearTimeout(this.pause);
    this.pause = setTimeout(() => void this.saveAll(), PAUSE);
  }

  /** False when the user decides to keep the file open. */
  async close(file: OpenFile): Promise<boolean> {
    if (file.dirty) {
      this.show(file);
      const answer = await choose(`Save changes to ${file.name}?`, "Your edits are lost if you don't save them.", [
        { value: "save", label: "Save" },
        { value: "discard", label: "Don't save" },
      ]);
      if (!answer) return false;
      if (answer === "save" && !(await this.save(file))) return false;
    }
    const at = this.list.indexOf(file);
    this.list = this.list.filter((f) => f !== file);
    if (this.active === file) {
      this.active = null;
      const next = this.list[Math.min(at, this.list.length - 1)];
      if (next) this.show(next);
    }
    return true;
  }

  async save(file = this.active): Promise<boolean> {
    if (!file || file.notice || file.saving) return false;
    if (!file.dirty && file.conflict !== "deleted") return true;
    const doc = file.state.doc;
    file.saving = true;
    file.epoch++;
    file.error = null;
    try {
      const result = await invoke<{ kind: "saved"; version: string } | { kind: "conflict" }>("write_file", {
        root: this.root,
        path: file.path,
        text: file.state.sliceDoc(),
        crlf: file.crlf,
        expected: file.conflict === "deleted" ? null : file.version,
      });
      if (result.kind === "saved") {
        file.version = result.version;
        file.saved = doc;
        file.dirty = !file.state.doc.eq(doc);
        file.conflict = null;
        return true;
      }
    } catch (error) {
      file.error = String(error);
      return false;
    } finally {
      file.saving = false;
      file.epoch++;
    }
    await this.check(file);
    return false;
  }

  /** Compares open files with the disk after something changed there. */
  changed(paths: Set<string> | null) {
    for (const file of this.list) {
      if (!paths || paths.has(file.path)) void this.check(file);
    }
  }

  /** Drops the user's edits and shows what is on disk. */
  async reload(file: OpenFile) {
    file.dirty = false;
    await this.check(file);
    file.dirty = !file.state.doc.eq(file.saved); // still true if the disk could not be read
  }

  /** Keeps the user's edits; the next save replaces what is on disk now. */
  keepMine(file: OpenFile) {
    file.version = file.diskVersion;
    file.conflict = null;
    this.saveSoon();
    void this.focus();
  }

  private async check(file: OpenFile): Promise<void> {
    const epoch = file.epoch;
    let content: Content;
    try {
      content = await invoke<Content>("read_file", { root: this.root, path: file.path });
    } catch {
      return; // unreadable for a moment, for example while being replaced
    }
    if (file.epoch !== epoch) return file.saving ? undefined : this.check(file);
    if (content.kind === "missing") {
      if (file.version !== null) file.conflict = "deleted"; // else it never existed
      return;
    }
    if (file.notice || content.kind !== "text") {
      if (!file.dirty) {
        file.conflict = null;
        await this.fill(file, content);
        if (this.active === file) this.display(file);
      }
      return;
    }
    if (content.version === file.version && !(file.conflict === "changed" && !file.dirty)) {
      file.conflict = null;
      return;
    }
    if (file.dirty) {
      file.diskVersion = content.version;
      file.conflict = "changed";
      return;
    }
    const change = difference(file.state.doc.toString(), content.text);
    this.apply(file, { changes: change });
    file.version = content.version;
    file.crlf = content.crlf;
    file.saved = file.state.doc;
    file.dirty = false;
    file.conflict = null;
  }

  private apply(file: OpenFile, change: TransactionSpec) {
    if (this.active === file && this.view) this.view.dispatch(change);
    else file.state = file.state.update(change).state;
  }

  private async fill(file: OpenFile, known?: Content) {
    let content: Content;
    try {
      content = known ?? (await invoke<Content>("read_file", { root: this.root, path: file.path }));
    } catch (error) {
      file.notice = String(error);
      return;
    }
    if (content.kind === "missing" && this.options.autosave) content = { kind: "text", text: "", crlf: false, version: null };
    file.notice =
      content.kind === "binary" ? "This isn't a text file, so it can't be shown here."
      : content.kind === "tooLarge" ? `This file is ${Math.round(content.bytes / 1024 / 1024)} MB. The limit for opening is 10 MB.`
      : content.kind === "missing" ? "This file no longer exists."
      : null;
    if (content.kind !== "text") return;

    const language = new Compartment();
    file.state = EditorState.create({
      doc: content.text,
      extensions: [
        // Mixed endings: keep each \r as a character instead of tidying them away.
        content.text.includes("\r") ? EditorState.lineSeparator.of("\n") : [],
        indentUnit.of(indentation(content.text)),
        this.options.extensions ?? [lineNumbers(), highlightActiveLineGutter(), highlightActiveLine()],
        highlightSpecialChars(), history(), drawSelection(), rectangularSelection(), crosshairCursor(),
        EditorState.allowMultipleSelections.of(true),
        indentOnInput(), bracketMatching(), highlightSelectionMatches(), search(),
        syntaxHighlighting(highlight), theme,
        keymap.of([
          { key: "Mod-s", preventDefault: true, run: () => (void this.save(file), true) },
          ...searchKeymap, ...historyKeymap, ...defaultKeymap, indentWithTab,
        ]),
        language.of([]),
        EditorView.contentAttributes.of({ "aria-label": file.path }),
        EditorView.updateListener.of((update) => {
          file.state = update.state;
          if (!update.docChanged) return;
          file.dirty = !update.state.doc.eq(file.saved);
          if (file.dirty) {
            file.preview = false;
            this.saveSoon();
          }
        }),
      ],
    });
    file.saved = file.state.doc;
    file.version = content.version;
    file.crlf = content.crlf;
    file.dirty = false;
    file.conflict = null;
    file.scroll = undefined;

    const description = LanguageDescription.matchFilename(languages, file.name);
    void description?.load().then(
      (support) => this.apply(file, { effects: language.reconfigure(support) }),
      () => {}, // stays plain text
    );
  }

  private display(file: OpenFile) {
    if (!this.view || file.notice) return;
    this.view.setState(file.state);
    if (file.scroll) this.view.dispatch({ effects: file.scroll });
  }
}
