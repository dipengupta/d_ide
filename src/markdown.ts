export const isMarkdown = (name: string) => /\.(md|markdown|mdown|mkd)$/i.test(name);

/** Settings at the top of a file, between two `---` lines, are not part of its text. */
export function frontMatter(text: string): { settings: string; body: string } {
  const found = /^---[ \t]*\n(\s*(?:#|[\w-]+[ \t]*:)[\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(text);
  return found ? { settings: found[1], body: text.slice(found[0].length) } : { settings: "", body: text };
}

/** The names GitHub gives headings, which links such as `#set-up` use. */
export function headingNames(headings: string[]): string[] {
  const used = new Map<string, number>();
  return headings.map((heading) => {
    const name = heading.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, "").replaceAll(" ", "-");
    const before = used.get(name) ?? 0;
    used.set(name, before + 1);
    return before ? `${name}-${before}` : name;
  });
}

export type Target =
  | { to: "web"; url: string }
  /** A heading on the same page. */
  | { to: "heading"; name: string }
  /** Relative to the project. */
  | { to: "file"; path: string };

function decoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text; // a plain % in a file name
  }
}

/** Where a link or picture in the file `from` points, or undefined when it may not be followed. */
export function target(link: string, from: string): Target | undefined {
  link = link.trim();
  if (link.startsWith("#")) return { to: "heading", name: decoded(link.slice(1)) };
  if (link.startsWith("//")) return { to: "web", url: `https:${link}` };
  if (/^(https?|mailto):/i.test(link)) return { to: "web", url: link };
  if (/^[a-z][a-z0-9+.-]*:/i.test(link)) return undefined;
  const path = decoded(link.replace(/[?#].*$/s, ""));
  // As on GitHub, a leading slash means the project's folder.
  const parts = path.startsWith("/") ? [] : from.split("/").slice(0, -1);
  for (const part of path.split("/")) {
    if (part === "..") {
      if (!parts.length) return undefined;
      parts.pop();
    } else if (part && part !== ".") parts.push(part);
  }
  return parts.length ? { to: "file", path: parts.join("/") } : undefined;
}
