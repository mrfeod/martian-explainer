import { test } from "node:test";
import assert from "node:assert/strict";
import { formatDiffRef, parseDiff, parseDiffRef, resolveDiffRef } from "./diff.ts";
import { changedLines, checkGuide, guideChunks, parseGuide, refLines } from "./guide.ts";
import { refAnchor } from "./anchor.ts";
import { layoutSlots, sections, windowsOf } from "./expand.ts";
import type { DiffLine } from "./types.ts";

// gateway.h: line 12 replaced by 12-14 in one hunk; old line 33 deleted in another.
// gateway.cpp: one hunk with two changes (new 2-3 for old 2, new 8-9 for old 7) and four unchanged lines between.
const patch = `diff --git a/src/gateway.h b/src/gateway.h
index 1111111..2222222 100644
--- a/src/gateway.h
+++ b/src/gateway.h
@@ -10,6 +10,8 @@ struct Gateway {
 a10
 a11
-old12
+new12
+new13
+new14
 a13
 a14
 a15
@@ -30,7 +32,6 @@ void other();
 b30
 b31
 b32
-gone33
 b34
 b35
 b36
diff --git a/src/gateway.cpp b/src/gateway.cpp
index 3333333..4444444 100644
--- a/src/gateway.cpp
+++ b/src/gateway.cpp
@@ -1,9 +1,11 @@
 c1
-c2
+C2
+C2b
 c3
 c4
 c5
 c6
-c7
+C7
+C7b
 c8
 c9
diff --git a/src/legacy.cpp b/src/legacy.cpp
deleted file mode 100644
index 5555555..0000000
--- a/src/legacy.cpp
+++ /dev/null
@@ -1,3 +0,0 @@
-l1
-l2
-l3
diff --git a/logo.png b/logo.png
index 6666666..7777777 100644
Binary files a/logo.png and b/logo.png differ
diff --git a/src/new.ts b/src/new.ts
new file mode 100644
index 0000000..aaaaaaa
--- /dev/null
+++ b/src/new.ts
@@ -0,0 +1,2 @@
+n1
+n2
diff --git a/pnpm-lock.yaml b/pnpm-lock.yaml
index 8888888..9999999 100644
--- a/pnpm-lock.yaml
+++ b/pnpm-lock.yaml
@@ -1,2 +1,2 @@
 lock: 1
-x: 1
+x: 2
`;
const diff = parseDiff(patch);
const file = (path: string) => diff.find((f) => f.path === path)!;
const texts = (lines: DiffLine[]) => lines.map((l) => l.text);

const GUIDE = `# Guide

## Contract
The struct change: the rest uses it.
@diff src/gateway.h:12-14

## First half
\`send\` builds the request.
@diff src/gateway.cpp:2-3

## Second half and the header's deletion
Two places that go together.
@diff src/gateway.cpp:8-9
@diff src/gateway.h:old:33

## Removed
The old gateway and its logo.
@diff src/legacy.cpp
@diff logo.png
`;

test("a reference may name lines of the old version", () => {
  assert.deepEqual(parseDiffRef("src/a.ts:old:3-4"), { path: "src/a.ts", from: 3, to: 4, side: "old" });
  assert.deepEqual(parseDiffRef("src/a.ts:old:7"), { path: "src/a.ts", from: 7, to: 7, side: "old" });
  assert.equal(parseDiffRef(":old:7"), null);
  for (const text of ["src/a.ts", "src/a.ts:12", "src/a.ts:12-40", "src/a.ts:old:3-4"]) assert.equal(formatDiffRef(parseDiffRef(text)!), text);
  const snippet = resolveDiffRef(diff, { path: "src/gateway.h", from: 33, to: 33, side: "old" })!;
  assert.deepEqual(snippet.hunks.map((h) => texts(h.lines)), [["b31", "b32", "gone33", "b34", "b35"]]);
});

