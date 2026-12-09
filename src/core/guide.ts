// The reading guide of a round (`guide.md`, see MVP.md, "Guide"): the round's
// diff in steps, in the order a reviewer should read it. Shared by the CLI
// (`mex guide` checks the file before saving it), the server (parses it for
// the page) and the UI (cuts the diff into the steps' chunks), so nothing here
// may touch Node APIs.
//
//   ## The gateway's contract
//   The new `Request` type and the `Gateway` interface: everything below builds on them.
//   @diff src/gateway.h:20-42
//
//   ## Sending a request
//   ...
//
// A step is a `##` title, one or two sentences of text and one or more `@diff`
// lines, each naming a part of the diff as `@diff` does in an aspect. What a
// reference takes (`refLines`): the changed lines of its range; a range of new
// lines also takes the deleted lines that stand right before them (what they
// replaced), and `path:old:from-to` takes deleted lines by their old numbers.
// A blank changed line no reference takes (one between two functions, say)
// goes with a part next to it rather than counting as left out.

import { findDiffFile, formatDiffRef, parseDiffRef, refSide, sliceHunk } from "./diff.ts";
import type { DiffFile, DiffLine, DiffRef, Hunk } from "./types.ts";

/** The guide in a round directory. */
export const GUIDE_FILE = "guide.md";

/** The longest step text `checkGuide` takes: one or two sentences. */
const MAX_TEXT = 600;

export interface GuideStepSource {
  title: string;
  /** The text under the title, as written (markdown, one or two sentences). */
  text: string;
  refs: DiffRef[];
  /** 1-based line of its `##` title, for messages. */
  line: number;
}

/**
 * The steps of a guide, and what keeps lines of it from being read as part of
 * a step (text before the first step, an `@diff` line that names nothing).
 */
