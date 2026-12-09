import { For, Show, createEffect, createMemo, createSignal, onCleanup, onMount, untrack, type JSX } from "solid-js";
import { createStore } from "solid-js/store";
import { A } from "@solidjs/router";
import { EXPAND_STEP, layoutSlots, sections, windowsOf, type Extensions, type Slot } from "../../core/expand.ts";
import { useReview } from "../review.tsx";
import type { DiffFile, DiffLine, Hunk, LineAnchor, Source, Thread } from "../../core/types.ts";
import { isRange, lineLabel, rangeStart } from "../../core/anchor.ts";
import { lineKey, lineOf, useComments, type Conversation } from "../comments.tsx";
import { useViewed } from "../viewed.tsx";
import { CommentThread, type FirstComment } from "./CommentThread.tsx";
import { isThreadCollapsed, threadSummary, toggleThreadCollapsed } from "./TextComments.tsx";
import { ChevronDownIcon, ExpandAllIcon, ExpandDownIcon, ExpandUpIcon, PlusIcon } from "../icons.tsx";
import { commentsHidden, foldThread, isFolded, unfoldThread } from "../hiddenThreads.ts";
import { ThreadAvatar, ThreadAvatars } from "./ThreadAvatar.tsx";
import { createSlide } from "../slide.ts";
import { ImageDiff } from "./ImageDiff.tsx";

export type DiffMode = "unified" | "split";

/** Element id of a file on the Code page, used for `#` links from embedded snippets. */
export function fileAnchor(path: string): string {
  return "file-" + path.replace(/[^a-zA-Z0-9]+/g, "-");
}

/**
 * One file of the diff. Used on the Code page (full file, collapsible,
 * generated files collapsed by default) and inside aspect details
 * (`embedded`: only the referenced hunks, always open, links to the Code page).
 * Both expand GitHub-style; a snippet expands within the full file's diff.
 * `wholeChange`: a file of an incremental round's whole change, which takes
 * no comments (they are anchored to the round's own diff).
 * `open`/`onToggle` let the Code page control collapsing; `actions` go to the
 * right end of the header. `wholeFile`: show every line of the file, not just
 * the hunks and their context (when the file's new version is available).
 * Every hunk has a "Viewed" checkbox: its changed lines stay marked wherever
 * the file is shown, so what was read in a snippet is not read again on the
 * Code page.
 * `part`: a part of the file on the Code page (a step of the guide, see
 * core/guide.ts), with a `label` for its header; expanding it never shows the
 * file's other parts, and its file's threads on the file as a whole are shown
 * only with `fileThreads`. `navId` is what the page's keyboard tells it by
 * (codeNav.ts). Off snippets, comments may be hidden (hiddenThreads.ts).
 */
export function Diff(props: {
  file: DiffFile;
  mode?: DiffMode;
  embedded?: boolean;
  wholeChange?: boolean;
  open?: boolean;
  onToggle?: () => void;
  actions?: JSX.Element;
  wholeFile?: boolean;
  /** Called before a hunk's "Viewed" is changed here. */
  onHunkViewed?: () => void;
  part?: { label?: string; fileThreads: boolean };
  navId?: string;
}) {
  const mode = () => props.mode ?? "unified";
  const [ownOpen, setOwnOpen] = createSignal(props.embedded || !props.file.noise);
  const open = () => props.open ?? ownOpen();
  const toggle = () => (props.onToggle ? props.onToggle() : setOwnOpen(!ownOpen()));
  const review = useReview();
  // A snippet holds trimmed hunks; it expands within the full file of the review.
  const full = createMemo(() => ((props.embedded || props.part) && review()?.diff.find((f) => f.path === props.file.path)) || props.file);
  /** A part's file lines that are other parts': never shown here. */
  const fence = createMemo(() => {
    if (!props.part) return undefined;
    const own = new Set(props.file.hunks.flatMap((h) => h.lines));
    return (line: DiffLine) => !own.has(line);
  });
  const hideable = () => !props.embedded;
  const sourceUrl = () => {
    const q = new URLSearchParams({ path: full().path });
    const round = review()?.round.id;
    if (round) q.set("round", round);
    if (props.wholeChange) q.set("full", "1");
    return `/api/source?${q}`;
  };
  const expansion = useExpansion(full, () => props.file.hunks, sourceUrl, () => !!props.wholeFile && open(), fence);
  const fc = useFileComments(() => props.file.path, () => !!props.wholeChange, () => !props.part || props.part.fileThreads, hideable);
  const viewed = useViewed();
  let section: HTMLElement | undefined;
  let header: HTMLElement | undefined;
  const slide = useSlide(open, () => section, () => header);
  const marks: Marks = {
    is: (line) => viewed.isLineViewed(full(), line),
    set: (lines, value) => {
      props.onHunkViewed?.();
      void viewed.setLines(full(), lines, value);
    },
  };

  return (
    <section
      ref={section}
      class="diff"
      classList={{ embedded: props.embedded, collapsed: !open() }}
      id={props.embedded || props.part ? undefined : fileAnchor(props.file.path)}
      data-path={props.file.path}
      data-nav={props.navId}
    >
      <header
        ref={header}
        class="diff-header"
        onClick={() => {
          if (props.embedded) return;
          slide.byClick();
          toggle();
        }}
      >
        <span class="diff-toggle">
          <Show when={!props.embedded}>
            <ChevronDownIcon />
          </Show>
        </span>
        <span class="diff-path">
          <Show when={props.file.status === "renamed"}>
            <span class="muted">{props.file.oldPath} → </span>
          </Show>
          {props.file.path}
        </span>
        <Show when={props.part?.label}>{(label) => <span class="part-label">{label()}</span>}</Show>
        <Show when={props.file.status !== "modified"}>
          <span class={`badge badge-${props.file.status}`}>{props.file.status}</span>
        </Show>
        <Show when={props.file.noise}>
          <span class="badge">generated</span>
        </Show>
        {/* A binary file has no lines to count; the empty stat still keeps what follows at the right end. */}
        <span class="stat">
          <Show when={!props.file.binary}>
            <span class="add">+{props.file.additions}</span> <span class="del">−{props.file.deletions}</span>
          </Show>
        </span>
        <Show when={props.embedded}>
          <A class="diff-open" href={review.link(`/code#${fileAnchor(props.file.path)}`)}>
            Open in Code
          </A>
        </Show>
        <Show when={fc.canComment() || props.actions}>
          <span class="diff-actions" onClick={(e) => e.stopPropagation()}>
            <Show when={fc.canComment()}>
              <button
                class="file-comment"
                title="Comment on the whole file"
                onClick={() => {
                  if (!open()) toggle();
                  fc.compose();
                }}
              >
                Comment on file
              </button>
            </Show>
            {props.actions}
          </span>
        </Show>
      </header>
      {/* Stays mounted while it slides shut (useSlide). */}
      <Show when={slide.mounted()}>
        <div class="diff-content" ref={slide.ref}>
          <Show when={fc.conversations().length > 0}>
            <div class="file-threads">
              <For each={fc.conversations()}>
                {(c) => (
                  <InlineCard
                    label="Whole file"
                    conversation={c}
                    first={{ placeholder: "Ask about the file as a whole or leave a comment", start: fc.start, cancel: fc.cancel }}
                    hideable={hideable()}
                  />
                )}
              </For>
            </div>
          </Show>
          <Show when={fc.folded().length > 0}>
            <div class="file-threads folded">
              <span class="folded-label">Whole file</span>
              <ThreadAvatars threads={fc.folded()} />
            </div>
          </Show>
          <Show when={!props.file.binary} fallback={<BinaryFile file={props.file} round={review()?.round.id} wholeChange={props.wholeChange} />}>
            {/* A deleted file's diff already has every line; anything else without its new version stays in hunks. */}
            <Show when={props.wholeFile && props.file.lineCount === undefined && props.file.status !== "deleted"}>
              <div class="diff-note">Only the changes are shown: the full file is not available (the code on disk may no longer match this diff).</div>
            </Show>
            <Show when={expansion.error()?.action === "whole" && expansion.error()}>
              {(e) => <div class="diff-note error">{e().message}</div>}
            </Show>
            <Show when={mode() === "unified"} fallback={<SplitTable file={props.file} blocks={expansion.blocks()} expansion={expansion} marks={marks} noComments={props.wholeChange} hideable={hideable()} />}>
              <UnifiedTable file={props.file} blocks={expansion.blocks()} expansion={expansion} marks={marks} noComments={props.wholeChange} hideable={hideable()} />
            </Show>
          </Show>
        </div>
      </Show>
    </section>
  );
}

