import { deleteBracketPair, insertBracket } from "@codemirror/autocomplete";
import { markdown } from "@codemirror/lang-markdown";
import { EditorState, type StateCommand } from "@codemirror/state";
import assert from "node:assert/strict";
import test from "node:test";
import { GitIndex, type Kind } from "./git.ts";
import { around, draw, shared, type Part } from "./graph.ts";
import { shortcut } from "./keys.ts";
import { addBeside, arrange, neighbour, panesOf, withShare, without, type Layout } from "./layout.ts";
import { frontMatter, headingNames, target } from "./markdown.ts";
import { openBrackets, pairs } from "./pairs.ts";
import { summary } from "./status.ts";
import { terminalColours, THEMES, variables } from "./themes.ts";
import { difference, indentation } from "./text.ts";

const index = (...changes: [string, Kind, boolean?][]) =>
  new GitIndex({
    branch: "main", upstream: false, ahead: 0, behind: 0,
    changes: changes.map(([path, kind, dir = false]) => ({ path, kind, dir })),
  });

test("folders show the most important change inside them", () => {
  const git = index(["a/b/new", "new"], ["a/c", "modified"], ["d/x", "staged"]);
  assert.equal(git.of("a"), "modified");
  assert.equal(git.of("a/b"), "new");
  assert.equal(git.of("d"), "staged");
  assert.equal(git.of("d/other"), undefined);
  assert.equal(git.count, 3);
});

test("everything in a new or ignored folder shares its state", () => {
  const git = index(["out", "ignored", true], ["src/fresh", "new", true]);
  assert.equal(git.of("out/deep/file"), "ignored");
  assert.equal(git.of("src/fresh/file"), "new");
  assert.equal(git.of("src"), "new");
  assert.equal(git.of("outside"), undefined);
  assert.equal(git.count, 1);
});

test("ignored files do not colour their folder", () => {
  assert.equal(index(["src/x.log", "ignored"]).of("src"), undefined);
});

test("changes inside ignored folders need no git check", () => {
  const git = index(["out", "ignored", true], ["src/x.log", "ignored"], ["fresh", "new", true]);
  assert.equal(git.allInsideIgnored(["out/a", "out/deep/b"]), true);
  assert.equal(git.allInsideIgnored(["out/a", "src/b"]), false);
  assert.equal(git.allInsideIgnored(["out"]), false); // the folder itself may be gone
  assert.equal(git.allInsideIgnored([".gitignore"]), false);
  assert.equal(git.allInsideIgnored(["src/x.log"]), false);
  assert.equal(git.allInsideIgnored(["fresh/a"]), false);
  assert.equal(git.allInsideIgnored([]), false);
});

test("a project that is new as a whole", () => {
  assert.equal(index(["", "new", true]).of("any/file"), "new");
});

test("difference rebuilds the new text", () => {
  for (const [a, b] of [["", ""], ["abc", "abc"], ["", "x"], ["x", ""], ["aaa", "aa"], ["one two", "one 2 two"], ["ab", "ba"]]) {
    const d = difference(a, b);
    assert.equal(a.slice(0, d.from) + d.insert + a.slice(d.to), b);
  }
  assert.deepEqual(difference("one two three", "one 2 three"), { from: 4, to: 7, insert: "2" });
});

test("indentation follows the file", () => {
  assert.equal(indentation("a\n    b\n        c\nd\n    e"), "    ");
  assert.equal(indentation("a\n  b\n    c"), "  ");
  assert.equal(indentation("a\n\tb"), "\t");
  assert.equal(indentation(""), "  ");
});

// 1 | 2
//   | -
//   | 3
const three = () => addBeside(addBeside(1, 1, 2, "right", 10), 2, 3, "down", 11);
const box = { x: 0, y: 0, width: 201, height: 101 };