test("a guide is steps of a title, a text and references", () => {
  const { steps, problems } = parseGuide(GUIDE);
  assert.deepEqual(problems, []);
  assert.deepEqual(
    steps.map((s) => [s.title, s.text, s.refs.map(formatDiffRef)]),
    [
      ["Contract", "The struct change: the rest uses it.", ["src/gateway.h:12-14"]],
      ["First half", "`send` builds the request.", ["src/gateway.cpp:2-3"]],
      ["Second half and the header's deletion", "Two places that go together.", ["src/gateway.cpp:8-9", "src/gateway.h:old:33"]],
      ["Removed", "The old gateway and its logo.", ["src/legacy.cpp", "logo.png"]],
    ],
  );
  assert.deepEqual(parseGuide("intro\n## A\n@diff src/a.ts:\n").problems, [
    'Line 1: text before the first step. Every step starts with a "## <title>" line.',
    'Line 3: "@diff src/a.ts:" names no part of the diff; write @diff <path>, <path>:<from>-<to> or <path>:old:<from>-<to>.',
  ]);
});

test("a range of new lines takes the deleted lines it replaced; old: takes deleted lines by their numbers", () => {
  const h = file("src/gateway.h");
  assert.deepEqual(texts(refLines(h, { path: h.path, from: 12, to: 14 })), ["old12", "new12", "new13", "new14"]);
  assert.deepEqual(texts(refLines(h, { path: h.path, from: 13, to: 13 })), ["new13"]);
  // The deleted line 33 stood before new line 35.
  assert.deepEqual(texts(refLines(h, { path: h.path, from: 35, to: 35 })), ["gone33"]);
  assert.deepEqual(texts(refLines(h, { path: h.path, from: 32, to: 34 })), []);
  assert.deepEqual(texts(refLines(h, { path: h.path, from: 12, to: 33, side: "old" })), ["old12", "gone33"]);
  // A deleted file is numbered by its old lines; with nothing after them in the hunk, deleted lines go with the line before.
  assert.deepEqual(texts(refLines(file("src/legacy.cpp"), { path: "src/legacy.cpp", from: 2, to: 3 })), ["l2", "l3"]);
  const tail = parseDiff("diff --git a/t b/t\n--- a/t\n+++ b/t\n@@ -1,3 +1,1 @@\n keep\n-gone1\n-gone2\n")[0];
  assert.deepEqual(texts(refLines(tail, { path: "t", from: 1, to: 1 })), ["gone1", "gone2"]);
});

test("a correct guide is saved, and what it leaves out is listed", () => {
  assert.deepEqual(checkGuide(GUIDE, diff), { problems: [], outside: ["src/new.ts", "pnpm-lock.yaml"] });
  const partly = checkGuide("## A\nText.\n@diff src/gateway.h:13-14\n", diff);
  assert.deepEqual(partly.problems, []);
  assert.deepEqual(partly.outside, ["src/gateway.h:old:12", "src/gateway.h:12", "src/gateway.h:old:33", "src/gateway.cpp", "src/legacy.cpp", "logo.png", "src/new.ts", "pnpm-lock.yaml"]);
});