/**
 * The body of a binary file. A refetched review is merged into the old one by position, so this `Diff` may be
 * handed another file; the image view is made anew for each (its key names the content), and nothing it
 * loaded or was set to goes over to the next one.
 */
function BinaryFile(props: { file: DiffFile; round?: string; wholeChange?: boolean }) {
  return (
    <Show when={props.file.key} keyed>
      {(_key) => <ImageDiff file={props.file} round={props.round} wholeChange={props.wholeChange} />}
    </Show>
  );
}

/**
 * A file's body slides (slide.ts) only as far as the window shows it: what lies below the window changes at
 * once, unseen. A close is at once while the header is stuck over the file scrolled past (the page goes back to
 * the file then, see closedFile in codeNav.ts), and near the end of the page (the window would follow the page as
 * it shortens): in both the file would move on the screen, and the keyboard's place in the diff is kept by where
 * things are on the screen.
 */
function useSlide(open: () => boolean, section: () => HTMLElement | undefined, header: () => HTMLElement | undefined) {
  const room = (el: HTMLElement) => Math.max(0, innerHeight - el.getBoundingClientRect().top);
  return createSlide(open, {
    reach: (body, height) => Math.min(height, room(body)),
    // Measured before the browser has laid out the new chunks, the body would have their guessed height (the
    // lines without the comments among them), and slide to that before jumping to its own.
    prepare: (body) => settleChunksIn(body, 0, innerHeight),
    shutAtOnce: (body) => {
      const s = section(), h = header();
      const stuck = !!s && !!h && s.getBoundingClientRect().top < h.getBoundingClientRect().top - 1;
      const pulls = document.documentElement.scrollHeight - body.getBoundingClientRect().height < scrollY + innerHeight;
      return stuck || pulls;
    },
  });
}

/**
 * A diff chunk the browser has not laid out yet takes a guessed height (Chunks), and new chunks on screen are
 * only laid out a frame after they appear. This lays out at once the chunks in `root` between `above` and `below`
 * (from the window's top), for the frames until the browser keeps their real size itself.
 */
export function settleChunksIn(root: ParentNode, above: number, below: number) {
  const eager: HTMLElement[] = [];
  for (const chunk of root.querySelectorAll<HTMLElement>(".diff-chunk")) {
    const rect = chunk.getBoundingClientRect(); // each read sees the real heights of the ones made eager before
    if (rect.top > below) break;
    if (rect.bottom < above) continue;
    chunk.classList.add("eager");
    eager.push(chunk);
  }
  // From then on content-visibility keeps their remembered size.
  requestAnimationFrame(() => requestAnimationFrame(() => eager.forEach((c) => c.classList.remove("eager"))));
}

/** The changed lines marked as viewed, for the file a diff shows. */
type Marks = { is: (line: DiffLine) => boolean; set: (lines: DiffLine[], viewed: boolean) => void };

/**
 * A hunk header row, with what can be expanded above it (`target` is the
 * section index). `slot`: the layout slot it stands before, for chunking.
 * `changed`: the changed lines of its section, which "Viewed" marks.
 */