test("splitting shares the space of one pane", () => {
  const { panes, dividers } = arrange(three(), box);
  assert.deepEqual(panesOf(three()), [1, 2, 3]);
  assert.deepEqual(panes.get(1), { x: 0, y: 0, width: 101, height: 101 });
  assert.deepEqual(panes.get(2), { x: 102, y: 0, width: 99, height: 51 });
  assert.deepEqual(panes.get(3), { x: 102, y: 52, width: 99, height: 49 });
  assert.deepEqual(dividers.map((d) => [d.split.id, d.at]), [[10, 101], [11, 51]]);
  assert.equal(arrange(withShare(three(), 10, 0.25), box).panes.get(1)?.width, 50);
});

test("closing a pane gives its space to the neighbour", () => {
  assert.deepEqual(without(three(), 1), { id: 11, direction: "down", share: 0.5, first: 2, second: 3 });
  assert.deepEqual(panesOf(without(three(), 3)!), [1, 2]);
  assert.equal(without(1, 1), null);
  let layout: Layout | null = three();
  for (const pane of [2, 1]) layout = without(layout!, pane);
  assert.equal(layout, 3);
});

test("moving between panes", () => {
  const { panes } = arrange(three(), box);
  assert.equal(neighbour(panes, 1, "right"), 2);
  assert.equal(neighbour(panes, 3, "left"), 1);
  assert.equal(neighbour(panes, 2, "down"), 3);
  assert.equal(neighbour(panes, 3, "up"), 2);
  assert.equal(neighbour(panes, 1, "left"), undefined);
  assert.equal(neighbour(panes, 1, "down"), undefined);
});

test("shortcuts leave the terminal's own keys alone", () => {
  const press = (key: string, code: string, mods: string, isMac: boolean) =>
    shortcut({ key, code, metaKey: mods.includes("M"), ctrlKey: mods.includes("C"), altKey: mods.includes("A"), shiftKey: mods.includes("S") }, isMac);
  assert.deepEqual(press("t", "KeyT", "M", true), { do: "new" });
  assert.deepEqual(press("D", "KeyD", "MS", true), { do: "split", direction: "down" });
  assert.deepEqual(press("3", "Digit3", "M", true), { do: "tab", index: 2 });
  assert.deepEqual(press("}", "BracketRight", "MS", true), { do: "cycle", by: 1 });
  assert.deepEqual(press("W", "KeyW", "CS", false), { do: "close" });
  assert.deepEqual(press("j", "KeyJ", "M", true), { do: "pad" });
  for (const key of "cdjtw") {
    assert.equal(press(key, `Key${key.toUpperCase()}`, "C", true), undefined);
    assert.equal(press(key, `Key${key.toUpperCase()}`, "C", false), undefined);
  }
  for (const key of "cvsf") assert.equal(press(key, `Key${key.toUpperCase()}`, "M", true), undefined);
  for (const key of "cv") assert.equal(press(key, `Key${key.toUpperCase()}`, "CS", false), undefined);
});

const part = (name: string, needs: string[] = [], networks: string[] = ["default"], volumes: string[] = []): Part => ({ name, needs, networks, volumes });

test("the map puts what is needed to the right", () => {
  const graph = draw([part("db"), part("api", ["db", "cache"]), part("cache"), part("web", ["api"])]);
  const x = (name: string) => graph.nodes.find((n) => n.name === name)!.x;
  assert.ok(x("web") < x("api") && x("api") < x("db"));
  assert.equal(x("db"), x("cache"));
  assert.equal(graph.edges.length, 3);
  assert.deepEqual([...around(graph, "service:api")].sort(), ["service:api", "service:cache", "service:db", "service:web"]);
});

test("the map only shows networks and volumes that tell something", () => {
  const parts = [part("web", [], ["front", "all"]), part("api", [], ["front", "back", "all"], ["data", "data"]), part("db", [], ["back", "all"], ["data", "own"])];
  assert.deepEqual(shared(parts, "networks"), ["front", "back"]);
  assert.deepEqual(shared(parts, "volumes"), ["data"]);
  assert.equal(draw(parts).edges.filter((e) => e.kind === "volume").length, 2);
});