export function parseGuide(source: string): { steps: GuideStepSource[]; problems: string[] } {
  const steps: GuideStepSource[] = [];
  const problems: string[] = [];
  let step: (GuideStepSource & { lines: string[] }) | null = null;
  source.split("\n").forEach((raw, i) => {
    const line = raw.trim();
    if (/^##(\s|$)/.test(raw)) {
      step = { title: raw.replace(/^##\s*/, "").trim(), text: "", refs: [], line: i + 1, lines: [] };
      steps.push(step);
      return;
    }
    if (!step) {
      // A `# Title` of the whole guide is allowed; it is not shown.
      if (line && !/^#\s/.test(raw)) problems.push(`Line ${i + 1}: text before the first step. Every step starts with a "## <title>" line.`);
      return;
    }
    if (/^@diff(\s|$)/.test(line)) {
      const ref = parseDiffRef(line.slice("@diff".length));
      if (ref) step.refs.push(ref);
      else problems.push(`Line ${i + 1}: "${line}" names no part of the diff; write @diff <path>, <path>:<from>-<to> or <path>:old:<from>-<to>.`);
      return;
    }
    if (line) step.lines.push(line);
  });
  return {
    steps: steps.map((s) => {
      const { lines, ...rest } = s as GuideStepSource & { lines: string[] };
      return { ...rest, text: lines.join("\n") };
    }),
    problems,
  };
}

/**
 * The new-file line a deleted line goes with: the first line of the new
 * version after it in its hunk (the deleted lines are what it replaced), or
 * for deleted lines with nothing after them in the hunk, the line before
 * them. A hunk with no new lines at all goes with its `newStart`.
 */
function attachedLines(hunk: Hunk): Map<DiffLine, number> {
  const attached = new Map<DiffLine, number>();
  let next: number | null = null;
  for (let i = hunk.lines.length - 1; i >= 0; i--) {
    const line = hunk.lines[i];
    if (line.newNumber !== null) next = line.newNumber;
    else if (next !== null) attached.set(line, next);
  }
  let prev: number | null = null;
  for (const line of hunk.lines) {
    if (line.newNumber !== null) prev = line.newNumber;
    else if (!attached.has(line)) attached.set(line, prev ?? hunk.newStart);
  }
  return attached;
}

/** A changed line that is empty or only whitespace: no reference has to take it (see `cut`, `checkGuide`). */
const blank = (line: DiffLine) => line.text.trim() === "";

/** The changed lines of `file` that `ref` takes, in the order of the diff. */
export function refLines(file: DiffFile, ref: DiffRef): DiffLine[] {
  const changed = file.hunks.flatMap((h) => h.lines.filter((l) => l.kind !== "context"));
  if (ref.from === undefined || ref.to === undefined) return changed;
  const { from, to } = ref;
  const within = (n: number | null) => n !== null && n >= from && n <= to;
  if (refSide(file, ref) === "old") return changed.filter((l) => l.kind === "del" && within(l.oldNumber));
  return file.hunks.flatMap((h) => {
    const attached = attachedLines(h);
    return h.lines.filter((l) => (l.kind === "add" ? within(l.newNumber) : l.kind === "del" && within(attached.get(l)!)));
  });
}

/**
 * What keeps a guide from being saved, as messages for the agent that wrote
 * it (empty when it is fine), and the changed lines it leaves out, as
 * references, for the agent to know what ends up after the steps. Every
 * reference must name a file of the round's diff and take changed lines; no
 * two references may share a line, nor overlap in their ranges of one side.
 */
export function checkGuide(source: string, diff: DiffFile[]): { problems: string[]; outside: string[] } {
  const { steps, problems } = parseGuide(source);
  if (steps.length === 0) {
    problems.push('The guide has no steps. Each step is a "## <title>" line, one or two sentences on what is in it and why to read it now, and its "@diff" lines.');
  }
  /** Who took each changed line, and each file taken whole that has no lines (a binary file). */
  const taken = new Map<DiffLine, string>();
  const takenFiles = new Map<DiffFile, string>();
  const spans: Array<{ file: DiffFile; side: "old" | "new"; from: number; to: number; whole: boolean; who: string }> = [];
  const reported = new Set<string>();
  const overlap = (who: string, other: string) => {
    const key = `${who}\n${other}`;
    if (reported.has(key)) return;
    reported.add(key);
    problems.push(`${capitalize(who)} overlaps ${other}. Every line of the diff goes to one step at most.`);
  };
  steps.forEach((step, k) => {
    const name = `Step ${k + 1}${step.title ? ` ("${step.title}")` : ""}`;
    if (!step.title) problems.push(`Step ${k + 1} (line ${step.line}) has no title: write it after "## ".`);
    if (!step.text.trim()) problems.push(`${name} has no text: one or two sentences on what is in it and why to read it now.`);
    else if (step.text.length > MAX_TEXT) problems.push(`${name}: the text is ${step.text.length} characters long; keep it to one or two sentences (up to ${MAX_TEXT}).`);
    if (step.refs.length === 0) problems.push(`${name} has no "@diff" line: name the part of the diff it is about.`);
    for (const ref of step.refs) {
      const written = formatDiffRef(ref);
      const file = findDiffFile(diff, ref.path);
      if (!file) {
        problems.push(`${name}: ${ref.path} is not in diff.patch of this round.`);
        continue;
      }
      const whole = ref.from === undefined || ref.to === undefined;
      if (!whole && ref.from! > ref.to!) {
        problems.push(`${name}: ${written}: the range ends before it starts.`);
        continue;
      }
      if (!whole && file.binary) {
        problems.push(`${name}: ${ref.path} is a binary file; name it as a whole, without a range.`);
        continue;
      }
      if (ref.side === "old" && file.status === "added") {
        problems.push(`${name}: ${ref.path} is a new file and has no old lines; drop "old:".`);
        continue;
      }
      const lines = refLines(file, ref);
      if (lines.length === 0 && !file.binary) {
        const why = file.hunks.length === 0 ? `${ref.path} has no changed lines (it is only renamed, or its mode changed): leave it out.` : `${written} holds no changed lines. ${changesOf(file)}`;
        problems.push(`${name}: ${why}`);
        continue;
      }
      const who = `step ${k + 1} (${written})`;
      const side = refSide(file, ref);
      for (const other of spans) {
        if (other.file !== file) continue;
        if (whole || other.whole || (other.side === side && ref.from! <= other.to && other.from <= ref.to!)) overlap(who, other.who);
      }
      spans.push({ file, side, from: ref.from ?? 0, to: ref.to ?? 0, whole, who });
      for (const line of lines) {
        const other = taken.get(line);
        if (other) overlap(who, other);
        else taken.set(line, who);
      }
      if (file.binary && !takenFiles.has(file)) takenFiles.set(file, who);
    }
  });
  // A file no reference touches is named whole; of the others, the changed lines left out but the blank ones,
  // which go with the parts next to them.
  const outside = diff.flatMap((file): string[] => {
    if (file.hunks.length === 0) return takenFiles.has(file) ? [] : [file.path];
    const changed = changedLines(file);
    if (changed.length === 0 || !changed.some((l) => taken.has(l))) return changed.length > 0 ? [file.path] : [];
    return runs(file, changed.filter((l) => !taken.has(l) && !blank(l)));
  });
  return { problems, outside };
}

/** `lines` (changed lines of `file`) as references: runs of consecutive added lines, of deleted ones by their old numbers. */
function runs(file: DiffFile, lines: DiffLine[]): string[] {
  const out: string[] = [];
  const deleted = file.status === "deleted";
  let run: { side: "old" | "new"; from: number; to: number } | null = null;
  const flush = () => {
    if (run) out.push(formatDiffRef({ path: file.path, from: run.from, to: run.to, ...(run.side === "old" && !deleted ? { side: "old" as const } : {}) }));
    run = null;
  };
  for (const line of lines) {
    const side = line.kind === "del" ? "old" : "new";
    const n = (side === "old" ? line.oldNumber : line.newNumber)!;
    if (run && run.side === side && n === run.to + 1) run.to = n;
    else {
      flush();
      run = { side, from: n, to: n };
    }
  }
  flush();
  return out;
}

/** Where the changes of a file are, for a reference that misses them. */
function changesOf(file: DiffFile): string {
  const all = runs(file, file.hunks.flatMap((h) => h.lines.filter((l) => l.kind !== "context")));
  const shown = all.slice(0, 8).map((r) => r.slice(file.path.length + 1));
  return `The changed lines of ${file.path} are ${shown.join(", ")}${all.length > shown.length ? ", …" : ""} (new-file numbers; old: for deleted lines).`;
}

const capitalize = (s: string) => s[0].toUpperCase() + s.slice(1);

/** A part of a file's diff as the guide shows it: a step's reference, or the rest of a file. */
export interface GuideChunk {
  /** Unique on the page: `<step>.<reference>` (from 1) for a step's part, `out:<path>` for the rest of a file. */
  id: string;
  /** The file with only this part's lines, as slices of its hunks: the same line objects. A binary file is whole. */
  file: DiffFile;
  /** What the part was cut by; absent for the rest of a file. */
  ref?: DiffRef;
}

export interface GuideView<S> {
  steps: Array<{ step: S; chunks: GuideChunk[] }>;
  /** The parts of the diff no step takes, by file in the order of `diff`. */
  outside: GuideChunk[];
}

const OUT = "out";

/**
 * Cuts the diff into the parts the steps take, in the order of the steps and
 * of their references, and the rest. Every line of the diff is in exactly one
 * part: a changed line goes to the first reference that takes it, or to the
 * rest; a hunk is cut where the owner of its changed lines changes, the
 * unchanged lines between two parts split between them, the ones at its ends
 * going with the part next to them. A blank changed line no reference takes
 * is cut as an unchanged one: it does not make a part of the rest by itself. A binary file (or one without changed
 * lines) goes whole, to the first reference that names it whole.
 */
export function guideChunks<S extends { refs: DiffRef[] }>(diff: DiffFile[], steps: S[]): GuideView<S> {
  const owner = new Map<DiffLine, string>();
  const wholeOwner = new Map<DiffFile, string>();
  steps.forEach((step, k) =>
    step.refs.forEach((ref, r) => {
      const file = findDiffFile(diff, ref.path);
      if (!file) return;
      const key = `${k + 1}.${r + 1}`;
      if (file.hunks.length === 0) {
        if (ref.from === undefined && !wholeOwner.has(file)) wholeOwner.set(file, key);
        return;
      }
      for (const line of refLines(file, ref)) if (!owner.has(line)) owner.set(line, key);
    }),
  );
  const parts = new Map<string, Map<DiffFile, Hunk[]>>();
  const add = (key: string, file: DiffFile, hunk: Hunk | null) => {
    let files = parts.get(key);
    if (!files) parts.set(key, (files = new Map()));
    const hunks = files.get(file) ?? [];
    if (hunk) hunks.push(hunk);
    files.set(file, hunks);
  };
  for (const file of diff) {
    if (file.hunks.length === 0) add(wholeOwner.get(file) ?? OUT, file, null);
    for (const hunk of file.hunks) for (const [key, start, end] of cut(hunk, owner)) add(key, file, sliceHunk(hunk, start, end));
  }
  const chunk = (id: string, files: Map<DiffFile, Hunk[]> | undefined, ref?: DiffRef): GuideChunk[] =>
    [...(files ?? [])].map(([file, hunks]) => ({ id, file: partOf(file, hunks), ...(ref ? { ref } : {}) }));
  return {
    steps: steps.map((step, k) => ({ step, chunks: step.refs.flatMap((ref, r) => chunk(`${k + 1}.${r + 1}`, parts.get(`${k + 1}.${r + 1}`), ref)) })),
    outside: [...(parts.get(OUT) ?? [])].flatMap(([file, hunks]) => chunk(`${OUT}:${file.path}`, new Map([[file, hunks]]))),
  };
}

/** A file with only some of its hunks' lines, counted as such; a file without hunks stays whole. */
function partOf(file: DiffFile, hunks: Hunk[]): DiffFile {
  if (file.hunks.length === 0) return file;
  const lines = hunks.flatMap((h) => h.lines);
  return { ...file, hunks, additions: lines.filter((l) => l.kind === "add").length, deletions: lines.filter((l) => l.kind === "del").length };
}

/** A hunk cut by the owners of its changed lines: `[owner, start, end)` line indexes, covering it. */
function cut(hunk: Hunk, owner: Map<DiffLine, string>): Array<[string, number, number]> {
  const groups: Array<{ key: string; first: number; last: number }> = [];
  hunk.lines.forEach((line, i) => {
    if (line.kind === "context" || (!owner.has(line) && blank(line))) return;
    const key = owner.get(line) ?? OUT;
    const last = groups.at(-1);
    if (last?.key === key) last.last = i;
    else groups.push({ key, first: i, last: i });
  });
  if (groups.length === 0) return [[OUT, 0, hunk.lines.length]];
  const out: Array<[string, number, number]> = [];
  let start = 0;
  groups.forEach((g, j) => {
    const next = groups[j + 1];
    const end = next ? g.last + 1 + Math.ceil((next.first - g.last - 1) / 2) : hunk.lines.length;
    out.push([g.key, start, end]);
    start = end;
  });
  return out;
}

/** The changed lines of a part of the diff (or of a whole file). */
export function changedLines(file: DiffFile): DiffLine[] {
  return file.hunks.flatMap((h) => h.lines.filter((l) => l.kind !== "context"));
}