type HeaderBlock = { kind: "header"; hunk: Hunk | null; target: number; up: boolean; down: boolean; all: boolean; slot: number; changed: DiffLine[] };
/** Lines of consecutive slots, the first at slot `first`. */
type LinesBlock = { kind: "lines"; lines: DiffLine[]; first: number };
type Block = HeaderBlock | LinesBlock;

/**
 * A failed load of the file's new version and what it was for: showing the
 * whole file (reported above the file) or expanding section `target`
 * (reported in that section's header row, next to the arrow clicked).
 */
type LoadError = { action: "whole"; message: string } | { action: "expand"; target: number; message: string };

/**
 * The rows of a diff as expandable sections (see `core/expand.ts`). `file` is
 * the full file from the review; `shown` the hunks to start from - the file's
 * own, or a snippet's trimmed ones. The file's new version is fetched on the
 * first expand that needs it, or as soon as `wholeFile` asks for every line.
 */
function useExpansion(file: () => DiffFile, shown: () => Hunk[], sourceUrl: () => string, wholeFile: () => boolean, fence: () => ((line: DiffLine) => boolean) | undefined) {
  const [source, setSource] = createSignal<Source["lines"] | null>(null);
  const [error, setError] = createSignal<LoadError | null>(null);
  const [ext, setExt] = createStore<Extensions>({});
  const layout = createMemo(() => layoutSlots(file(), fence()));
  /** The whole file is shown: every slot, once the unchanged lines are loaded. */
  const whole = createMemo(() => wholeFile() && !!source() && layout().breaks.length === 0 && layout().slots.length > 0);
  const base = createMemo(() => (whole() ? [{ start: 0, end: layout().slots.length - 1 }] : windowsOf(layout(), shown())));
  const current = createMemo(() => sections(layout(), base(), ext));

  /** Fetches the file's new version once; `failed` describes the error if that fails. */
  const loadSource = async (failed: (message: string) => LoadError): Promise<boolean> => {
    if (file().lineCount === undefined || source()) return true;
    try {
      const res = await fetch(sourceUrl());
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? res.status);
      setSource((body as Source).lines);
      setError(null);
      return true;
    } catch (err) {
      setError(failed(String(err instanceof Error ? err.message : err)));
      return false;
    }
  };
  createEffect(() => {
    // The error of a failed whole-file load goes with the mode; a failed expand keeps its own.
    if (wholeFile()) void loadSource((reason) => ({ action: "whole", message: `Cannot show the whole file: ${reason}` }));
    else if (untrack(error)?.action === "whole") setError(null);
  });

  const unchanged = new Map<number, DiffLine>();
  const lineOf = (slot: Slot): DiffLine => {
    if (slot.line) return slot.line;
    let line = unchanged.get(slot.n);
    if (!line) {
      const src = source()![slot.n - 1];
      const n = slot.n;
      unchanged.set(n, (line = { kind: "context", oldNumber: n + slot.offset, newNumber: n, text: src.text, html: src.html }));
    }
    return line;
  };

  const blocks = createMemo((): Block[] => {
    const { slots } = layout();
    const { sections: list, trailing } = current();
    const out: Block[] = [];
    list.forEach((sec, k) => {
      const lines = slots.slice(sec.start, sec.end + 1).map(lineOf);
      if (whole()) return out.push({ kind: "lines", lines, first: sec.start });
      const hunk = slots.slice(sec.start, sec.end + 1).find((s) => s.hunk)?.hunk ?? null;
      const changed = lines.filter((l) => l.kind !== "context");
      out.push({ kind: "header", hunk: headerHunk(lines, hunk), target: k, up: sec.up > 0, down: sec.down > 0, all: sec.all, slot: sec.start, changed });
      out.push({ kind: "lines", lines, first: sec.start });
    });
    if (trailing > 0)
      out.push({ kind: "header", hunk: null, target: list.length, up: false, down: true, all: trailing <= EXPAND_STEP, slot: slots.length, changed: [] });
    return out;
  });

  const expand = async (target: number, direction: "up" | "down" | "all") => {
    if (!(await loadSource((reason) => ({ action: "expand", target, message: `Cannot expand: ${reason}` })))) return;
    const { sections: list, trailing, trailingOwner } = current();
    const grow = (owner: number, side: "up" | "down", by: number) => {
      const e = ext[owner] ?? { up: 0, down: 0 };
      setExt(owner, { ...e, [side]: e[side] + by });
    };
    const sec = list[target];
    if (!sec) grow(trailingOwner, "down", direction === "all" ? trailing : EXPAND_STEP);
    else if (direction === "down") grow(list[target - 1].downOwner, "down", EXPAND_STEP);
    else grow(sec.upOwner, "up", direction === "all" ? sec.up : EXPAND_STEP);
  };

  return { blocks, expand, error };
}

/** `@@ -a,b +c,d @@ context` for the lines of a section; the context comes from the hunk it overlaps. */
function headerHunk(lines: DiffLine[], hunk: Hunk | null): Hunk {
  return {
    header: hunk?.header ?? "",
    oldStart: lines.find((l) => l.oldNumber !== null)?.oldNumber ?? 0,
    oldLines: lines.filter((l) => l.kind !== "add").length,
    newStart: lines.find((l) => l.newNumber !== null)?.newNumber ?? 0,
    newLines: lines.filter((l) => l.kind !== "del").length,
    lines: [],
  };
}

type Expansion = ReturnType<typeof useExpansion>;

/**
 * Threads on the file as a whole and their composer, opened from the file header. `shown`: the threads are
 * shown here (a part of a file shows them only once); `hideable`: they fold to avatars while comments are hidden.
 */
