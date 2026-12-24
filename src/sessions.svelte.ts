import { invoke } from "@tauri-apps/api/core";
import { tick } from "svelte";
import { addBeside, panesOf, withShare, without, type Direction, type Layout } from "./layout";
import { choose } from "./question.svelte";
import { isMac, TerminalSession } from "./terminal";
import { theme } from "./theme.svelte";

export const KINDS = ["Shell", "Claude", "Codex"] as const;
export type Kind = (typeof KINDS)[number];

const COMMANDS: Record<Kind, string | undefined> = { Shell: undefined, Claude: "claude", Codex: "codex" };

/** A shell that ends sooner than this probably failed to start. */
const STARTED = 2000;

let ids = 0;

/** One terminal, in a tab of its own or sharing one. */
export class Pane {
  readonly id = ++ids;
  /** What the program calls itself; agents put their current task here. */
  title = $state("");
  ended = $state(false);
  session: TerminalSession | undefined;

  constructor(readonly kind: Kind, readonly name: string) {}
}

export class Tab {
  readonly id = ++ids;
  layout = $state.raw<Layout>(0);
  /** The pane that gets the keyboard when the tab is shown. */
  focused = $state(0);

  constructor(pane: Pane) {
    this.layout = this.focused = pane.id;
  }
}

/** The terminals of one project. */
export class Sessions {
  /** In the order they were opened: moving one in the page would disturb it. */
  panes = $state.raw<Pane[]>([]);
  tabs = $state.raw<Tab[]>([]);
  active = $state.raw<Tab | null>(null);
  /** Where the scratch pad pastes: the last agent used, unless another was picked. */
  private aim = $state(0);

  constructor(private root: string) {}

  panesIn(tab: Tab): Pane[] {
    return panesOf(tab.layout).map((id) => this.panes.find((p) => p.id === id)!);
  }

  get target(): Pane | undefined {
    const open = this.panes.filter((p) => !p.ended);
    return open.find((p) => p.id === this.aim) ?? open.findLast((p) => p.kind !== "Shell");
  }

  aimAt(pane: number) {
    this.aim = pane;
  }

  /** The keyboard moved to this pane. */
  used(pane: Pane) {
    if (this.active) this.active.focused = pane.id;
    if (pane.kind !== "Shell") this.aim = pane.id;
  }

  /** Puts text into the target's prompt and leaves sending it to the user. */
  async paste(text: string) {
    const clean = text.replaceAll("\x1b", "").replace(/\n+$/, "");
    if (!clean.trim()) return;
    const pane = this.target;
    if (!pane) {
      const start = await choose<Kind>("No agent is running", `Start one, then press ${isMac ? "⌘↵" : "Ctrl+Enter"} again when it is ready.`, [
        { value: "Claude", label: "Start Claude" },
        { value: "Codex", label: "Start Codex" },
      ]);
      if (start) this.open(start);
      return;
    }
    // Programs that understand pasting say so. To others, a line break is Enter.
    if (clean.includes("\n") && !pane.session?.term.modes.bracketedPasteMode) {
      const answer = await choose(`Paste several lines into ${pane.name}?`, "It isn't ready to take them as one text, so each line would be sent by itself.", [
        { value: "paste", label: "Paste anyway" },
      ]);
      if (!answer) return;
    }
    const tab = this.tabs.find((t) => panesOf(t.layout).includes(pane.id));
    if (!tab || pane.ended) return; // closed while the question was open
    tab.focused = pane.id;
    this.active = tab;
    pane.session?.term.paste(clean);
    await this.focus();
  }

  /** In a new tab, or next to the current terminal when a direction is given. */
  open(kind: Kind, direction?: Direction) {
    const used = new Set(this.panes.map((p) => p.name));
    let name: string = kind;
    for (let n = 2; used.has(name); n++) name = `${kind} ${n}`;
    const pane = new Pane(kind, name);
    this.panes = [...this.panes, pane];
    if (direction && this.active) {
      this.active.layout = addBeside(this.active.layout, this.active.focused, pane.id, direction, ++ids);
      this.active.focused = pane.id;
    } else {
      const tab = new Tab(pane);
      const at = this.active ? this.tabs.indexOf(this.active) + 1 : this.tabs.length;
      this.tabs = this.tabs.toSpliced(at, 0, tab);
      this.active = tab;
    }
  }

