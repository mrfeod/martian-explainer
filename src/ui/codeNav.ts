// Keyboard navigation on the Code page works on the rendered DOM: targets
// (runs of changed rows, files, comment threads) are found by their classes
// under the page's root, in document order, which is also top-to-bottom.
//
// A "file" here is a `section.diff`, told by its `data-nav` (or its path): on
// the guide's view of the Code page it is a part of a file, and one file has
// several.
//
// A step goes through an ordered list of stops, and one function, `locate`,
// says where the reader is in it: how many stops are behind them. The next
// stop, the previous one and the toolbar's "change N of M" all come from that
// number, so they cannot disagree.
//
// A collapsed file renders no rows, so among changes or threads it is a stop
// of its own when it holds some: a step goes to its header and marks it, and
// the reader opens it or goes on. A step never opens a file.
//
// Where the reader is: at the place the last move took them to, while that
// place is still where the move left it on the screen; otherwise wherever the
// page is, measured against a "reading line" just below the sticky headers.

const CHANGE = "tr.chg-start";
const FILE = "section.diff";
const COLLAPSED = `${FILE}.collapsed`;
const THREAD = "tr.comment-row, .file-threads:not(.folded), .thread-avatars";

/** What a file is told by: its `data-nav`, else its path. */
const navId = (el: HTMLElement) => el.dataset.nav ?? el.dataset.path;

/** Gap between the sticky headers and a target scrolled to. */
const MARGIN = 64;

export function scrollPageBy(dy: number) {
  window.scrollTo({ top: window.scrollY + dy });
}

/**
 * Where file headers stick, below the bars that are sticky at this window width: files are scrolled
 * to start here. `root` holds the page. Taken from the stylesheet (the `top` of a file header), not
 * measured on screen: a bar that is not sticky, or not yet stuck, is somewhere else until the page scrolls.
 */
export function filesTop(root: ParentNode | undefined): number {
  const header = root?.querySelector(".diff-header");
  return (header && parseFloat(getComputedStyle(header).top)) || 0;
}

/** Where a change or thread is scrolled to on the Code page: below the toolbar and a file header. */
export function readingLine(root: ParentNode | undefined): number {
  return filesTop(root) + (root?.querySelector(".diff-header")?.getBoundingClientRect().height ?? 0) + MARGIN;
}

/** How many changes or threads a file holds: a collapsed file with none is not a stop among them. */
export type Count = (path: string) => number;

/** The place a move took the reader to: the element, and where on the screen it ended up. */
type Place = { el: HTMLElement; scrollY: number; at: number };

/** `behind` stops are behind the reader; `current`: they are at the last of those, so the previous stop is the one before it. */
type Cursor = { behind: number; current: boolean };