function useFileComments(file: () => string, disabled: () => boolean, shown: () => boolean, hideable: () => boolean) {
  const comments = useComments();
  const [composing, setComposing] = createSignal(false);
  // The comment being written; once sent it is a thread, and the next comment gets a new one.
  const [pending, setPending] = createSignal(comments.newConversation());
  const threads = () => (disabled() || !shown() ? [] : comments.fileThreads(file()));
  const folded = (t: Thread) => hideable() && isFolded(t.id);
  const conversations = createMemo(() => (disabled() ? [] : comments.conversations(threads().filter((t) => !folded(t)), composing() ? pending() : undefined)));
  return {
    /** The threads, then the comment being written. */
    conversations,
    /** The threads folded to their avatars. */
    folded: () => threads().filter(folded),
    canComment: () => !disabled() && !comments.readOnly(),
    composing,
    compose: () => setComposing(true),
    cancel: () => setComposing(false),
    start: async (text: string) => {
      // A comment just written stays open while the rest are hidden.
      await comments.start({ kind: "file", file: file() }, text, pending(), unfoldThread);
      setComposing(false);
      setPending(comments.newConversation());
    },
  };
}

/** How far the pointer must move after pressing before a press becomes a drag. */
const DRAG_THRESHOLD = 4;

type Selection = { from: DiffLine; to: DiffLine };

/**
 * Comment state shared by both table layouts: existing threads per line, the
 * lines being commented on, and the lines of the thread under the pointer.
 * `lines` are the shown lines in the unified diff's order, which is the order
 * of a range. `disabled`: no threads and no new comments.
 *
 * A comment starts in the line-number gutter: a click selects a line,
 * dragging selects a range, and shift+click extends the current selection.
 * The composer opens under the last selected line once the pointer is
 * released. While dragging, the open composer stays where it is (`committed`)
 * and only the selection being dragged (`live`) changes, so no rows move
 * under the pointer.
 */
function useLineComments(file: () => DiffFile, lines: () => DiffLine[], disabled: () => boolean, hideable: () => boolean) {
  const comments = useComments();
  const threads = createMemo(() => (disabled() ? new Map<string, Thread[]>() : comments.lineThreads(file().path)));
  const folded = (t: Thread) => hideable() && isFolded(t.id);
  const anchorOf = (line: DiffLine): LineAnchor => ({ kind: "line", file: file().path, ...lineOf(line) });
  const keyOf = (line: DiffLine) => lineKey(anchorOf(line));
  const order = createMemo(() => new Map(lines().map((l, i) => [keyOf(l), i])));
  const byKey = createMemo(() => new Map(lines().map((l) => [keyOf(l), l])));

  const [committed, setCommitted] = createSignal<Selection | null>(null);
  const [live, setLive] = createSignal<Selection | null>(null);
  const [draft, setDraft] = createSignal("");
  const [hovered, setHovered] = createSignal<LineAnchor | null>(null);
  /** The element holding the table: drags only extend over its lines. */
  let host: HTMLElement | undefined;

  /** A selection in diff order, with the index range it covers. */
  const spanOf = (s: Selection | null) => {
    if (!s) return null;
    const a = order().get(keyOf(s.from)) ?? 0;
    const b = order().get(keyOf(s.to)) ?? 0;
    return a <= b ? { first: s.from, last: s.to, lo: a, hi: b } : { first: s.to, last: s.from, lo: b, hi: a };
  };
  const shown = createMemo(() => spanOf(live() ?? committed()));
  const composed = createMemo(() => spanOf(committed()));
  const selectionAnchor = (): LineAnchor => {
    const { first, last } = composed()!;
    const end = anchorOf(last);
    if (first === last) return end;
    const start = anchorOf(first);
    return { ...end, startSide: start.side, startLine: start.line };
  };
  const within = (line: DiffLine, lo: number, hi: number) => {
    const i = order().get(keyOf(line));
    return i !== undefined && i >= lo && i <= hi;
  };

  const begin = (line: DiffLine, extend: boolean) => {
    const base = extend ? committed() : null;
    setLive(base ? { from: base.from, to: line } : { from: line, to: line });
  };
  const commit = () => {
    const s = live();
    if (!s) return;
    const extended = committed() && s.from === committed()!.from && s !== committed();
    if (!extended) setDraft("");
    setCommitted(s);
    setLive(null);
  };
  const extendTo = (line: DiffLine) => {
    const s = live();
    if (s && s.to !== line) setLive({ from: s.from, to: line });
  };

  // A press in the gutter: pointer moves over this table's lines extend the
  // selection once the pointer has really moved; release commits it.
  let origin: { x: number; y: number } | null = null;
  let moved = false;
  const move = (e: PointerEvent) => {
    if (!origin) return;
    if (!moved && Math.hypot(e.clientX - origin.x, e.clientY - origin.y) < DRAG_THRESHOLD) return;
    moved = true;
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-line-key]");
    const line = el && host?.contains(el) ? byKey().get(el.dataset.lineKey!) : undefined;
    if (line) extendTo(line);
  };
  const release = () => {
    origin = null;
    window.removeEventListener("pointermove", move);
    document.body.classList.remove("selecting-lines");
    commit();
  };

  // The comment being written; once sent it is a thread, and the next comment gets a new one.
  const [pending, setPending] = createSignal(comments.newConversation());
  const cancel = () => {
    setCommitted(null);
    setLive(null);
    setDraft("");
  };

  return {
    anchorOf,
    keyOf,
    canComment: () => !disabled() && !comments.readOnly(),
    hideable,
    setHost: (el: HTMLElement) => (host = el),
    /** The shown line with this `data-line-key`. */
    lineOf: (key: string) => byKey().get(key),
    hasSelection: () => !!shown(),
    /** The threads under a line, then the comment being written on the selection that ends there. */
    conversationsOf: (line: DiffLine) =>
      comments.conversations((threads().get(keyOf(line)) ?? []).filter((t) => !folded(t)), composed()?.last === line ? pending() : undefined),
    /** The threads under a line folded to their avatars, while comments are hidden. */
    foldedOf: (line: DiffLine) => (threads().get(keyOf(line)) ?? []).filter(folded),
    /** Pointer down in a line's gutter: starts a selection there, or extends the current one with shift. */
    press: (e: PointerEvent, line: DiffLine) => {
      if (e.button !== 0 || disabled() || comments.readOnly()) return;
      // No text selection, and no focus jump, while dragging over the lines.
      e.preventDefault();
      begin(line, e.shiftKey);
      origin = { x: e.clientX, y: e.clientY };
      moved = false;
      document.body.classList.add("selecting-lines");
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", release, { once: true });
    },
    /** A `+` clicked from the keyboard or by the `c` shortcut: select at once, no drag. */
    select: (line: DiffLine, extend: boolean) => {
      begin(line, extend);
      commit();
    },
    isSelected: (line: DiffLine) => {
      const sp = shown();
      return !!sp && within(line, sp.lo, sp.hi);
    },
    /** In the range of the thread under the pointer: its line numbers take the card's yellow. */
    isHighlighted: (line: DiffLine) => {
      const a = hovered();
      if (!a) return false;
      const hi = order().get(lineKey(a));
      if (hi === undefined) return false;
      const s = rangeStart(a);
      return within(line, order().get(lineKey(s)) ?? hi, hi);
    },
    hover: setHovered,
    /** What the comment being written is on; null without a selection. */
    selectionAnchor: () => (composed() ? selectionAnchor() : null),
    draft,
    setDraft,
    cancel,
    start: async (text: string) => {
      // A comment just written stays open while the rest are hidden.
      await comments.start(selectionAnchor(), text, pending(), unfoldThread);
      cancel();
      setPending(comments.newConversation());
    },
  };
}

