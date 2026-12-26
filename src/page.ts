import { LanguageDescription } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { highlightCode } from "@lezer/highlight";
import DOMPurify from "dompurify";
import { Marked } from "marked";
import { highlight } from "./files.svelte";
import { frontMatter, target } from "./markdown";

const markdown = new Marked({ gfm: true });

export interface Page {
  content: DocumentFragment;
  /** Frees the pictures. */
  release: () => void;
}

/** Turns the Markdown file `path` into a page. Loaded only when one is shown. */
export async function render(text: string, path: string, picture: (path: string) => Promise<ArrayBuffer>): Promise<Page> {
  const { settings, body } = frontMatter(text);
  // Files may contain HTML and come from anywhere: no scripts, and nothing that could draw over the app.
  const clean = DOMPurify.sanitize(markdown.parse(body, { async: false }), {
    RETURN_DOM_FRAGMENT: true,
    USE_PROFILES: { html: true },
    SANITIZE_NAMED_PROPS: true, // ids get "user-content-" in front, as on GitHub
    FORBID_TAGS: ["style", "form", "button", "select", "textarea", "dialog", "audio", "video", "source"],
    FORBID_ATTR: ["style", "popover", "autofocus", "tabindex", "background"],
  })!;
  // `clean` belongs to a document that loads nothing. Addresses come off before
  // it moves to this one, so that only `show` decides what is loaded.
  const sources = [...clean.querySelectorAll("img")].map((img) => {
    const source = img.getAttribute("src") ?? "";
    img.removeAttribute("src");
    img.removeAttribute("srcset");
    return source;
  });
  const content = document.importNode(clean, true);
  if (settings) {
    const pre = document.createElement("pre");
    const code = pre.appendChild(document.createElement("code"));
    code.className = "language-yaml";
    code.textContent = settings;
    content.prepend(pre);
  }
  for (const input of content.querySelectorAll("input")) input.disabled = true;
  for (const link of content.querySelectorAll<HTMLAnchorElement>("a[href]")) link.title ||= link.getAttribute("href")!;

  const urls: string[] = [];
  await Promise.all([
    ...[...content.querySelectorAll("img")].map((img, i) => show(img, sources[i], path, picture, urls)),
    ...[...content.querySelectorAll<HTMLElement>("pre > code[class*='language-']")].map(colour),
  ]);
  return { content, release: () => urls.forEach((url) => URL.revokeObjectURL(url)) };
}

/**
 * Only pictures from the project. One from the web would tell its server that
 * the file was opened, or carry off whatever was written into its address.
 */
async function show(img: HTMLImageElement, source: string, path: string, picture: (path: string) => Promise<ArrayBuffer>, urls: string[]) {
  const from = target(source, path);
  img.loading = "eager"; // a lazy one would wait until it is on the page
  try {
    if (/^data:image\//i.test(source)) img.src = source;
    else {
      if (from?.to !== "file") throw new Error("not in the project");
      const type = /\.svg$/i.test(from.path) ? "image/svg+xml" : "";
      const url = URL.createObjectURL(new Blob([await picture(from.path)], { type }));
      urls.push(url);
      img.src = url;
    }
    await new Promise((done, failed) => {
      if (img.complete && img.naturalWidth) return done(null);
      img.onload = done;
      img.onerror = failed;
    });
  } catch {
    const web = from?.to === "web" && !img.closest("a");
    const instead = document.createElement(web ? "a" : "span");
    instead.textContent = img.alt || source.slice(0, 200) || "Picture";
    instead.title = web ? source : `Picture not shown: ${source.slice(0, 200)}`;
    if (web) instead.setAttribute("href", source);
    else instead.className = "missing";
    img.replaceWith(instead);
  }
}

async function colour(code: HTMLElement) {
  const name = /language-(\S+)/.exec(code.className)![1];
  const support = await LanguageDescription.matchLanguageName(languages, name, false)?.load().catch(() => undefined);
  if (!support) return;
  const text = code.textContent!;
  const coloured = document.createDocumentFragment();
  highlightCode(
    text, support.language.parser.parse(text), highlight,
    (part, classes) => {
      if (!classes) return coloured.append(part);
      const span = document.createElement("span");
      span.className = classes;
      span.textContent = part;
      coloured.append(span);
    },
    () => coloured.append("\n"),
  );
  code.replaceChildren(coloured);
}
