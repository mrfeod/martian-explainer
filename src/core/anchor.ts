// Comment anchors: what a thread is attached to. Shared by the server, the CLI
// and the UI, so nothing here may touch Node APIs.

import { findDiffFile, formatDiffRef, refSide } from "./diff.ts";
import type { Anchor, DiffFile, DiffLine, DiffRef, LineAnchor, Thread } from "./types.ts";

/** The first line of a line anchor: its `startSide`/`startLine`, or the line itself. */
export function rangeStart(a: LineAnchor): { side: LineAnchor["side"]; line: number } {
  return a.startLine !== undefined ? { side: a.startSide ?? a.side, line: a.startLine } : { side: a.side, line: a.line };
}

/** A line anchor covers more than one line. */
export function isRange(a: LineAnchor): boolean {
  const s = rangeStart(a);
  return s.side !== a.side || s.line !== a.line;
}

/** `Line 12`, `Lines 12–15`, `Deleted lines 3–4`, `Deleted line 3 to line 5`. */
export function lineLabel(a: LineAnchor): string {
  const s = rangeStart(a);
  if (!isRange(a)) return a.side === "old" ? `Deleted line ${a.line}` : `Line ${a.line}`;
  if (s.side === a.side) return `${a.side === "old" ? "Deleted lines" : "Lines"} ${s.line}–${a.line}`;
  const end = (side: LineAnchor["side"], n: number) => (side === "old" ? `deleted line ${n}` : `line ${n}`);
  return `${s.side === "old" ? "Deleted line" : "Line"} ${s.line} to ${end(a.side, a.line)}`;
}

/** How the agent and the UI refer to an anchor: `src/a.ts:12-15`, `src/a.ts (whole file)`. */
export function describeAnchor(anchor: Anchor): string {
  if (anchor.kind === "file") return `${anchor.file} (whole file)`;
  if (anchor.kind === "text") return `text of aspect ${anchor.aspect}`;
  if (anchor.kind === "decision") return `decision "${anchor.question}"`;
  const s = rangeStart(anchor);
  if (!isRange(anchor)) return `${anchor.file}:${anchor.line}${anchor.side === "old" ? " (deleted line)" : ""}`;
  if (s.side === anchor.side) return `${anchor.file}:${s.line}-${anchor.line}${anchor.side === "old" ? " (deleted lines)" : ""}`;
  return `${anchor.file}, ${lineLabel(anchor).toLowerCase()}`;
}

export function sameAnchor(a: Anchor, b: Anchor): boolean {
  if (a.kind === "line" && b.kind === "line") {
    const sa = rangeStart(a);
    const sb = rangeStart(b);
    return a.file === b.file && a.side === b.side && a.line === b.line && sa.side === sb.side && sa.line === sb.line;
  }
  if (a.kind === "file" && b.kind === "file") return a.file === b.file;
  if (a.kind === "text" && b.kind === "text") return a.aspect === b.aspect && a.quote === b.quote;
  if (a.kind === "decision" && b.kind === "decision") return a.decision === b.decision && a.quote === b.quote;
  return false;
}

/** The passage an anchor quotes, if it is on one. */
export function anchorQuote(a: Anchor): string | undefined {
  return a.kind === "text" || a.kind === "decision" ? a.quote : undefined;
}

/** The file an anchor is in, if it is in one. */
export function anchorFile(a: Anchor): string | undefined {
  return a.kind === "line" || a.kind === "file" ? a.file : undefined;
}

/**
 * Checks an anchor sent by the UI and keeps only its known fields; throws
 * with a message for the response otherwise. A one-line range is stored as a
 * plain line.
 */
export function parseAnchor(value: unknown): Anchor {
  const v = (value ?? {}) as Record<string, unknown>;
  const str = (k: string) => {
    if (typeof v[k] !== "string" || !v[k]) throw new Error(`anchor.${k} must be a non-empty string`);
    return v[k] as string;
  };
  const side = (k: string) => {
    if (v[k] !== "old" && v[k] !== "new") throw new Error(`anchor.${k} must be "old" or "new"`);
    return v[k] as LineAnchor["side"];
  };
  const num = (k: string) => {
    if (!Number.isInteger(v[k]) || (v[k] as number) < 1) throw new Error(`anchor.${k} must be a positive integer`);
    return v[k] as number;
  };
  switch (v.kind) {
    case "text":
      return { kind: "text", aspect: str("aspect"), quote: str("quote") };
    case "decision":
      return { kind: "decision", decision: str("decision"), question: str("question"), ...(v.quote === undefined ? {} : { quote: str("quote") }) };
    case "file":
      return { kind: "file", file: str("file") };
    case "line": {
      const anchor: LineAnchor = { kind: "line", file: str("file"), side: side("side"), line: num("line") };
      if (v.startLine === undefined) return anchor;
      const ranged: LineAnchor = { ...anchor, startSide: v.startSide === undefined ? anchor.side : side("startSide"), startLine: num("startLine") };
      return isRange(ranged) ? ranged : anchor;
    }
    default:
      throw new Error(`anchor.kind must be "line", "file", "text" or "decision"`);
  }
}

/** Where a line of the diff is anchored: deleted lines on the `old` side, everything else on `new`. */
export function lineSide(line: DiffLine): Pick<LineAnchor, "side" | "line"> {
  return line.kind === "del" ? { side: "old", line: line.oldNumber! } : { side: "new", line: line.newNumber! };
}

/**
 * The anchor of a thread the agent opens with `mex comment <ref>`: a file as a
 * whole (no range), or the lines of the range, which must be lines the diff
 * shows (of its hunks) on that side. Returns why not otherwise.
 */
export function refAnchor(diff: DiffFile[], ref: DiffRef): Anchor | string {
  const file = findDiffFile(diff, ref.path);
  if (!file) return `${ref.path} is not in diff.patch of this round.`;
  if (ref.from === undefined || ref.to === undefined) return { kind: "file", file: file.path };
  if (ref.from > ref.to) return `${formatDiffRef(ref)}: the range ends before it starts.`;
  const old = refSide(file, ref) === "old";
  const lines = file.hunks.flatMap((h) => h.lines);
  const find = (n: number) => lines.find((l) => (old ? l.oldNumber : l.newNumber) === n);
  const first = find(ref.from);
  const last = find(ref.to);
  if (!first || !last) {
    const missing = [...new Set([ref.from, ref.to])].filter((n) => !find(n)).join(" and ");
    const shown = file.hunks.map((h) => (old ? `${h.oldStart}-${h.oldStart + h.oldLines - 1}` : `${h.newStart}-${h.newStart + h.newLines - 1}`)).join(", ");
    return `${old ? "Old line" : "Line"} ${missing} of ${file.path} is not shown in the diff; its hunks show ${old ? "old " : ""}lines ${shown || "none"}.`;
  }
  const end: LineAnchor = { kind: "line", file: file.path, ...lineSide(last) };
  if (first === last) return end;
  const start = lineSide(first);
  return { ...end, startSide: start.side, startLine: start.line };
}

/** The agent started the thread (`mex comment`): a remark on the code for the reviewer, who may answer it. */
export function openedByAgent(thread: Thread): boolean {
  return thread.messages[0]?.author === "agent";
}