type LineComments = ReturnType<typeof useLineComments>;

function UnifiedTable(props: { file: DiffFile; blocks: Block[]; expansion: Expansion; marks: Marks; noComments?: boolean; hideable?: boolean }) {
  const lc = useLineComments(() => props.file, () => shownLines(props.blocks), () => !!props.noComments, () => !!props.hideable);
  const chunks = createMemo(() =>
    chunked(props.blocks, (lines, first) => lines.map((line, i): [UnifiedRow, number] => [unifiedRow(line), first + i])),
  );
  const rows = () => chunks().rows;
  const starts = createMemo(() => changeStarts(rows(), (row) => row.kind === "line" && row.line.kind !== "context"));
  return (
    <div class="diff-body" ref={lc.setHost}>
      <SelectionFrames lc={lc} rows={rows} />
      <Chunks chunks={chunks()} class="unified" commentable={lc.canComment()} cols={UNIFIED_COLS}>
            {(row) =>
              row.kind === "header" ? (
                <HunkRow header={row} expansion={props.expansion} marks={props.marks} numCols={2} cols={4} />
              ) : (
                <>
                  <tr
                    class={`line ${row.line.kind}`}
                    classList={{ chg: row.line.kind !== "context", "chg-start": starts().has(row), viewed: props.marks.is(row.line), "thread-hover": lc.isHighlighted(row.line) }}
                    data-line-key={lc.keyOf(row.line)}
                  >
                    <td class="num" onPointerDown={(e) => lc.press(e, row.line)}>
                      {row.line.oldNumber}
                    </td>
                    <td class="num" onPointerDown={(e) => lc.press(e, row.line)}>
                      {row.line.newNumber}
                    </td>
                    <td class="marker" onPointerDown={(e) => lc.press(e, row.line)}>
                      {marker(row.line)}
                      <AddCommentButton lc={lc} line={row.line} />
                      <ThreadAvatars threads={lc.foldedOf(row.line)} />
                    </td>
                    <td class="code" innerHTML={row.line.html} />
                  </tr>
                  <LineThreads line={row.line} lc={lc} cols={4} />
                </>
              )
            }
      </Chunks>
    </div>
  );
}

