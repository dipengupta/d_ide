import { getCurrentWindow } from "@tauri-apps/api/window";
import { THEMES, variables, type Theme } from "./themes";

/** Follows the light or dark setting of the computer. */
export const SYSTEM = "System";

const systemIsDark = matchMedia("(prefers-color-scheme: dark)");
const named = (name: string) => THEMES.find((t) => t.name === name);

function stored(): string {
  const name = localStorage.getItem("theme");
  return name && (name === SYSTEM || named(name)) ? name : THEMES[0].name;
}

const state = $state<{ choice: string; dark: boolean }>({ choice: stored(), dark: systemIsDark.matches });

export const theme = {
  get choice(): string {
    return state.choice;
  },
  get current(): Theme {
    return named(state.choice) ?? THEMES.find((t) => t.dark === state.dark)!;
  },
};

export function setTheme(choice: string) {
  state.choice = choice;
  localStorage.setItem("theme", choice);
  apply();
}

function apply() {
  const root = document.documentElement;
  for (const [name, colour] of Object.entries(variables(theme.current))) root.style.setProperty(`--${name}`, colour);
  root.style.colorScheme = theme.current.dark ? "dark" : "light";
  // The title bar. Left to the system when following it, or the question below
  // would be answered with our own choice.
  const own = state.choice === SYSTEM ? null : theme.current.dark ? "dark" : "light";
  void getCurrentWindow().setTheme(own).catch(() => {});
}

systemIsDark.addEventListener("change", () => {
  state.dark = systemIsDark.matches;
  if (state.choice === SYSTEM) apply();
});

apply(); // before anything is drawn
