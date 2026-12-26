import { getCurrentWindow } from "@tauri-apps/api/window";
import { THEMES, variables, type Theme } from "./themes";

const named = (name: string | null) => THEMES.find((t) => t.name === name);

const state = $state<{ current: Theme }>({ current: named(localStorage.getItem("theme")) ?? named("Dark")! });

export const theme = {
  get current(): Theme {
    return state.current;
  },
};

export function setTheme(name: string) {
  state.current = named(name)!;
  localStorage.setItem("theme", name);
  apply();
}

function apply() {
  const root = document.documentElement;
  for (const [name, colour] of Object.entries(variables(theme.current))) root.style.setProperty(`--${name}`, colour);
  const scheme = theme.current.dark ? "dark" : "light";
  root.style.colorScheme = scheme;
  void getCurrentWindow().setTheme(scheme).catch(() => {}); // the title bar
}

apply(); // before anything is drawn
