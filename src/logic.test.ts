import assert from "node:assert/strict";
import test from "node:test";
import { GitIndex, type Kind } from "./git.ts";
import { shortcut } from "./keys.ts";
import { addBeside, arrange, neighbour, panesOf, withShare, without, type Layout } from "./layout.ts";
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
