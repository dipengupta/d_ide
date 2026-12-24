import { Channel, invoke } from "@tauri-apps/api/core";
import { readText, writeText } from "@tauri-apps/plugin-clipboard-manager";
import { openUrl } from "@tauri-apps/plugin-opener";
import { FitAddon } from "@xterm/addon-fit";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { WebglAddon } from "@xterm/addon-webgl";
import { Terminal } from "@xterm/xterm";
import { contrastFor, terminalColours, type Theme } from "./themes";

export type Renderer = "webgl" | "dom";

export interface TerminalOptions {
  cwd: string;
  /** Run through the login shell; leave out for an interactive shell. */
  command?: string;
  renderer: Renderer;
  theme: Theme;
  onExit?: (code: number) => void;
}

export const isMac = navigator.userAgent.includes("Mac");

/** An xterm.js view connected to a process in the Rust backend. */
export class TerminalSession {
  readonly term: Terminal;
  renderer: Renderer = "dom";
  /** The backend's number for it, once started. */
  id: number | undefined;
  private webgl: WebglAddon | undefined;
  private closed = false;
  private fit = new FitAddon();
  private observer: ResizeObserver;
  private refit = 0;

  constructor(host: HTMLElement, private opts: TerminalOptions) {
    this.term = new Terminal({
      allowProposedApi: true, // required by the Unicode 11 widths
      fontFamily: '"JetBrains Mono", "Fira Code", Menlo, "DejaVu Sans Mono", monospace',
      fontSize: 13,
      scrollback: 10_000,
      cursorBlink: true,
      macOptionIsMeta: true,
      theme: terminalColours(opts.theme),
      minimumContrastRatio: contrastFor(opts.theme),
    });
    this.term.loadAddon(this.fit);
    this.term.loadAddon(new Unicode11Addon());
    this.term.unicode.activeVersion = "11";
    this.term.loadAddon(new WebLinksAddon((_event, url) => void openUrl(url)));
    this.term.attachCustomKeyEventHandler((e) => this.onKey(e));
    this.term.open(host);
    if (opts.renderer === "webgl") this.useWebgl();
    this.fit.fit();

    this.observer = new ResizeObserver(() => {
      cancelAnimationFrame(this.refit);
      this.refit = requestAnimationFrame(() => {
        if (host.clientWidth && host.clientHeight) this.fit.fit();
      });
    });
    this.observer.observe(host);
  }

  setTheme(theme: Theme) {
    if (this.closed) return;
    this.term.options.theme = terminalColours(theme);
    this.term.options.minimumContrastRatio = contrastFor(theme);
  }

  /** While hidden, output is still read but nothing is drawn. */
  setVisible(visible: boolean) {
    if (this.closed || this.opts.renderer !== "webgl" || visible === !!this.webgl) return;
    if (visible) this.useWebgl();
    else this.dropWebgl();
  }

  private dropWebgl() {
    this.webgl?.dispose();
    this.webgl = undefined;
    this.renderer = "dom";
  }

  /** Falls back to plain DOM drawing if WebGL is missing or its context is lost. */
  private useWebgl() {
    try {
      const addon = new WebglAddon();
      addon.onContextLoss(() => this.dropWebgl());
      this.term.loadAddon(addon);
      this.webgl = addon;
      this.renderer = "webgl";
    } catch (error) {
      console.warn("WebGL is unavailable, using the DOM renderer", error);
    }
  }

  async start() {
    const output = new Channel<ArrayBuffer>();
    output.onmessage = (data) => {
      this.term.write(new Uint8Array(data), () => this.send("term_ack", {}));
    };
    const exit = new Channel<number>();
    exit.onmessage = (code) => {
      if (!this.closed) this.opts.onExit?.(code);
    };

    this.term.onData((data) => this.send("term_write", { data }));
    const { cols, rows } = this.term;
    const id = await invoke<number>("term_open", {
      cwd: this.opts.cwd,
      command: this.opts.command ?? null,
      cols,
      rows,
      output,
      exit,
    });
    this.id = id;
    if (this.closed) return void invoke("term_close", { id });

    this.term.onResize((size) => this.send("term_resize", size));
    if (this.term.cols !== cols || this.term.rows !== rows) {
      this.send("term_resize", { cols: this.term.cols, rows: this.term.rows });
    }
  }

  private send(command: string, args: Record<string, unknown>) {
    if (this.id !== undefined && !this.closed) void invoke(command, { id: this.id, ...args });
  }

  private onKey(e: KeyboardEvent): boolean {
    // Terminals send the same byte for Enter and Shift+Enter. Escape+Enter is
    // what the agents read as "new line".
    if (e.key === "Enter" && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault();
      if (e.type === "keydown") this.term.input("\x1b\r");
      return false;
    }
    // Cmd+C and Cmd+V already work on macOS. Elsewhere Ctrl+C has to stay
    // "interrupt", so copy and paste take Shift as in other terminals.
    if (!isMac && e.ctrlKey && e.shiftKey && !e.altKey && (e.code === "KeyC" || e.code === "KeyV")) {
      e.preventDefault();
      if (e.type === "keydown") void (e.code === "KeyC" ? this.copy() : this.paste());
      return false;
    }
    return true;
  }

  private async copy() {
    if (this.term.hasSelection()) await writeText(this.term.getSelection());
  }

  private async paste() {
    // Rejects when the clipboard holds something other than text.
    const text = await readText().catch(() => "");
    if (text) this.term.paste(text);
  }

  dispose() {
    if (this.closed) return;
    if (this.id !== undefined) void invoke("term_close", { id: this.id });
    this.closed = true;
    cancelAnimationFrame(this.refit);
    this.observer.disconnect();
    this.term.dispose();
  }
}