test("boxes on the map never overlap", () => {
  const names = Array.from({ length: 15 }, (_, i) => `s${i}`);
  const { nodes, width, height } = draw(names.map((n, i) => part(n, i > 12 ? ["s0", "s1"] : [])));
  for (const a of nodes) {
    assert.ok(a.x + a.width <= width && a.y + a.height <= height);
    for (const b of nodes) {
      assert.ok(a === b || a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y);
    }
  }
  assert.deepEqual(draw([]).nodes, []);
  assert.equal(draw([part("a", ["b"]), part("b", ["a"])]).nodes.length, 2);
});

test("one line for all containers of a service", () => {
  const of = (...all: [string, string][]) => {
    const { tone, label } = summary(all.map(([state, status]) => ({ service: "a", name: "a-1", state, status })));
    return `${tone}: ${label}`;
  };
  assert.equal(of(), "off: Not started");
  assert.equal(of(["running", "Up 2 hours"]), "good: Running");
  assert.equal(of(["running", "Up 2 hours (healthy)"], ["running", "Up 1 hour (healthy)"]), "good: Healthy ×2");
  assert.equal(of(["running", "Up 2 hours (healthy)"], ["running", "Up 1 hour (unhealthy)"]), "bad: Unhealthy");
  assert.equal(of(["running", "Up 1 second (health: starting)"]), "busy: Starting");
  assert.equal(of(["running", "Up 1 hour"], ["exited", "Exited (1) 1 hour ago"]), "busy: 1 of 2 running");
  assert.equal(of(["exited", "Exited (0) 1 hour ago"]), "off: Exited");
  assert.equal(of(["exited", "Exited (143) 1 hour ago"]), "off: Exited");
  assert.equal(of(["exited", "Exited (1) 1 hour ago"]), "bad: Failed (exit code 1)");
});

test("links in Markdown lead where GitHub would take them", () => {
  const from = (link: string) => {
    const to = target(link, "docs/guide/start.md");
    return to && Object.values(to).join(" ");
  };
  assert.equal(from("more.md"), "file docs/guide/more.md");
  assert.equal(from("./a%20b.md#part"), "file docs/guide/a b.md");
  assert.equal(from("../../README.md"), "file README.md");
  assert.equal(from("/src/main.ts"), "file src/main.ts");
  assert.equal(from("100%.md"), "file docs/guide/100%.md");
  assert.equal(from("../../../secret"), undefined);
  assert.equal(from("..%2F..%2F..%2Fsecret"), undefined);
  assert.equal(from("#set-up"), "heading set-up");
  assert.equal(from("https://example.com/a?b#c"), "web https://example.com/a?b#c");
  assert.equal(from("//example.com"), "web https://example.com");
  assert.equal(from("file:///etc/passwd"), undefined);
  assert.equal(from("javascript:alert(1)"), undefined);
});

test("headings get the names GitHub gives them", () => {
  assert.deepEqual(headingNames(["Set up", "What's new? (v2)", "Set up", "Über & co_1"]), ["set-up", "whats-new-v2", "set-up-1", "über--co_1"]);
});

test("settings at the top of a Markdown file are kept apart", () => {
  assert.deepEqual(frontMatter("---\nname: a\nb: 1\n---\n# Hi"), { settings: "name: a\nb: 1", body: "# Hi" });
  for (const text of ["# Hi\n---\na: b\n---", "---\nJust text\n---\nmore", "---\n", ""]) {
    assert.deepEqual(frontMatter(text), { settings: "", body: text });
  }
});