test("a guide is refused when a reference misses the diff or two of them overlap", () => {
  const problems = (guide: string) => checkGuide(guide, diff).problems;
  assert.deepEqual(problems(""), [
    'The guide has no steps. Each step is a "## <title>" line, one or two sentences on what is in it and why to read it now, and its "@diff" lines.',
  ]);
  assert.deepEqual(problems("## \n"), [
    'Step 1 (line 1) has no title: write it after "## ".',
    "Step 1 has no text: one or two sentences on what is in it and why to read it now.",
    'Step 1 has no "@diff" line: name the part of the diff it is about.',
  ]);
  assert.deepEqual(problems("## A\nText.\n@diff src/nope.ts:1-3\n"), ['Step 1 ("A"): src/nope.ts is not in diff.patch of this round.']);
  assert.deepEqual(problems("## A\nText.\n@diff src/gateway.h:15-20\n"), [
    'Step 1 ("A"): src/gateway.h:15-20 holds no changed lines. The changed lines of src/gateway.h are old:12, 12-14, old:33 (new-file numbers; old: for deleted lines).',
  ]);
  assert.deepEqual(problems("## A\nText.\n@diff src/gateway.cpp:2-5\n## B\nText.\n@diff src/gateway.cpp:4-9\n"), [
    "Step 2 (src/gateway.cpp:4-9) overlaps step 1 (src/gateway.cpp:2-5). Every line of the diff goes to one step at most.",
  ]);
  // Different sides, the same deleted line.
  assert.deepEqual(problems("## A\nText.\n@diff src/gateway.h:12-14\n@diff src/gateway.h:old:12\n"), [
    "Step 1 (src/gateway.h:old:12) overlaps step 1 (src/gateway.h:12-14). Every line of the diff goes to one step at most.",
  ]);
  assert.deepEqual(problems("## A\nText.\n@diff logo.png:1-2\n@diff src/new.ts:old:1\n@diff src/gateway.h:9-3\n"), [
    'Step 1 ("A"): logo.png is a binary file; name it as a whole, without a range.',
    'Step 1 ("A"): src/new.ts is a new file and has no old lines; drop "old:".',
    'Step 1 ("A"): src/gateway.h:9-3: the range ends before it starts.',
  ]);
  assert.match(problems(`## A\n${"Long. ".repeat(120)}\n@diff logo.png\n`)[0], /keep it to one or two sentences/);
});

test("the guide's parts show every line of the diff once, a file in several steps, a hunk cut between two of them", () => {
  const { steps } = parseGuide(GUIDE);
  const view = guideChunks(diff, steps);
  const shown = (chunks: typeof view.outside) => chunks.map((c) => [c.id, c.file.path, c.file.hunks.map((h) => texts(h.lines))]);
  assert.deepEqual(shown(view.steps[0].chunks), [["1.1", "src/gateway.h", [["a10", "a11", "old12", "new12", "new13", "new14", "a13", "a14", "a15"]]]]);
  // The four unchanged lines between the two changes of the hunk split between them.
  assert.deepEqual(shown(view.steps[1].chunks), [["2.1", "src/gateway.cpp", [["c1", "c2", "C2", "C2b", "c3", "c4"]]]]);
  assert.deepEqual(shown(view.steps[2].chunks), [
    ["3.1", "src/gateway.cpp", [["c5", "c6", "c7", "C7", "C7b", "c8", "c9"]]],
    ["3.2", "src/gateway.h", [["b30", "b31", "b32", "gone33", "b34", "b35", "b36"]]],
  ]);
  assert.deepEqual(shown(view.steps[3].chunks), [
    ["4.1", "src/legacy.cpp", [["l1", "l2", "l3"]]],
    ["4.2", "logo.png", []],
  ]);
  assert.deepEqual(shown(view.outside), [
    ["out:src/new.ts", "src/new.ts", [["n1", "n2"]]],
    ["out:pnpm-lock.yaml", "pnpm-lock.yaml", [["lock: 1", "x: 1", "x: 2"]]],
  ]);
  // Every line of every hunk, exactly once.
  const all = [...view.steps.flatMap((s) => s.chunks), ...view.outside].flatMap((c) => c.file.hunks.flatMap((h) => h.lines));
  assert.equal(new Set(all).size, all.length);
  assert.deepEqual(new Set(all), new Set(diff.flatMap((f) => f.hunks.flatMap((h) => h.lines))));
  // A part's hunk is numbered as the lines it holds.
  const half = view.steps[2].chunks[0].file.hunks[0];
  assert.deepEqual([half.oldStart, half.oldLines, half.newStart, half.newLines], [5, 5, 6, 6]);
});

test("a hand-edited guide that overlaps still shows each line once: the first step takes it", () => {
  const view = guideChunks(diff, parseGuide("## A\n@diff src/gateway.cpp:1-11\n## B\n@diff src/gateway.cpp:8-9\n").steps);
  assert.deepEqual(view.steps[1].chunks, []);
  assert.equal(changedLines(view.steps[0].chunks[0].file).length, 6);
});

