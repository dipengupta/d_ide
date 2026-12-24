import { TerminalSession, type Renderer } from "./terminal";
import { THEMES } from "./themes";

const frame = () => new Promise<number>((r) => requestAnimationFrame(r));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const at = (sorted: number[], q: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))];

function withTimeout<T>(what: string, ms: number, work: Promise<T>): Promise<T> {
  return Promise.race([
    work,
    sleep(ms).then(() => Promise.reject(new Error(`${what} did not finish in ${ms / 1000}s`))),
  ]);
}

function seen(s: TerminalSession, marker: string): Promise<void> {
  return new Promise((resolve) => {
    const sub = s.term.onWriteParsed(() => {
      const b = s.term.buffer.active;
      for (let y = Math.max(0, b.length - s.term.rows); y < b.length; y++) {
        if (b.getLine(y)?.translateToString(true).startsWith(marker)) {
          sub.dispose();
          return resolve();
        }
      }
    });
  });
}

/** Frame gaps while `work` runs: what stutter would feel like. */
async function gapsDuring(work: Promise<unknown>): Promise<number[]> {
  const gaps: number[] = [];
  let running = true;
  void work.finally(() => (running = false)).catch(() => {});
  let last = await frame();
  while (running) {
    const now = await frame();
    gaps.push(now - last);
    last = now;
  }
  await work;
  return gaps.sort((a, b) => a - b);
}

/** Time from sending a key to its echo being drawn, through the real process. */
async function latency(host: HTMLElement, cwd: string, renderer: Renderer) {
  const s = new TerminalSession(host, { theme: THEMES[0], cwd, renderer, command: "stty raw -echo; echo READY; exec cat" });
  try {
    const ready = seen(s, "READY");
    await s.start();
    await withTimeout("Starting the shell", 15_000, ready);
    await sleep(300);
    const times: number[] = [];
    for (let i = 0; i < 100; i++) {
      const drawn = new Promise<void>((resolve) => {
        const parsed = s.term.onWriteParsed(() => {
          parsed.dispose();
          const render = s.term.onRender(() => {
            render.dispose();
            resolve();
          });
        });
      });
      const start = performance.now();
      s.term.input("x");
      await withTimeout("A key echo", 3000, drawn);
      times.push(performance.now() - start);
      await sleep(20 + Math.random() * 20);
    }
    times.sort((a, b) => a - b);
    return { used: s.renderer, text: `key to screen: median ${at(times, 0.5).toFixed(0)} ms, 95th ${at(times, 0.95).toFixed(0)} ms, worst ${at(times, 1).toFixed(0)} ms` };
  } finally {
    s.dispose();
  }
}

/**
 * About 10 MB of coloured lines. The pipe through cat matters: awk writing
 * straight to a terminal is so slow that it would be the thing measured.
 */
async function flood(host: HTMLElement, cwd: string, renderer: Renderer) {
  const s = new TerminalSession(host, {
    theme: THEMES[0],
    cwd,
    renderer,
    command: `echo START; awk 'BEGIN{for(i=0;i<120000;i++) printf "\\033[3%dm%06d the quick brown fox jumps over the lazy dog, again and again\\033[0m\\n", i%8, i}' | cat; echo FINISHED; sleep 5`,
  });
  try {
    const started = seen(s, "START");
    const finished = seen(s, "FINISHED");
    await s.start();
    await withTimeout("Starting the shell", 15_000, started);
    const t0 = performance.now();
    const gaps = await gapsDuring(withTimeout("Heavy output", 20_000, finished));
    const seconds = (performance.now() - t0) / 1000;
    return `heavy output: 9.5 MB in ${seconds.toFixed(1)} s, frame gap 95th ${at(gaps, 0.95).toFixed(0)} ms, worst ${at(gaps, 1).toFixed(0)} ms`;
  } finally {
    s.dispose();
  }
}

/** Redraws every cell in a new 24-bit colour each frame: a worst-case TUI. */
async function repaint(host: HTMLElement, cwd: string, renderer: Renderer) {
  const s = new TerminalSession(host, { theme: THEMES[0], cwd, renderer });
  try {
    const { cols, rows } = s.term;
    let tick = 0;
    let running = true;
    const paint = (async () => {
      while (running) {
        let out = "\x1b[H";
        for (let y = 0; y < rows; y++) {
          for (let x = 0; x < cols; x++) {
            const c = (x * 3 + y * 5 + tick * 7) & 255;
            out += `\x1b[38;2;${c};${255 - c};${(c * 2) & 255}m${String.fromCharCode(33 + ((x + y + tick) % 90))}`;
          }
          if (y < rows - 1) out += "\r\n";
        }
        tick++;
        await new Promise<void>((r) => s.term.write(out, r));
        await frame();
      }
    })();
    const gaps = await gapsDuring(sleep(4000));
    running = false;
    await paint;
    const fps = (1000 * gaps.length) / gaps.reduce((a, b) => a + b, 0);
    return `full repaint (${cols}x${rows}): ${fps.toFixed(0)} fps, frame gap 95th ${at(gaps, 0.95).toFixed(0)} ms`;
  } finally {
    s.dispose();
  }
}

export async function measure(host: HTMLElement, cwd: string, log: (line: string) => void) {
  for (const renderer of ["webgl", "dom"] as const) {
    try {
      const key = await latency(host, cwd, renderer);
      log(`${renderer.toUpperCase()}${key.used === renderer ? "" : ` (fell back to ${key.used})`}`);
      log(`  ${key.text}`);
      log(`  ${await flood(host, cwd, renderer)}`);
      log(`  ${await repaint(host, cwd, renderer)}`);
    } catch (error) {
      log(`  ${renderer} failed: ${error instanceof Error ? error.message : error}`);
    }
  }
}