/** As defined by WCAG: 1 is invisible, 4.5 is comfortable for normal text. */
function contrast(a: string, b: string): number {
  const light = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [x, y] = [light(a), light(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

test("every theme can be read", () => {
  const weak: string[] = [];
  for (const theme of THEMES) {
    const v = variables(theme);
    const need = (what: string, front: string, back: string, least = 4.5) => {
      const c = contrast(front, back);
      if (c < least) weak.push(`${theme.name}: ${what} ${c.toFixed(2)}`);
    };
    for (const [name, colour] of Object.entries({ ...v, ...terminalColours(theme) })) {
      assert.match(colour, /^#[0-9a-f]{6}$/, `${theme.name}: ${name}`);
    }
    for (const back of ["bg", "bar", "hover", "selection", "warn", "match"]) need(`text on ${back}`, v.text, v[back]);
    for (const back of ["bg", "bar"]) need(`muted on ${back}`, v.muted, v[back]);
    need("button", v["on-accent"], v.accent);
    for (const name of Object.keys(v).filter((n) => n.startsWith("code-"))) need(name, v[name], v.bg);
    for (const name of Object.keys(v).filter((n) => /^git-|^good|^busy|^bad/.test(n))) need(name, v[name], v.bar);
    for (const [name, colour] of Object.entries(terminalColours(theme))) {
      if (!/ground|Accent|black/.test(name)) need(`terminal ${name}`, colour, theme.bg);
    }
  }
  assert.deepEqual(weak, []);
});

/** In `marked` and the result, `|` is the cursor and `<x>` a selection. */
function edit(marked: string, act: (state: EditorState) => EditorState): string {
  const from = marked.search(/[|<]/);
  const doc = marked.replace(/[|<>]/g, "");
  const head = marked.includes(">") ? marked.indexOf(">") - 1 : from;
  const next = act(EditorState.create({ doc, selection: { anchor: from, head }, extensions: [pairs, markdown()] }));
  const { from: start, to: end } = next.selection.main;
  const text = next.doc.toString();
  return start === end ? `${text.slice(0, start)}|${text.slice(start)}` : `${text.slice(0, start)}<${text.slice(start, end)}>${text.slice(end)}`;
}

/** What the editor does for a typed character: the pair handler, or a plain insert. */
const typed = (keys: string) => (state: EditorState) =>
  [...keys].reduce((s, key) => (insertBracket(s, key) ?? s.update(s.replaceSelection(key))).state, state);

const pressed = (command: StateCommand) => (state: EditorState) => {
  command({ state, dispatch: (tr) => (state = tr.state) });
  return state;
};

test("brackets and quotes close themselves", () => {
  assert.equal(edit("|", typed("{")), "{|}");
  assert.equal(edit("|", typed("([")), "([|])");
  assert.equal(edit("say |", typed('"')), 'say "|"');
  assert.equal(edit("run |", typed("`")), "run `|`");
  assert.equal(edit("say |", typed('"hi"')), 'say "hi"|');
  assert.equal(edit("|", typed("f(x)")), "f(x)|");
  assert.equal(edit("|", typed("```")), "```|```");
});

test("a selection is wrapped", () => {
  assert.equal(edit("a <word> b", typed("{")), "a {<word>} b");
  assert.equal(edit("a <word> b", typed('"')), 'a "<word>" b');
});

test("apostrophes and text ahead stay as typed", () => {
  assert.equal(edit("|", typed("don't, it's the users' file")), "don't, it's the users' file|");
  assert.equal(edit("|word", typed("(")), "(|word");
});

test("Backspace removes an empty pair", () => {
  assert.equal(edit("a {|}", pressed(deleteBracketPair)), "a |");
  assert.equal(edit('a "|"', pressed(deleteBracketPair)), "a |");
});

test("Enter between brackets opens an indented line", () => {
  assert.equal(edit("tasks {|}", pressed(openBrackets)), "tasks {\n  |\n}");
  assert.equal(edit("  - list [|]", pressed(openBrackets)), "  - list [\n    |\n  ]");
  assert.equal(edit("no | brackets", pressed(openBrackets)), "no | brackets");
});