function SplitTable(props: { file: DiffFile; blocks: Block[]; expansion: Expansion; marks: Marks; noComments?: boolean; hideable?: boolean }) {
  const lc = useLineComments(() => props.file, () => shownLines(props.blocks), () => !!props.noComments, () => !!props.hideable);
  const key = (line: DiffLine | null) => (line ? lc.keyOf(line) : undefined);
  const press = (e: PointerEvent, line: DiffLine | null) => line && lc.press(e, line);
  const chunks = createMemo(() =>
    chunked(props.blocks, (lines, first) => {
      // A pair is placed by its first line's slot.
      const slot = new Map(lines.map((l, i) => [l, first + i]));
      return pairLines(lines).map(([left, right]): [SplitRow, number] => [pairRow(left, right), slot.get((left ?? right)!)!]);
    }),
  );
  const rows = () => chunks().rows;
  const changed = (row: SplitRow) => row.kind === "pair" && (row.left?.kind ?? "add") !== "context";
  const starts = createMemo(() => changeStarts(rows(), changed));
  /** Every changed line of the row is marked as viewed. */
  const viewed = (row: SplitRow & { kind: "pair" }) =>
    changed(row) && [row.left, row.right].every((l) => !l || l.kind === "context" || props.marks.is(l));
  return (
    <div class="diff-body" ref={lc.setHost}>
      <SelectionFrames lc={lc} rows={rows} />
      <Chunks chunks={chunks()} class="split" commentable={lc.canComment()} cols={SPLIT_COLS}>
            {(row) =>
              row.kind === "header" ? (
                <HunkRow header={row} expansion={props.expansion} marks={props.marks} numCols={1} cols={4} />
              ) : (
                <>
                  <tr class="line" classList={{ chg: changed(row), "chg-start": starts().has(row), viewed: viewed(row) }}>
                    <td
                      class={`num ${row.left?.kind ?? "empty"}`}
                      classList={{ "thread-hover": !!row.left && lc.isHighlighted(row.left) }}
                      data-line-key={key(row.left)}
                      onPointerDown={(e) => press(e, row.left)}
                    >
                      {row.left?.oldNumber}
                      <Show when={row.left}>{(l) => <AddCommentButton lc={lc} line={l()} />}</Show>
                      {/* An unchanged line's threads are on its new side. */}
                      <Show when={row.left !== row.right && row.left}>{(l) => <ThreadAvatars threads={lc.foldedOf(l())} />}</Show>
                    </td>
                    <td class={`code ${row.left?.kind ?? "empty"}`} innerHTML={row.left?.html ?? ""} data-line-key={key(row.left)} />
                    <td
                      class={`num ${row.right?.kind ?? "empty"}`}
                      classList={{ "thread-hover": !!row.right && lc.isHighlighted(row.right) }}
                      data-line-key={key(row.right)}
                      onPointerDown={(e) => press(e, row.right)}
                    >
                      {row.right?.newNumber}
                      <Show when={row.right !== row.left && row.right}>{(r) => <AddCommentButton lc={lc} line={r()} />}</Show>
                      <Show when={row.right}>{(r) => <ThreadAvatars threads={lc.foldedOf(r())} />}</Show>
                    </td>
                    <td class={`code ${row.right?.kind ?? "empty"}`} innerHTML={row.right?.html ?? ""} data-line-key={key(row.right)} />
                  </tr>
                  <Show when={row.left}>{(l) => <LineThreads line={l()} lc={lc} cols={4} />}</Show>
                  <Show when={row.right !== row.left && row.right}>{(r) => <LineThreads line={r()} lc={lc} cols={4} />}</Show>
                </>
              )
            }
      </Chunks>
    </div>
  );
}

/** Slots per chunk of a diff table. */
const CHUNK_SLOTS = 100;
/** Height of a line row, for the size of a chunk not laid out yet: the line height of `.diff-table` in styles.css. */
const ROW_HEIGHT = 20;

/** The rows of a table, and the same rows grouped by chunk (`ids` in order). */
type Chunked<T> = { rows: T[]; ids: number[]; byId: Map<number, T[]> };

/**
 * Groups the rows of the blocks into chunks by the layout slot they show: a
 * chunk holds the rows of `CHUNK_SLOTS` consecutive slots, so expanding adds
 * rows to chunks and never moves rows between them (which would recreate the
 * rows, an open comment composer among them). `lineRows` makes the rows of a
 * lines block, each with its slot; a header goes with the slot after it.
 */
function chunked<T>(blocks: Block[], lineRows: (lines: DiffLine[], first: number) => Array<[T, number]>): Chunked<T | HeaderBlock> {
  const rows: Array<T | HeaderBlock> = [];
  const ids: number[] = [];
  const byId = new Map<number, Array<T | HeaderBlock>>();
  const add = (row: T | HeaderBlock, slot: number) => {
    const id = Math.floor(slot / CHUNK_SLOTS);
    let chunk = byId.get(id);
    if (!chunk) {
      byId.set(id, (chunk = []));
      ids.push(id);
    }
    chunk.push(row);
    rows.push(row);
  };
  for (const b of blocks) {
    if (b.kind === "header") add(b, b.slot);
    else for (const [row, slot] of lineRows(b.lines, b.first)) add(row, slot);
  }
  return { rows, ids, byId };
}

type Cols = Array<"num" | "marker" | "code">;
const UNIFIED_COLS: Cols = ["num", "num", "marker", "code"];
const SPLIT_COLS: Cols = ["num", "code", "num", "code"];

/**
 * A diff table as one table per chunk, all with the same fixed columns so
 * they line up as one. Chunks off screen are skipped by the browser
 * (`content-visibility: auto`): a whole file of thousands of lines is then
 * styled and laid out only around the viewport.
 */
function Chunks<T>(props: { chunks: Chunked<T>; class: string; commentable: boolean; cols: Cols; children: (row: T) => JSX.Element }) {
  return (
    <For each={props.chunks.ids}>
      {(id) => {
        const rows = () => props.chunks.byId.get(id) ?? [];
        return (
          <div class="diff-chunk" style={{ "contain-intrinsic-block-size": `auto ${rows().length * ROW_HEIGHT}px` }}>
            <table class={`diff-table ${props.class}`} classList={{ commentable: props.commentable }}>
              <colgroup>
                <For each={props.cols}>{(c) => <col class={c === "code" ? undefined : `col-${c}`} />}</For>
              </colgroup>
              <tbody>
                <For each={rows()}>{props.children}</For>
              </tbody>
            </table>
          </div>
        );
      }}
    </For>
  );
}

/**
 * The frame drawn over the table around the lines selected for a new comment
 * (the lines of a thread under the pointer light their numbers instead, see
 * `thread-hover`). Measured from the cells marked with `data-line-key`, so the frame
 * keeps the diff's colours visible and spans whatever cells the lines occupy
 * (one side or both in the split view). Re-measured when the selection or
 * the rows change, and when the table resizes (threads opening, expanding).
 */
