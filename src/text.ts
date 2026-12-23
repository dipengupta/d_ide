/** The smallest single replacement turning `before` into `after`, so a reload keeps the cursor. */
export function difference(before: string, after: string) {
  const shortest = Math.min(before.length, after.length);
  let start = 0;
  while (start < shortest && before.charCodeAt(start) === after.charCodeAt(start)) start++;
  let end = 0;
  while (
    end < shortest - start &&
    before.charCodeAt(before.length - 1 - end) === after.charCodeAt(after.length - 1 - end)
  ) end++;
  return { from: start, to: before.length - end, insert: after.slice(start, after.length - end) };
}

/** The indentation a file already uses: a tab, or a number of spaces. */
export function indentation(text: string): string {
  const counts = new Map<string, number>();
  let previous = 0;
  for (const line of text.slice(0, 50_000).split("\n")) {
    if (!line.trim()) continue;
    if (line[0] === "\t") {
      counts.set("\t", (counts.get("\t") ?? 0) + 1);
      continue;
    }
    const spaces = line.length - line.trimStart().length;
    const step = spaces - previous;
    if (step === 2 || step === 4 || step === 8) {
      const unit = " ".repeat(step);
      counts.set(unit, (counts.get(unit) ?? 0) + 1);
    }
    previous = spaces;
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "  ";
}
