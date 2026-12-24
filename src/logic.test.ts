import assert from "node:assert/strict";
import test from "node:test";
import { GitIndex, type Kind } from "./git.ts";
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
