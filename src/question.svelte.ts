export interface Choice<T extends string> {
  value: T;
  label: string;
}

interface Question {
  title: string;
  detail: string;
  choices: Choice<string>[];
  answer: (value: string | null) => void;
}

/** The question on screen, if any. */
export const dialog = $state<{ open: Question | null }>({ open: null });

/** Asks and waits. The first choice is the default; Escape or Cancel gives `null`. */
export function choose<T extends string>(title: string, detail: string, choices: Choice<T>[]): Promise<T | null> {
  dialog.open?.answer(null);
  return new Promise((resolve) => {
    dialog.open = {
      title,
      detail,
      choices,
      answer: (value) => {
        dialog.open = null;
        resolve(value as T | null);
      },
    };
  });
}
