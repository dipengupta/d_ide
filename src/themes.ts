/** Colours for the interface, the editor and the terminal together. */
export interface Theme {
  name: string;
  dark: boolean;
  /** Behind text, and behind bars and panels. */
  bg: string;
  bar: string;
  line: string;
  hover: string;
  selection: string;
  match: string;
  warn: string;
  text: string;
  muted: string;
  /** Comments and ignored files. */
  faint: string;
  accent: string;
  onAccent: string;
  red: string;
  orange: string;
  yellow: string;
  green: string;
  teal: string;
  blue: string;
  purple: string;
  /** What terminal programs call black and white. */
  black: string;
  white: string;
}

export const THEMES: Theme[] = [
  {
    name: "Light", dark: false,
    bg: "#ffffff", bar: "#f3f4f6", line: "#d5d9e0", hover: "#eaedf1", selection: "#cfe0fc", match: "#ffe58a", warn: "#fff1c2",
    text: "#1f2430", muted: "#59616f", faint: "#687080", accent: "#1f5fd0", onAccent: "#ffffff",
    red: "#c4271f", orange: "#a34a00", yellow: "#7d5a00", green: "#1d7a34", teal: "#0b7285", blue: "#1f5fd0", purple: "#7b3fc4",
    black: "#1f2430", white: "#687080",
  },
  {
    name: "Dim", dark: true,
    bg: "#343a46", bar: "#2c313b", line: "#4d5565", hover: "#3d4451", selection: "#465a7d", match: "#6b5a26", warn: "#584826",
    text: "#e1e5ec", muted: "#b6bdca", faint: "#a5adbb", accent: "#9cc0ff", onAccent: "#1b2029",
    red: "#ff9d95", orange: "#f5bb88", yellow: "#ead29b", green: "#a8dc92", teal: "#7ad8ce", blue: "#95bfff", purple: "#d0b0ff",
    black: "#565f70", white: "#cdd3dd",
  },
  {
    name: "Dark", dark: true,
    bg: "#16181d", bar: "#1e2128", line: "#2c313b", hover: "#1f232b", selection: "#2b3a55", match: "#5a4a1e", warn: "#4a3a1c",
    text: "#d5d9e0", muted: "#99a1ae", faint: "#7f8998", accent: "#8ab4ff", onAccent: "#10131a",
    red: "#ff7b72", orange: "#f2b27a", yellow: "#e3c78a", green: "#97d37f", teal: "#5fd0c5", blue: "#7fb2ff", purple: "#c49bff",
    black: "#3a404c", white: "#c3c9d4",
  },
];

/** Used by the style sheets as `var(--name)`. */
export function variables(t: Theme): Record<string, string> {
  return {
    bg: t.bg, bar: t.bar, line: t.line, hover: t.hover, selection: t.selection, match: t.match, warn: t.warn,
    text: t.text, muted: t.muted, accent: t.accent, "on-accent": t.onAccent,
    good: t.green, busy: t.orange, bad: t.red,
    "git-modified": t.blue, "git-staged": t.teal, "git-new": t.green, "git-conflicted": t.red, "git-ignored": t.faint,
    "code-keyword": t.purple, "code-string": t.green, "code-comment": t.faint, "code-number": t.orange,
    "code-function": t.blue, "code-type": t.teal, "code-name": t.yellow,
  };
}

/** In the form xterm.js takes. */
export function terminalColours(t: Theme) {
  return {
    background: t.bg, foreground: t.text, cursor: t.accent, cursorAccent: t.bg, selectionBackground: t.selection,
    black: t.black, red: t.red, green: t.green, yellow: t.yellow, blue: t.blue, magenta: t.purple, cyan: t.teal, white: t.white,
    brightBlack: t.faint, brightRed: t.red, brightGreen: t.green, brightYellow: t.yellow, brightBlue: t.blue,
    brightMagenta: t.purple, brightCyan: t.teal, brightWhite: t.text,
  };
}

/** Programs pick their own colours too, often meant for a dark background. Light themes darken those until they can be read. */
export const contrastFor = (t: Theme) => (t.dark ? 1 : 4.5);