test("a part of a file expands only into lines no other part shows", () => {
  const cpp = { ...file("src/gateway.cpp"), lineCount: 11 };
  const view = guideChunks([cpp], parseGuide("## A\n@diff src/gateway.cpp:2-3\n").steps);
  const first = view.steps[0].chunks[0].file;
  const own = new Set(first.hunks.flatMap((h) => h.lines));
  const free = layoutSlots(cpp);
  const fenced = layoutSlots(cpp, (l) => !own.has(l));
  assert.equal(sections(free, windowsOf(free, first.hunks), {}).trailing, 7);
  assert.equal(sections(fenced, windowsOf(fenced, first.hunks), {}).trailing, 0);
  const rest = view.outside[0].file;
  const fencedRest = layoutSlots(cpp, (l) => !new Set(rest.hunks.flatMap((h) => h.lines)).has(l));
  assert.equal(sections(fencedRest, windowsOf(fencedRest, rest.hunks), {}).sections[0].up, 0);
});

test("the agent's comment is anchored to lines of the diff as the page anchors them", () => {
  const ref = (text: string) => refAnchor(diff, parseDiffRef(text)!);
  assert.deepEqual(ref("src/gateway.h:12-14"), { kind: "line", file: "src/gateway.h", side: "new", line: 14, startSide: "new", startLine: 12 });
  assert.deepEqual(ref("src/gateway.h:old:12"), { kind: "line", file: "src/gateway.h", side: "old", line: 12 });
  assert.deepEqual(ref("src/gateway.h:old:11-12"), { kind: "line", file: "src/gateway.h", side: "old", line: 12, startSide: "new", startLine: 11 }, "an unchanged line is on the new side");
  assert.deepEqual(ref("src/legacy.cpp:1-3"), { kind: "line", file: "src/legacy.cpp", side: "old", line: 3, startSide: "old", startLine: 1 });
  assert.deepEqual(ref("src/gateway.h"), { kind: "file", file: "src/gateway.h" });
  assert.equal(ref("src/gateway.h:20"), "Line 20 of src/gateway.h is not shown in the diff; its hunks show lines 10-17, 32-37.");
  assert.equal(ref("src/nope.ts:1"), "src/nope.ts is not in diff.patch of this round.");
});

test("a part counts its own added and deleted lines", () => {
  const view = guideChunks(diff, parseGuide(GUIDE).steps);
  const cpp = view.steps[1].chunks[0].file;
  assert.deepEqual([cpp.additions, cpp.deletions, cpp.key], [2, 1, file("src/gateway.cpp").key]);
});

test("a blank line between two steps goes with one of them, and is not listed as left out", () => {
  const two = parseDiff(`diff --git a/two.ts b/two.ts
new file mode 100644
--- /dev/null
+++ b/two.ts
@@ -0,0 +1,7 @@
+function a() {
+}
+
+function b() {
+}
+ \t
+function c() {}
`);
  const guide = "## A\nText.\n@diff two.ts:1-2\n## B\nText.\n@diff two.ts:4-5\n";
  // Line 7 is no blank: it is left out; the blank lines 3 and 6 are not.
  assert.deepEqual(checkGuide(guide, two), { problems: [], outside: ["two.ts:7"] });
  const view = guideChunks(two, parseGuide(guide).steps);
  const lines = (chunks: typeof view.outside) => chunks.map((c) => c.file.hunks.flatMap((h) => h.lines.map((l) => l.newNumber)));
  assert.deepEqual(lines(view.steps[0].chunks), [[1, 2, 3]]);
  assert.deepEqual(lines(view.steps[1].chunks), [[4, 5, 6]]);
  assert.deepEqual(lines(view.outside), [[7]]);
  // A file whose changes are all blank, untouched by the guide, is still named.
  assert.deepEqual(checkGuide("## A\nText.\n@diff two.ts\n", [...two, ...parseDiff("diff --git a/b b/b\n--- a/b\n+++ b/b\n@@ -1,1 +1,2 @@\n x\n+\n")]).outside, ["b"]);
});