function SelectionFrames(props: { lc: LineComments; rows: () => unknown }) {
  type Box = { top: number; left: number; width: number; height: number };
  const [tick, setTick] = createSignal(0);
  const [selected, setSelected] = createSignal<Box | null>(null);
  let frames!: HTMLDivElement;
  const host = () => frames?.parentElement ?? undefined;

  onMount(() => {
    const observer = new ResizeObserver(() => setTick((n) => n + 1));
    observer.observe(host()!);
    onCleanup(() => observer.disconnect());
  });

  const measure = (active: boolean, test: (line: DiffLine) => boolean): Box | null => {
    const el = host();
    if (!active || !el) return null;
    const base = el.getBoundingClientRect();
    let top = Infinity, left = Infinity, right = -Infinity, bottom = -Infinity;
    for (const cell of el.querySelectorAll<HTMLElement>("[data-line-key]")) {
      const line = props.lc.lineOf(cell.dataset.lineKey!);
      if (!line || !test(line)) continue;
      const r = cell.getBoundingClientRect();
      top = Math.min(top, r.top);
      left = Math.min(left, r.left);
      right = Math.max(right, r.right);
      bottom = Math.max(bottom, r.bottom);
    }
    if (top === Infinity) return null;
    return { top: top - base.top, left: left - base.left, width: right - left, height: bottom - top };
  };
  // Effects run after the DOM is updated, so the cells are where they will be shown.
  createEffect(() => {
    tick();
    props.rows();
    setSelected(measure(props.lc.hasSelection(), props.lc.isSelected));
  });

  const style = (b: Box) => ({ top: `${b.top}px`, left: `${b.left}px`, width: `${b.width}px`, height: `${b.height}px` });
  return (
    <div ref={frames} class="line-frames" aria-hidden="true">
      <Show when={selected()}>{(b) => <div class="line-frame" style={style(b())} />}</Show>
    </div>
  );
}

/**
 * The first rows of the runs of changed rows: the targets of the Code page's
 * next/previous change keys, found in the DOM by their `chg-start` class.
 */
function changeStarts<T>(rows: T[], isChange: (row: T) => boolean): Set<T> {
  const starts = new Set<T>();
  rows.forEach((row, i) => isChange(row) && !(i > 0 && isChange(rows[i - 1])) && starts.add(row));
  return starts;
}

// Row objects are cached per line so that <For> keeps the rows, and any open
// comment composer, when the blocks are rebuilt after an expand.

type UnifiedRow = HeaderBlock | { kind: "line"; line: DiffLine };
type SplitRow = HeaderBlock | { kind: "pair"; left: DiffLine | null; right: DiffLine | null };

const unifiedRows = new WeakMap<DiffLine, UnifiedRow>();
function unifiedRow(line: DiffLine): UnifiedRow {
  let row = unifiedRows.get(line);
  if (!row) unifiedRows.set(line, (row = { kind: "line", line }));
  return row;
}

const splitRows = new WeakMap<DiffLine, SplitRow & { kind: "pair" }>();
function pairRow(left: DiffLine | null, right: DiffLine | null): SplitRow {
  const key = (left ?? right)!;
  let row = splitRows.get(key);
  if (!row || row.left !== left || row.right !== right) splitRows.set(key, (row = { kind: "pair", left, right }));
  return row;
}

/** The lines of the blocks in the unified diff's order. */
function shownLines(blocks: Block[]): DiffLine[] {
  return blocks.flatMap((b) => (b.kind === "lines" ? b.lines : []));
}

function AddCommentButton(props: { lc: LineComments; line: DiffLine }) {
  return (
    <Show when={props.lc.canComment()}>
      <button
        class="add-comment"
        title="Comment on this line. Drag along the line numbers to select several lines; shift+click extends the selection"
        // A pointer press is handled by the gutter cell; `detail` 0 is a keyboard or scripted click.
        aria-label="Comment on this line"
        onClick={(e) => e.detail === 0 && props.lc.select(props.line, e.shiftKey)}
      >
        <PlusIcon />
      </button>
    </Show>
  );
}

/**
 * The row under a line holding its threads and/or the composer, as cards on the code column. In the split
 * view they sit on the half of the side they are on.
 */
function LineThreads(props: { line: DiffLine; lc: LineComments; cols: number }) {
  const conversations = () => props.lc.conversationsOf(props.line);
  const side = () => {
    const c = conversations()[0];
    return ((c?.thread()?.anchor as LineAnchor | undefined) ?? props.lc.selectionAnchor())?.side ?? "new";
  };
  return (
    <Show when={conversations().length > 0}>
      <tr class={`comment-row side-${side()}`}>
        <td colSpan={props.cols}>
          <For each={conversations()}>
            {(c) => {
              const threadAnchor = () => c.thread()?.anchor as LineAnchor | undefined;
              const anchor = () => threadAnchor() ?? props.lc.selectionAnchor();
              return (
                <InlineCard
                  class={c.thread() ? "line-thread" : "line-composer"}
                  label={anchor() ? lineLabel(anchor()!) : ""}
                  ranged={!!anchor() && isRange(anchor()!)}
                  conversation={c}
                  first={{ initialText: props.lc.draft(), onTextChange: props.lc.setDraft, start: props.lc.start, cancel: props.lc.cancel }}
                  onHover={(on) => props.lc.hover(on ? (threadAnchor() ?? null) : null)}
                  hideable={props.lc.hideable()}
                />
              );
            }}
          </For>
        </td>
      </tr>
    </Show>
  );
}

/**
 * A thread in a diff, as a card on the code column (styles.css, .inline-card): a head naming what it is on and how
 * it stands, then the thread. A click on the head folds the card to its head (slide.ts), the first message showing
 * in it then, as a margin card does; a new comment's card does not fold. `ranged`: on several lines (the label is
 * then a `.range-label`). `hideable`: while comments are hidden, a click on the head folds the card back to
 * its avatar beside the line.
 */