export function createCodeNav(root: () => HTMLElement | undefined) {
  const top = () => filesTop(root());
  const line = () => readingLine(root());
  const all = (selector: string) => [...(root()?.querySelectorAll<HTMLElement>(selector) ?? [])];

  /** Number of `els` whose top is at or above `y` (binary search: they are in vertical order). */
  const countAbove = (els: HTMLElement[], y: number) => {
    let lo = 0;
    let hi = els.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (els[mid].getBoundingClientRect().top <= y) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };

  /** `b` comes after `a` in the document (also when it is inside `a`). */
  const follows = (b: HTMLElement, a: HTMLElement) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

  let last: Place | null = null;
  /** Nothing visited yet at the top of the page: everything is ahead of the reader, and they are in no file. */
  const fresh = () => !last && window.scrollY === 0;
  /** The place the reader is at, while neither they nor the page around it have moved it since they got there. */
  const here = () =>
    last?.el.isConnected && last.scrollY === window.scrollY && Math.abs(last.el.getBoundingClientRect().top - last.at) < 1 ? last : null;
  const settle = (el: HTMLElement) => (last = { el, scrollY: window.scrollY, at: el.getBoundingClientRect().top });

  let focused: HTMLElement[] = [];
  let focusedFile: HTMLElement | null = null;
  /** Marks the rows of the change starting at `start` as the current one. */
  const focusChange = (start: HTMLElement | null) => {
    for (const row of focused) row.classList.remove("chg-focus");
    focused = [];
    for (let row: Element | null = start; row; row = nextRow(row)) {
      if (row.matches("tr.comment-row")) continue;
      if (row !== start && !row.matches("tr.chg")) break;
      focused.push(row as HTMLElement);
    }
    for (const row of focused) row.classList.add("chg-focus");
  };
  /** Marks what the reader is at: the rows of a change, or a collapsed file. Anything else takes the mark off. */
  const mark = (el: HTMLElement | null) => {
    focusChange(el?.matches(CHANGE) ? el : null);
    focusedFile?.classList.remove("file-focus");
    focusedFile = el?.matches(COLLAPSED) ? el : null;
    focusedFile?.classList.add("file-focus");
  };

  /** A move of the reader: `el` goes to the line `y` (as far as the page scrolls) and is the place they are at. */
  const moveTo = (el: HTMLElement, y: number) => {
    scrollPageBy(el.getBoundingClientRect().top - y);
    settle(el);
    mark(el);
  };

  /** Where the reader is among `stops`; `y` is the line they are measured against. */
  const locate = (stops: HTMLElement[], y: number): Cursor => {
    const place = here();
    if (place) {
      const at = stops.indexOf(place.el);
      if (at >= 0) return { behind: at + 1, current: true };
      // At something that is not a stop (an open file, a target of another kind): by the order in the document.
      const next = stops.findIndex((el) => follows(el, place.el));
      return { behind: next < 0 ? stops.length : next, current: false };
    }
    if (fresh()) return { behind: 0, current: false };
    const behind = countAbove(stops, y + 2);
    // The stop at the line itself is the current one.
    return { behind, current: behind > 0 && stops[behind - 1].getBoundingClientRect().top > y - 2 };
  };

  const step = (stops: HTMLElement[], cursor: Cursor, dir: 1 | -1) =>
    stops[dir === 1 ? cursor.behind : cursor.behind - (cursor.current ? 2 : 1)] ?? null;

  /** The `selector` targets in open files: a collapsed file's body may still be on the page, sliding shut (useSlide in Diff.tsx). */
  const open = (selector: string) => all(selector).filter((el) => !el.closest(COLLAPSED));

  /** The `selector` targets on the page and the collapsed files that hold more of them, in document order. */
  const stopsOf = (selector: string, count: Count) => {
    const stops = open(selector);
    // The few collapsed files are put in among the many targets; no target is inside one of them.
    for (const file of all(COLLAPSED)) {
      if (count(navId(file)!) === 0) continue;
      let lo = 0;
      let hi = stops.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (follows(file, stops[mid])) lo = mid + 1;
        else hi = mid;
      }
      stops.splice(lo, 0, file);
    }
    return stops;
  };

  /** Moves a step among the `selector` targets and the collapsed files holding them; false at the end. */
  const move = (selector: string, dir: 1 | -1, count: Count) => {
    const stops = stopsOf(selector, count);
    const stop = step(stops, locate(stops, line()), dir);
    // A file goes where files go, right under the toolbar.
    if (stop) moveTo(stop, stop.matches(FILE) ? top() : line());
    return !!stop;
  };

  const fileOf = (path: string) => all(FILE).find((f) => navId(f) === path);

  /** How many of the `selector` targets are behind the reader, and how many there are, as the next step sees them. */
  const positionOf = (selector: string, count: Count): { index: number; total: number } => {
    const stops = stopsOf(selector, count);
    const { behind } = locate(stops, line());
    let index = 0;
    let total = 0;
    stops.forEach((el, i) => {
      const n = el.matches(FILE) ? count(navId(el)!) : 1;
      total += n;
      if (i < behind) index += n;
    });
    return { index, total };
  };

  return {
    /** Moves to the next/previous change, or collapsed file with changes; returns false when there is none. `count`: the changes of a file. */
    change: (dir: 1 | -1, count: Count) => move(CHANGE, dir, count),
    /** Moves to the next/previous comment thread, or collapsed file with threads. `count`: the threads of a file. */
    thread: (dir: 1 | -1, count: Count) => move(THREAD, dir, count),
    file(dir: 1 | -1): boolean {
      const stops = all(FILE);
      const target = step(stops, locate(stops, top()), dir);
      if (target) moveTo(target, top());
      return !!target;
    },
    /** Scrolls a file's header to the top, or keeps it there (after collapsing a file scrolled past). */
    showFile(path: string) {
      const el = fileOf(path);
      if (el) moveTo(el, top());
    },
    /**
     * The reader has closed the file they were in by a click on its header:
     * they are at that file. The page stays as it is, unless the header was
     * stuck at the top over a file scrolled past, and is out of sight now.
     */
    closedFile(path: string) {
      const el = fileOf(path);
      if (!el) return;
      if (el.getBoundingClientRect().top < top() - 1) return moveTo(el, top());
      settle(el);
      mark(el);
    },
    /**
     * Makes a change to the page that is not a move of the reader (a file
     * elsewhere is closed or opened): the place they are at is put back where
     * it was on the screen.
     */
    stay(change: () => void) {
      const place = here();
      change();
      if (!place?.el.isConnected) return;
      scrollPageBy(place.el.getBoundingClientRect().top - place.at);
      settle(place.el);
    },
    /** A file was opened, in whatever way: it is no longer a collapsed file the reader has stopped at. */
    opened(path: string) {
      if (!focusedFile || navId(focusedFile) !== path) return;
      focusedFile.classList.remove("file-focus");
      focusedFile = null;
    },
    /**
     * The file just moved to, while the reader is still there; otherwise the
     * one under the reading line. Collapsing files makes the page short, so
     * the reading line alone may point at an earlier file.
     */
    currentFile(): string | undefined {
      const place = here();
      if (place) {
        const file = place.el.closest<HTMLElement>(FILE);
        return file ? navId(file) : undefined;
      }
      const files = all(FILE);
      const file = files[Math.max(0, countAbove(files, line()) - 1)];
      return file ? navId(file) : undefined;
    },
    /** The reader is in this file. At the top of a page where nothing was visited they are not in any yet. */
    inFile(path: string): boolean {
      return !fresh() && this.currentFile() === path;
    },
    /** The current change: the focused one, or the last one above the reading line. At a collapsed file there is none. */
    currentChange(): HTMLElement | undefined {
      if (focused[0]?.isConnected) return focused[0];
      if (here()?.el.matches(COLLAPSED)) return undefined;
      const starts = open(CHANGE);
      return starts[countAbove(starts, line() + 2) - 1];
    },
    /** Rows of the current change; the last one is where a comment on it goes. */
    focusedRows: () => focused.filter((r) => r.isConnected),
    /**
     * `index` (1-based; 0 before the first) and `total` of the changes, for
     * the toolbar: the changes behind the reader, as the next step sees them.
     * A collapsed file counts for all the changes it holds.
     */
    position: (count: Count) => positionOf(CHANGE, count),
    /** The same for the comment threads: a row of them under a line, a file's threads, folded avatars; a collapsed file counts for all it holds. */
    threadPosition: (count: Count) => positionOf(THREAD, count),
    clearFocus: () => mark(null),
    focusChange,
  };
}

export type CodeNav = ReturnType<typeof createCodeNav>;

/** The row after `row`, going on into the next chunk's table (see Chunks in Diff.tsx). */
function nextRow(row: Element): Element | null {
  return row.nextElementSibling ?? row.closest(".diff-chunk")?.nextElementSibling?.querySelector("tr") ?? null;
}
