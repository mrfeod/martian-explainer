import { diffGaps } from "./diff.ts";
import type { DiffFile, DiffLine, Hunk } from "./types.ts";

/**
 * GitHub-style expanding of the context around a file's diff.
 *
 * The file is laid out as a sequence of slots: the lines of its hunks and,
 * when its full new version is available (`lineCount`), the unchanged lines
 * between them. Without it, the unknown stretch before each hunk is a break
 * that expanding cannot cross. What is shown is a set of windows over the
 * slots: the hunks on the Code page, the trimmed hunks of an embedded snippet.
 * Expanding grows a window by `EXPAND_STEP` slots; windows that meet merge.
 */

/** Lines revealed per click, as on GitHub. */
export const EXPAND_STEP = 20;

export interface Slot {
  /** A line of the diff and its hunk, or null for an unchanged line between hunks. */
  line: DiffLine | null;
  hunk: Hunk | null;
  /** For unchanged lines: the new-file number; the old one is `n + offset`. */
  n: number;
  offset: number;
}

export interface Layout {
  slots: Slot[];
  /** Slot indexes `b` with unknown lines between slots `b - 1` and `b`. */
  breaks: number[];
}

/**
 * `fence`: lines of the file's hunks that must not be shown (the guide's other
 * parts of the file, see guide.ts): expanding stops at them as at a break, so
 * a window never grows over them.
 */
export function layoutSlots(file: DiffFile, fence?: (line: DiffLine) => boolean): Layout {
  const slots: Slot[] = [];
  const breaks: number[] = [];
  const gaps = file.lineCount !== undefined ? diffGaps(file.hunks, file.lineCount) : null;
  const pushGap = (i: number) => {
    const gap = gaps![i];
    for (let n = gap.start; n <= gap.end; n++) slots.push({ line: null, hunk: null, n, offset: gap.offset });
  };
  file.hunks.forEach((hunk, i) => {
    if (gaps) pushGap(i);
    else if (i > 0) breaks.push(slots.length);
    for (const line of hunk.lines) {
      // A fenced slot is shut off on both sides: nothing reaches it, nothing crosses it.
      if (fence?.(line)) breaks.push(slots.length, slots.length + 1);
      slots.push({ line, hunk, n: 0, offset: 0 });
    }
  });
  if (gaps) pushGap(file.hunks.length);
  return { slots, breaks: fence ? [...new Set(breaks)].sort((a, b) => a - b) : breaks };
}

/** Inclusive slot indexes. */
export interface Window {
  start: number;
  end: number;
}

/**
 * The windows showing `hunks` - the file's own hunks or a snippet's trimmed
 * ones - matched to the layout by line numbers, so a snippet resolved on the
 * server maps onto the full file.
 */
export function windowsOf(layout: Layout, hunks: Hunk[]): Window[] {
  const index = new Map<string, number>();
  layout.slots.forEach((s, i) => s.line && index.set(lineId(s.line), i));
  return hunks.flatMap((h) => {
    const start = h.lines.length ? index.get(lineId(h.lines[0])) : undefined;
    const end = h.lines.length ? index.get(lineId(h.lines[h.lines.length - 1])) : undefined;
    return start !== undefined && end !== undefined ? [{ start, end }] : [];
  });
}

function lineId(l: DiffLine): string {
  return `${l.kind}:${l.oldNumber}:${l.newNumber}`;
}

/** How far each window (by index) has been grown upwards and downwards. */
export type Extensions = Record<number, { up: number; down: number }>;

export interface Section extends Window {
  /** Hidden slots right above the section that "expand up" can reach. */
  up: number;
  /** Hidden slots right below the previous section that "expand down" can reach. */
  down: number;
  /** The hidden stretch above has no break and fits in one step: offer "expand all". */
  all: boolean;
  /** The windows to grow to expand up (the one starting first) and down (the one ending last). */
  upOwner: number;
  downOwner: number;
}

export interface Sections {
  sections: Section[];
  /** Hidden slots below the last section that "expand down" can reach. */
  trailing: number;
  trailingOwner: number;
}

/** The windows grown by `ext`, merged where they meet, with what can be expanded around each. */
export function sections(layout: Layout, base: Window[], ext: Extensions): Sections {
  const { slots, breaks } = layout;
  const lower = (s: number) => Math.max(0, ...breaks.filter((b) => b <= s));
  const upper = (e: number) => Math.min(slots.length, ...breaks.filter((b) => b > e)) - 1;

  const grown = base
    .map((w, i) => ({
      start: Math.max(lower(w.start), w.start - (ext[i]?.up ?? 0)),
      end: Math.min(upper(w.end), w.end + (ext[i]?.down ?? 0)),
      upOwner: i,
      downOwner: i,
    }))
    .sort((a, b) => a.start - b.start);
  const merged: typeof grown = [];
  for (const w of grown) {
    const last = merged[merged.length - 1];
    if (last && w.start <= last.end + 1 && !(w.start === last.end + 1 && breaks.includes(w.start))) {
      if (w.end > last.end) Object.assign(last, { end: w.end, downOwner: w.downOwner });
    } else merged.push({ ...w });
  }

  const result = merged.map((w, k): Section => {
    const prevEnd = k > 0 ? merged[k - 1].end : -1;
    const hidden = w.start - prevEnd - 1;
    const up = w.start - Math.max(prevEnd + 1, lower(w.start));
    const down = k > 0 ? Math.min(w.start - 1, upper(prevEnd)) - prevEnd : 0;
    return { ...w, up, down, all: hidden > 0 && up === hidden && hidden <= EXPAND_STEP };
  });
  const last = merged[merged.length - 1];
  return {
    sections: result,
    trailing: last ? upper(last.end) - last.end : 0,
    trailingOwner: last?.downOwner ?? 0,
  };
}