  show(tab: Tab | undefined) {
    if (!tab) return;
    this.active = tab;
    void this.focus();
  }

  cycle(by: number) {
    if (!this.active) return;
    this.show(this.tabs.at((this.tabs.indexOf(this.active) + by) % this.tabs.length));
  }

  async focus() {
    await tick(); // a hidden terminal cannot take the keyboard
    this.panes.find((p) => p.id === this.active?.focused)?.session?.term.focus();
  }

  resize(tab: Tab, split: number, share: number) {
    tab.layout = withShare(tab.layout, split, share);
  }

  /** Runs a pane's program for as long as `host` is in the page. */
  attach(pane: Pane, host: HTMLElement) {
    this.start(pane, host);
    return () => pane.session?.dispose();
  }

  private start(pane: Pane, host: HTMLElement) {
    const started = performance.now();
    const again = pane.session !== undefined;
    pane.session?.dispose();
    pane.ended = false;
    pane.title = "";
    const ended = (reason: string) => {
      pane.ended = true;
      session.term.write(`\r\n\x1b[0;2m[${reason} Press Enter to start it again.]\x1b[0m\r\n`);
      session.term.onData((data) => {
        if (data === "\r" && pane.session === session) this.start(pane, host);
      });
    };
    const session = new TerminalSession(host, {
      cwd: this.root,
      command: COMMANDS[pane.kind],
      renderer: "webgl",
      theme: theme.current,
      onExit: (code) => {
        // Typing "exit" closes a shell. An agent's last words stay readable.
        if (pane.kind === "Shell" && (code === 0 || performance.now() - started > STARTED)) this.remove([pane]);
        else ended(`${pane.name} ended${code ? ` (exit code ${code})` : ""}.`);
      },
    });
    pane.session = session;
    session.term.onTitleChange((title) => (pane.title = title));
    if (again || this.active?.focused === pane.id) session.term.focus();
    session.start().catch((error) => ended(`${pane.name} did not start: ${error}.`));
  }

  /** False when the user decides to keep them. */
  async mayEnd(panes = this.panes): Promise<boolean> {
    const busy = new Set(await invoke<number[]>("term_busy"));
    const running = panes.filter((p) => p.session?.id !== undefined && busy.has(p.session.id));
    if (!running.length) return true;
    const names = running.map((p) => p.name);
    const one = running.length === 1;
    const answer = await choose(
      one ? `End ${names[0]}?` : `End ${names.length} running terminals?`,
      one && running[0].kind === "Shell" ? "A command is still running in it, and this stops it."
      : one ? "It is still running, and this ends the session."
      : `${new Intl.ListFormat("en").format(names)} are still running, and this ends them.`,
      [{ value: "end", label: one ? "End it" : "End them" }],
    );
    return !!answer;
  }

  async close(panes: Pane[]) {
    if (await this.mayEnd(panes)) this.remove(panes);
  }

  async closeFocused() {
    const pane = this.panes.find((p) => p.id === this.active?.focused);
    if (pane) await this.close([pane]);
  }

  private remove(panes: Pane[]) {
    const gone = new Set(panes.map((p) => p.id));
    const typing = document.activeElement;
    const refocus = typing === document.body || panes.some((p) => p.session?.term.element?.contains(typing));
    const at = this.active ? this.tabs.indexOf(this.active) : 0;
    this.tabs = this.tabs.filter((tab) => {
      let layout: Layout | null = tab.layout;
      for (const id of gone) layout = layout === null ? null : without(layout, id);
      if (layout === null) return false;
      tab.layout = layout;
      if (gone.has(tab.focused)) tab.focused = panesOf(layout)[0];
      return true;
    });
    if (this.active && !this.tabs.includes(this.active)) this.active = this.tabs[Math.min(at, this.tabs.length - 1)] ?? null;
    this.panes = this.panes.filter((p) => !gone.has(p.id));
    if (refocus) void this.focus();
  }
}