function InlineCard(props: {
  label: string;
  conversation: Conversation;
  first: FirstComment;
  ranged?: boolean;
  class?: string;
  onHover?: (on: boolean) => void;
  hideable?: boolean;
}) {
  const thread = () => props.conversation.thread();
  const collapsed = () => thread() !== undefined && isThreadCollapsed(thread()!.id);
  const slide = createSlide(() => !collapsed(), { fade: true, duration: (d) => Math.min(250, Math.max(150, d / 1.2)) });
  const label = () => <span classList={{ "inline-label": true, "range-label": !!props.ranged }}>{props.label}</span>;
  return (
    <div
      class={`inline-card ${props.class ?? ""}`}
      classList={{ collapsed: collapsed(), shut: !slide.mounted(), composing: !thread() }}
      onMouseEnter={() => props.onHover?.(true)}
      onMouseLeave={() => props.onHover?.(false)}
    >
      <Show
        when={thread()}
        fallback={
          <div class="inline-card-head">
            {label()}
            {/* Empty, holding the line's height and baseline (styles.css). */}
            <span class="inline-excerpt" aria-hidden="true">
              {"\u200b"}
            </span>
            <span class="inline-meta">New comment</span>
          </div>
        }
      >
        {(t) => (
          <button
            class="inline-card-head"
            onClick={() => {
              if (props.hideable && commentsHidden()) return foldThread(t().id);
              slide.byClick();
              toggleThreadCollapsed(t().id);
            }}
            title={props.hideable && commentsHidden() ? "Hide again" : collapsed() ? "Expand" : "Collapse"}
            aria-expanded={!collapsed()}
          >
            <ThreadAvatar thread={t()} />
            {label()}
            {/* The first message, shown while the card is folded (styles.css). */}
            <span class="inline-excerpt" aria-hidden={!collapsed()}>
              {t().messages[0]?.text}
            </span>
            <span class="inline-meta">{threadSummary(t())}</span>
            <span class="inline-chevron">
              <ChevronDownIcon />
            </span>
          </button>
        )}
      </Show>
      {/* Stays mounted while it slides shut (slide.ts). */}
      <Show when={slide.mounted()}>
        <div class="inline-card-body" ref={slide.ref}>
          <CommentThread thread={thread()} first={props.first} />
        </div>
      </Show>
    </div>
  );
}

/**
 * A section header: `@@` line numbers, expand buttons for the hidden lines
 * above it (below, for the trailing row) and "Viewed" for its changed lines.
 */
function HunkRow(props: { header: HeaderBlock; expansion: Expansion; marks: Marks; numCols: number; cols: number }) {
  const h = () => props.header.hunk;
  const expand = (direction: "up" | "down" | "all") => props.expansion.expand(props.header.target, direction);
  /** A failed expand from this row's arrows. */
  const failed = () => {
    const e = props.expansion.error();
    return e?.action === "expand" && e.target === props.header.target ? e : null;
  };
  const changed = () => props.header.changed;
  const marked = createMemo(() => changed().filter(props.marks.is).length);
  const all = () => marked() === changed().length;
  return (
    <tr class="hunk">
      <td class="hunk-expand" colSpan={props.numCols}>
        <Show when={!props.header.all} fallback={<ExpandButton title="Expand all" icon={<ExpandAllIcon />} onClick={() => expand("all")} />}>
          <Show when={props.header.down}>
            <ExpandButton title="Expand down" icon={<ExpandDownIcon />} onClick={() => expand("down")} />
          </Show>
          <Show when={props.header.up}>
            <ExpandButton title="Expand up" icon={<ExpandUpIcon />} onClick={() => expand("up")} />
          </Show>
        </Show>
      </td>
      <td colSpan={props.cols - props.numCols}>
        <Show when={changed().length > 0}>
          <label class="viewed-toggle hunk-viewed" classList={{ checked: all() }} title="Mark the changes of this hunk as viewed. They stay marked wherever the file is shown">
            <input
              type="checkbox"
              checked={all()}
              // Part of the hunk was viewed elsewhere, as a shorter snippet.
              ref={(el) => createEffect(() => (el.indeterminate = marked() > 0 && !all()))}
              onChange={(e) => props.marks.set(changed(), e.currentTarget.checked)}
            />
            Viewed
          </label>
        </Show>
        <Show when={h()}>
          {(hunk) => {
            const text = () => `@@ -${hunk().oldStart},${hunk().oldLines} +${hunk().newStart},${hunk().newLines} @@ ${hunk().header}`;
            return (
              <span class="hunk-text" title={text()}>
                {text()}
              </span>
            );
          }}
        </Show>
        <Show when={failed()}>{(e) => <span class="error"> {e().message}</span>}</Show>
      </td>
    </tr>
  );
}

/**
 * The lines an expand brings in fade in (`.revealing` in styles.css) instead of appearing in one frame. Only rows
 * inserted while the class is on do: the ones already there stay as they are. It stays on a while, for a first
 * expand that waits for the file to load.
 */
function reveal(file: Element | null) {
  if (!file || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  file.classList.add("revealing");
  setTimeout(() => file.classList.remove("revealing"), 1000);
}

function ExpandButton(props: { title: string; icon: JSX.Element; onClick: () => void }) {
  return (
    <button
      class="expand"
      title={props.title}
      aria-label={props.title}
      onClick={(e) => {
        reveal(e.currentTarget.closest(".diff"));
        props.onClick();
      }}
    >
      {props.icon}
    </button>
  );
}

function marker(line: DiffLine): string {
  return line.kind === "add" ? "+" : line.kind === "del" ? "−" : "";
}

/** Pairs deletions with the additions that follow them, GitHub-style. */
export function pairLines(lines: DiffLine[]): Array<[DiffLine | null, DiffLine | null]> {
  const rows: Array<[DiffLine | null, DiffLine | null]> = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.kind === "context") {
      rows.push([line, line]);
      i++;
      continue;
    }
    const dels: DiffLine[] = [];
    const adds: DiffLine[] = [];
    while (i < lines.length && lines[i].kind === "del") dels.push(lines[i++]);
    while (i < lines.length && lines[i].kind === "add") adds.push(lines[i++]);
    for (let k = 0; k < Math.max(dels.length, adds.length); k++) rows.push([dels[k] ?? null, adds[k] ?? null]);
  }
  return rows;
}
