import { For, Index, Show, createEffect, createMemo, createSignal, on, onCleanup, onMount, untrack } from "solid-js";
import { createStore } from "solid-js/store";
import { useSearchParams } from "@solidjs/router";
import { useReview } from "../review.tsx";
import { lineKey, lineOf, useComments } from "../comments.tsx";
import { useViewed } from "../viewed.tsx";
import { createCodeNav, filesTop, scrollPageBy } from "../codeNav.ts";
import { Diff, fileAnchor, settleChunksIn, type DiffMode } from "../components/Diff.tsx";
import { settleSlides } from "../slide.ts";
import { FileTree, buildTree, treeFiles } from "../components/FileTree.tsx";
import { useSelectionPopover } from "../components/TextComments.tsx";
import { openFinishDialog } from "../components/FinishDialog.tsx";
import { focusRequest } from "../threadFocus.ts";
import { commentsHidden, setCommentsHidden } from "../hiddenThreads.ts";
import { guideTitle as guideState, useGuideProgress } from "../progress.ts";
import type { DiffFile, DiffRef, GuideStep, Thread } from "../../core/types.ts";
import { anchorFile } from "../../core/anchor.ts";
import { changeCount } from "../../core/diff.ts";
import { changedLines, guideChunks, type GuideChunk } from "../../core/guide.ts";
import { ArrowDownIcon, ArrowUpIcon, CommentsIcon, SidebarIcon, SplitIcon, UnifiedIcon, XmarkIcon } from "../icons.tsx";

/**
 * The whole diff of the round, GitHub-like, with a collapsible file tree on
 * the left, files marked as viewed, and keyboard navigation (see SHORTCUTS).
 * `?mode=split` switches the view, `?context=file` shows whole files instead
 * of the hunks and the lines around them; in an incremental round `?diff=full` shows
 * the whole change instead of the changes since the previous round.
 *
 * `?view=guide` shows the same diff in the order of the round's reading guide
 * (core/guide.ts): step by step, each step's parts of files, then the rest of
 * the diff marked as not in the guide. Every line is shown once either way; a
 * part is marked as viewed by its changed lines, the marks a hunk's "Viewed"
 * sets, so the two views agree on what has been read.
 */
/** Shows where the keyboard has taken the reader: the nav marks of styles.css, hidden again by a press elsewhere. */
const showNavMarks = () => document.documentElement.classList.add("nav-marks");

/** What the page lists and the keyboard steps through: a file, or on the guide's view a part of one. */
interface Item {
  /** The file's path, or `g:<the part's id>`: what the page, its open state and the keyboard tell items by. */
  readonly id: string;
  /** What is shown: the file, or the part of it. */
  readonly file: DiffFile;
  /** The whole file of the round's diff: its viewed marks and threads are the part's. */
  readonly full: DiffFile;
  /** A part of the guide: the step it is in (from 1; none for the rest of the diff), the label of its header. */
  readonly part?: { step?: number; label: string; fileThreads: boolean };
}

/** A file of the Code page as an item; its path is read when asked for (the store may give the object another file). */
const fileItem = (file: DiffFile): Item => ({
  get id() {
    return file.path;
  },
  file,
  full: file,
});

export function CodePage() {
  const review = useReview();
  const comments = useComments();
  const viewed = useViewed();
  const [params, setParams] = useSearchParams<{ mode?: string; diff?: string; context?: string; view?: string }>();
  const mode = (): DiffMode => (params.mode === "split" ? "split" : "unified");
  const setMode = (m: DiffMode) => setParams({ mode: m === "unified" ? undefined : m });
  const wholeFile = () => params.context === "file";
  const setWholeFile = (on: boolean) => setParams({ context: on ? "file" : undefined });
  const incremental = () => review()?.round.kind === "incremental";
  /** What the toolbar's "Since round N | Whole change" asks for; the files follow once they have arrived. */
  const wantWhole = () => incremental() && params.diff === "full";
  // The whole change is fetched when asked for. Until it has arrived the files on screen stay,
  // and then both swap at once: no empty list in between.
  const shown = createMemo<{ whole: boolean; diff: DiffFile[] }>((prev) => {
    const want = wantWhole();
    const diff = want ? review()?.fullDiff : review()?.diff;
    return diff ? { whole: want, diff } : (prev ?? { whole: false, diff: [] });
  });
  const whole = () => shown().whole;

  // The guide: asked for this round (it may still be being written), and shown once it is there. It is a guide
  // to the round's own diff, so the whole change of an incremental round has none.
  const guideAsked = () => !!review()?.round.guide || !!review()?.guide;
  const guideProgress = useGuideProgress();
  /** The agent is still on the guide: writing it, or leaving its remarks. */
  const guideBusy = () => guideProgress()?.phase === "writing" || guideProgress()?.phase === "remarks";
  const guideReady = () => !!review()?.guide && !whole();
  const guide = () => params.view === "guide" && guideReady();

  // Files in the tree's order, so that reading top to bottom follows the tree.
  const allFiles = createMemo(() => treeFiles(buildTree(shown().diff)));
  const [query, setQuery] = createSignal("");
  const [hideViewed, setHideViewed] = createSignal(false);
  const files = createMemo(() => {
    const q = query().trim().toLowerCase();
    return allFiles().filter((f) => (!q || f.path.toLowerCase().includes(q)) && !(hideViewed() && viewed.isViewed(f)));
  });
  const tree = createMemo(() => buildTree(files()));

  /**
   * The guide's view: the steps with their parts, then the rest of the diff in the order of the tree. A part
   * keeps its object while its lines stay the same (the review store keeps the lines' objects across a refetch),
   * so a refetch does not render it anew, nor lose what is being typed in it.
   */
  let kept = new Map<string, Item>();
  const guideView = createMemo(() => {
    const g = review()?.guide;
    if (!g || whole()) return { steps: [] as Array<{ step: GuideStep; items: Item[] }>, outside: [] as Item[], all: [] as Item[] };
    const view = guideChunks(shown().diff, g.steps);
    const order = new Map(allFiles().map((f, i) => [f.path, i]));
    const withThreads = new Set<string>();
    const next = new Map<string, Item>();
    const item = (chunk: GuideChunk, step?: number): Item => {
      const id = `g:${chunk.id}`;
      const full = shown().diff.find((f) => f.path === chunk.file.path)!;
      // The threads on a file as a whole go with its first part on the page.
      const fileThreads = !withThreads.has(full.path);
      withThreads.add(full.path);
      const label = partLabel(chunk.ref, full);
      const prev = kept.get(id);
      const same = prev && prev.full === full && prev.part?.step === step && prev.part?.label === label && prev.part?.fileThreads === fileThreads && sameLines(prev.file, chunk.file);
      const made = same ? prev : { id, file: chunk.file, full, part: { step, label, fileThreads } };
      next.set(id, made);
      return made;
    };
    const steps = view.steps.map((s, k) => ({ step: s.step, items: s.chunks.map((c) => item(c, k + 1)) }));
    const outside = [...view.outside].sort((a, b) => (order.get(a.file.path) ?? 0) - (order.get(b.file.path) ?? 0)).map((c) => item(c));
    kept = next;
    return { steps, outside, all: [...steps.flatMap((s) => s.items), ...outside] };
  });

  /** What the page lists, in order: the files the filter leaves, or the guide's parts. */
  const items = createMemo<Item[]>(() => (guide() ? guideView().all : files().map(fileItem)));
  const itemById = (id: string | undefined) => (id === undefined ? undefined : items().find((i) => i.id === id));
  const after = (item: Item) => {
    const list = items();
    return list.slice(list.findIndex((i) => i.id === item.id) + 1);
  };

  /** A part of the guide is viewed when every changed line of it is, or its file is marked as viewed as a whole. */
  const isViewed = (item: Item) => {
    if (!item.part || viewed.isViewed(item.full)) return viewed.isViewed(item.full);
    const lines = changedLines(item.file);
    return lines.length > 0 && lines.every((l) => viewed.isLineViewed(item.full, l));
  };
  /**
   * Marks files, or parts of them by their changed lines. A part of a file marked as viewed as a whole is
   * unmarked by taking the file's mark off and marking the file's other changed lines again.
   */
  const setViewed = async (list: Item[], value: boolean) => {
    const files = list.filter((i) => !i.part || changedLines(i.file).length === 0).map((i) => i.full);
    const work: Promise<void>[] = files.length > 0 ? [viewed.set(files, value)] : [];
    for (const item of list) {
      const lines = changedLines(item.file);
      if (!item.part || lines.length === 0) continue;
      if (value || !viewed.isMarked(item.full)) {
        work.push(viewed.setLines(item.full, lines, value));
        continue;
      }
      const own = new Set(lines);
      const others = changedLines(item.full).filter((l) => !own.has(l));
      work.push(viewed.set([item.full], false).then(() => viewed.setLines(item.full, others, true)));
    }
    await Promise.all(work);
  };

  // For the "change N of M" of the toolbar: a collapsed file does not render its changes.
  const changeCounts = createMemo(() => new Map(items().map((i) => [i.id, changeCount(i.file)])));
  const viewedCount = () => allFiles().filter(viewed.isViewed).length;
  const partsViewed = (list: Item[]) => list.filter(isViewed).length;
  const sumLines = (list: DiffFile[]) => ({
    additions: list.reduce((n, f) => n + f.additions, 0),
    deletions: list.reduce((n, f) => n + f.deletions, 0),
  });
  const totals = () => sumLines(allFiles());
  /** The +/− of a step: its parts count only their own lines. */
  const linesOf = (list: Item[]) => sumLines(list.map((i) => i.file));
  const threads = () => (whole() ? [] : (comments.state()?.threads ?? []));
  /** The threads of a file, for the tree. */
  const threadCount = (path: string) => threads().filter((t) => anchorFile(t.anchor) === path).length;
  /** The threads an item shows: of its file, or under a part's lines (and on its file as a whole, with its first part). */
  const shows = (item: Item, t: Thread) => {
    if (anchorFile(t.anchor) !== item.full.path) return false;
    if (!item.part) return true;
    if (t.anchor.kind === "file") return item.part.fileThreads;
    const key = lineKey(t.anchor as { side: "old" | "new"; line: number });
    return item.file.hunks.some((h) => h.lines.some((l) => lineKey(lineOf(l)) === key));
  };
  const itemThreadCount = (id: string) => {
    const item = itemById(id);
    return item ? threads().filter((t) => shows(item, t)).length : 0;
  };

  // Collapsed files: generated and viewed ones by default; toggling sets it explicitly.
  const [openState, setOpenState] = createStore<Record<string, boolean>>({});
  const isOpen = (item: Item) => openState[item.id] ?? !(item.file.noise || isViewed(item));
  const setOpen = (item: Item, open: boolean) => {
    setOpenState(item.id, open);
    if (open) nav.opened(item.id);
  };

  const [sidebar, setSidebar] = createSignal(stored("mex.sidebar") !== "closed");
  const [width, setWidth] = createSignal(Number(stored("mex.sidebarWidth")) || 300);
  createEffect(() => store("mex.sidebar", sidebar() ? "open" : "closed"));
  createEffect(() => store("mex.sidebarWidth", String(width())));

  let root!: HTMLDivElement;
  let main!: HTMLDivElement;
  let aside!: HTMLElement;
  let toolbar!: HTMLDivElement;

  /**
   * The toolbar wraps (and stops sticking) only when its items do not fit on one
   * line. Measured, not a breakpoint: the room depends on the file tree's width,
   * and on whether it is shown. No item stretches, so the width they need is the
   * same wrapped or not, and the check does not flip back and forth.
   */
  const [toolbarWraps, setToolbarWraps] = createSignal(false);
  // Short of room, the change counter drops its word ("1 of 3") before the toolbar wraps.
  const [compact, setCompact] = createSignal(false);
  let wordWidth = 0;
  const fitToolbar = () => {
    const items = [...toolbar.children] as HTMLElement[];
    const style = getComputedStyle(toolbar);
    const gap = parseFloat(style.columnGap) || 0;
    const word = toolbar.querySelector<HTMLElement>(".change-word");
    if (word && word.offsetWidth > 0) wordWidth = word.getBoundingClientRect().width;
    // What the items need with the counter's word, shown or not.
    const need = items.reduce((w, el) => w + el.getBoundingClientRect().width, 0) + gap * (items.length - 1) + (compact() ? wordWidth : 0);
    // The room inside the toolbar's padding: with the tree hidden, the padding keeps the toggle's place free.
    const room = toolbar.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    setCompact(Math.ceil(need) > room);
    setToolbarWraps(Math.ceil(need - wordWidth) > room);
  };
  // Refit when the toolbar resizes, and when an item does without it: the totals and the counter grow with the
  // whole change ("5 files, +38 −10", "of 12"), and would push the last control out past the end.
  const toolbarResized = new ResizeObserver(fitToolbar);
  createEffect(on([() => items(), mode, wholeFile], () => settleChunks()));
  onCleanup(() => toolbarResized.disconnect());

  /**
   * Hides or shows the file tree. From the button, the tree's column narrows to
   * nothing and the code widens with it, continuously, the way a window resizes:
   * the code never jumps to its new width (.sidebar-animating in styles.css).
   * From the keyboard (b), pressed all day, it is instant.
   */
  const [animating, setAnimating] = createSignal(false);
  let animationDone: ReturnType<typeof setTimeout> | undefined;
  const toggleSidebar = (animate: boolean) => {
    clearTimeout(animationDone);
    const smooth = animate && !matchMedia("(prefers-reduced-motion: reduce)").matches;
    setAnimating(smooth);
    setSidebar(!sidebar());
    if (smooth) animationDone = setTimeout(() => setAnimating(false), 300);
  };
  onCleanup(() => clearTimeout(animationDone));

  /**
   * A diff chunk the browser has not laid out yet takes a guessed height (Chunks in Diff.tsx),
   * and new chunks on screen are only laid out a frame after they appear: the page would show
   * guessed heights for one frame and then jump (switching to the whole change, to split view).
   * So, before the first paint, the new chunks on and near the screen are laid out at once.
   */
  const settleChunks = () => {
    // Wider than the screen: the browser itself lays out chunks a margin beyond it in the next frame.
    if (root) settleChunksIn(root, -window.innerHeight, window.innerHeight * 3);
  };

  /**
   * The tree fills the window below its top, so its footer is always in sight:
   * above it, banners that scroll away (the round note) push it down until they
   * have scrolled off; its fixed height in CSS would leave its bottom off screen.
   */
  let sidebarH = 0;
  const fitSidebar = () => {
    if (!aside) return;
    const h = Math.round(window.innerHeight - Math.max(0, aside.getBoundingClientRect().top));
    if (h === sidebarH) return;
    sidebarH = h;
    aside.style.setProperty("--sidebar-h", `${h}px`);
  };
  onMount(() => {
    window.addEventListener("scroll", fitSidebar, { passive: true });
    window.addEventListener("resize", fitSidebar);
    onCleanup(() => {
      window.removeEventListener("scroll", fitSidebar);
      window.removeEventListener("resize", fitSidebar);
    });
  });
  let filter!: HTMLInputElement;
  // Text selected inside a line thread can be quoted in a reply to it.
  const selection = useSelectionPopover(() => main);
  const nav = createCodeNav(() => root);
  /** The item the reader is in: a file's path, or a part's id. */
  const [current, setCurrent] = createSignal<string>();
  const [position, setPosition] = createSignal({ index: 0, total: 0 });
  /** The same for the comment threads, for the toolbar's "comment N of M". */
  const [threadPosition, setThreadPosition] = createSignal({ index: 0, total: 0 });
  const [help, setHelp] = createSignal(false);
  const [toast, setToast] = createSignal<string>();
  const [celebrate, setCelebrate] = createSignal(false);

  // Scroll spy: the file the reader is in, and how many changes are behind them.
  let frame = 0;
  const track = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      setCurrent(nav.currentFile());
      setPosition(nav.position(changesIn));
      setThreadPosition(nav.threadPosition(itemThreadCount));
    });
  };
  onMount(() => {
    window.addEventListener("scroll", track, { passive: true });
    window.addEventListener("resize", track);
    onCleanup(() => {
      window.removeEventListener("scroll", track);
      window.removeEventListener("resize", track);
    });
  });
  // The page changes without scrolling too: a file loads its lines, a thread comes in.
  const resized = new ResizeObserver(track);
  onCleanup(() => resized.disconnect());
  // Anything that changes the rows changes the positions.
  createEffect(on([items, mode, wholeFile, viewedCount, () => ({ ...openState }), () => review(), () => comments.state()?.threads, commentsHidden], track));

  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  const say = (text: string) => {
    clearTimeout(toastTimer);
    setToast(text);
    toastTimer = setTimeout(() => setToast(undefined), 1800);
  };

  /** Marks items as viewed (collapsing them) or not (opening them). */
  const markViewed = (list: Item[], value: boolean) => {
    const wasAll = viewedCount() === allFiles().length;
    void setViewed(list, value);
    for (const i of list) setOpen(i, !value);
    if (value && !wasAll && viewedCount() === allFiles().length) setCelebrate(true);
  };

  /**
   * Viewed from the item's own header or the `v` key: the reader is in that
   * item, so after it collapses they continue with the next one.
   */
  const toggleViewed = (item: Item) => {
    const value = !isViewed(item);
    const next = after(item)[0];
    markViewed([item], value);
    nav.showFile(value && next ? next.id : item.id);
    track();
  };

  /**
   * Opens or closes an item by a click on its header. Closing the one the
   * reader is in leaves them at it; with another one, they stay where they are.
   */
  const toggleOpen = (item: Item) => {
    const inside = nav.inFile(item.id);
    nav.stay(() => setOpen(item, !isOpen(item)));
    if (inside && !isOpen(item)) nav.closedFile(item.id);
    track();
  };

  /**
   * Viewed from the file tree, for a file or a directory of them. The reader
   * is not taken anywhere; when the file they are in collapses, they are at
   * that file.
   */
  const markViewedInTree = (list: DiffFile[], value: boolean) => {
    const inside = value ? list.find((f) => nav.inFile(f.path)) : undefined;
    nav.stay(() => markViewed(list.map(fileItem), value));
    if (inside) nav.showFile(inside.path);
    track();
  };

  const select = (file: DiffFile) => {
    setOpen(fileItem(file), true);
    nav.showFile(file.path);
    history.replaceState(history.state, "", `#${fileAnchor(file.path)}`);
    track();
  };

  /**
   * Scrolls a step of the guide (`out` for the rest of the diff) to where files go, under the toolbar. The parts
   * above it that were never on screen have guessed heights (Chunks in Diff.tsx), and they change once laid out:
   * so the chunks around the step are laid out at once and the scroll made again, and once more in the next frame.
   */
  const goToStep = (step: number | "out") => {
    const el = document.getElementById(`guide-step-${step}`);
    if (!el) return;
    const go = () => scrollPageBy(el.getBoundingClientRect().top - filesTop(root));
    go();
    settleChunksIn(root, -window.innerHeight, window.innerHeight * 2);
    go();
    requestAnimationFrame(() => {
      go();
      track();
    });
  };
  /** The step of the guide the reader is in; `out` in the rest of the diff. */
  const currentStep = () => {
    const item = itemById(current());
    return item?.part ? (item.part.step ?? "out") : undefined;
  };

  /** Switches between the files and the guide: to the start of the guide, or back to the file the reader was in. */
  const showGuide = (on: boolean) => {
    if (on === guide()) return;
    if (on && !guideReady()) return say(guideAsked() ? "The guide is not written yet" : "This round has no guide");
    const path = itemById(nav.currentFile())?.full.path;
    setParams({ view: on ? "guide" : undefined });
    requestAnimationFrame(() => {
      if (on || !path) window.scrollTo({ top: 0 });
      else {
        setOpen(fileItem(allFiles().find((f) => f.path === path)!), true);
        nav.showFile(path);
      }
      track();
    });
  };

  const nextUnviewed = () => {
    const from = itemById(nav.currentFile());
    const list = items();
    const start = from ? list.findIndex((i) => i.id === from.id) + 1 : 0;
    const next = [...list.slice(start), ...list.slice(0, start)].find((i) => !isViewed(i));
    if (!next) return say(guide() ? "All parts are viewed" : "All files are viewed");
    setOpen(next, true);
    nav.showFile(next.id);
    if (!next.part) history.replaceState(history.state, "", `#${fileAnchor(next.file.path)}`);
    track();
  };

  /** Selects the lines of the current change, from its first `+` to its last (a shift+click), and opens the composer. */
  const commentOnChange = () => {
    if (nav.focusedRows().length === 0) nav.focusChange(nav.currentChange() ?? null);
    const rows = nav.focusedRows();
    const buttons = rows.flatMap((r) => [...r.querySelectorAll<HTMLButtonElement>(".add-comment")]);
    if (buttons.length === 0) return say(rows.length ? "Comments are off in this view" : "No change here to comment on");
    buttons[0].click();
    if (buttons.length > 1) buttons.at(-1)!.dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true }));
  };

  const toggleMode = () => {
    const id = nav.currentFile();
    setMode(mode() === "unified" ? "split" : "unified");
    if (id) requestAnimationFrame(() => nav.showFile(id));
  };

  const toggleWholeFile = () => {
    if (guide()) return say("The guide shows the changes, not whole files");
    const path = nav.currentFile();
    setWholeFile(!wholeFile());
    if (path) requestAnimationFrame(() => nav.showFile(path));
  };

  // j, k, ] and [ go through everything in the diff: a collapsed file that
  // holds what the key steps through is a stop on the way, opened with x.
  const changesIn = (id: string) => changeCounts().get(id) ?? 0;
  /** A step made with a key: the toolbar follows it even when the page did not scroll; at the end, `end` says so. */
  const stepped = (moved: boolean, end: string) => {
    track();
    if (!moved) say(end);
  };

  const keys: Record<string, () => void> = {
    j: () => stepped(nav.change(1, changesIn), "Last change. u jumps to the next unviewed file"),
    k: () => stepped(nav.change(-1, changesIn), "First change"),
    n: () => stepped(nav.file(1), guide() ? "Last part" : "Last file"),
    p: () => stepped(nav.file(-1), guide() ? "First part" : "First file"),
    J: () => keys.n(),
    K: () => keys.p(),
    "]": () => stepped(nav.thread(1, itemThreadCount), "No more comments below"),
    "[": () => stepped(nav.thread(-1, itemThreadCount), "No more comments above"),
    u: nextUnviewed,
    v: () => {
      const item = itemById(nav.currentFile());
      if (item) toggleViewed(item);
    },
    x: () => {
      const item = itemById(nav.currentFile());
      if (!item) return;
      setOpen(item, !isOpen(item));
      nav.showFile(item.id);
      track();
    },
    c: commentOnChange,
    g: () => showGuide(!guide()),
    h: () => setCommentsHidden(!commentsHidden()),
    s: toggleMode,
    f: toggleWholeFile,
    b: () => toggleSidebar(false),
    "/": () => {
      if (guide()) return say("The guide has no filter: g goes back to the files");
      setSidebar(true);
      filter.focus();
      filter.select();
    },
    t: () => keys["/"](),
    "?": () => setHelp(!help()),
  };

  onMount(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Escape") {
        if (help() || celebrate()) {
          setHelp(false);
          setCelebrate(false);
        } else nav.clearFocus();
        return;
      }
      const target = e.target as HTMLElement;
      // Keys typed into a field are text. A checkbox takes none of these keys: after ticking "Viewed" they go on working.
      const field = target.closest<HTMLElement>("input, textarea, select, [contenteditable]");
      if (field && !(field instanceof HTMLInputElement && field.type === "checkbox")) return;
      const action = keys[e.key];
      if (!action || celebrate() || (help() && e.key !== "?")) return;
      e.preventDefault();
      settleSlides();
      showNavMarks();
      action();
    };
    window.addEventListener("keydown", onKey);
    // A press anywhere is not a move of the keyboard's: its marks go, until the next move (a toolbar arrow puts them back on its click).
    const onPointer = () => document.documentElement.classList.remove("nav-marks");
    window.addEventListener("pointerdown", onPointer, true);
    onCleanup(() => {
      window.removeEventListener("pointerdown", onPointer, true);
      document.documentElement.classList.remove("nav-marks");
    });
    onCleanup(() => window.removeEventListener("keydown", onKey));
  });

  // A `#file-…` link (from an aspect's snippet, or a reload) opens that file.
  createEffect(
    on(allFiles, (list) => {
      const hash = decodeURIComponent(location.hash.slice(1));
      const file = hash && list.find((f) => fileAnchor(f.path) === hash);
      if (file && !untrack(guide)) requestAnimationFrame(() => select(file));
    }),
  );

  // A thread being focused (threadFocus.ts) must be on the page: in the round's own diff,
  // with its file (or the part of it under the thread) open and not filtered out. The scrolling is done there once it renders.
  createEffect(() => {
    const thread = focusRequest();
    const path = thread && anchorFile(thread.anchor);
    if (!path) return;
    if (wantWhole()) return void setParams({ diff: undefined });
    untrack(() => {
      if (guide()) {
        const part = guideView().all.find((i) => shows(i, thread));
        if (part) setOpen(part, true);
        return;
      }
      const file = allFiles().find((f) => f.path === path);
      if (!file) return;
      if (!files().includes(file)) {
        setQuery("");
        setHideViewed(false);
      }
      setOpen(fileItem(file), true);
    });
  });

  const startResize = (e: PointerEvent) => {
    e.preventDefault();
    const x0 = e.clientX;
    const w0 = width();
    const move = (m: PointerEvent) => setWidth(Math.min(640, Math.max(200, w0 + m.clientX - x0)));
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.body.classList.remove("resizing");
    };
    document.body.classList.add("resizing");
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  /** A file of the page, or a part of one. */
  const ItemDiff = (props: { item: Item }) => (
    <Diff
      file={props.item.file}
      navId={props.item.id}
      part={props.item.part ? { label: props.item.part.label, fileThreads: props.item.part.fileThreads } : undefined}
      mode={mode()}
      wholeFile={!guide() && wholeFile()}
      wholeChange={whole()}
      open={isOpen(props.item)}
      onToggle={() => toggleOpen(props.item)}
      // The file stays open when its last hunk is ticked: it is being read, and collapsing it would move the page.
      onHunkViewed={() => setOpen(props.item, true)}
      actions={
        <label class="viewed-toggle" classList={{ checked: isViewed(props.item) }} title={props.item.part ? "Mark the changes of this part as viewed (v)" : "Mark as viewed (v)"}>
          <input type="checkbox" checked={isViewed(props.item)} onChange={() => toggleViewed(props.item)} />
          Viewed
        </label>
      }
    />
  );

  const guideTitle = () => {
    if (whole()) return `The guide is to the changes since round ${Number(review()?.round.since)}`;
    const g = guideProgress();
    const state = g ? guideState(g, !!review()?.guide) : "";
    return review()?.guide ? `The diff in the order the agent suggests reading it (g). ${state}` : state;
  };
  const unviewed = () => (guide() ? guideView().all.length - partsViewed(guideView().all) : allFiles().length - viewedCount());

  return (
    <Show when={viewed.loaded() && review()} fallback={<p class="muted">Loading…</p>}>
      {(r) => (
        <div
          ref={(el) => {
            root = el;
            resized.observe(el);
          }}
          class="code-layout" classList={{ "sidebar-closed": !sidebar(), "sidebar-animating": animating(), "toolbar-wraps": toolbarWraps(), "guide-view": guide() }} style={{ "--sidebar-w": `${width()}px` }}>
          <aside
            class="file-sidebar"
            aria-label={guide() ? "Steps of the guide" : "Changed files"}
            ref={(el) => {
              aside = el;
              requestAnimationFrame(fitSidebar);
            }}
          >
            {/* Outside the panel, so it stays where it is while the panel narrows: beside "Files" when open, beside the toolbar when not. */}
            <button
              class="icon-button sidebar-toggle"
              title={sidebar() ? "Hide the file tree (b)" : "Show the file tree (b)"}
              aria-label={sidebar() ? "Hide the file tree" : "Show the file tree"}
              aria-expanded={sidebar()}
              onClick={() => toggleSidebar(true)}
            >
              <SidebarIcon />
            </button>
            <div class="sidebar-panel">
            <div class="sidebar-content" inert={!sidebar() || undefined}>
            <Show
              when={guide()}
              fallback={
                <>
                  <div class="sidebar-head">
                    <div class="sidebar-title">
                      <span>Files</span>
                      <span class="sidebar-count">
                        {viewedCount()} / {allFiles().length} viewed
                      </span>
                    </div>
                    <div class="progress" title={`${viewedCount()} of ${allFiles().length} files viewed`}>
                      <div class="progress-bar" style={{ width: `${(100 * viewedCount()) / Math.max(1, allFiles().length)}%` }} />
                    </div>
                    <div class="filter-row">
                      <input
                        ref={filter}
                        class="file-filter"
                        type="search"
                        placeholder="Filter files  /"
                        value={query()}
                        onInput={(e) => setQuery(e.currentTarget.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") {
                            setQuery("");
                            filter.blur();
                          }
                          if (e.key === "Enter" && files()[0]) {
                            select(files()[0]);
                            filter.blur();
                          }
                        }}
                      />
                      <label class="hide-viewed" title="Hide viewed files">
                        <input type="checkbox" checked={hideViewed()} onChange={(e) => setHideViewed(e.currentTarget.checked)} />
                        unviewed
                      </label>
                    </div>
                  </div>
                  <div class="tree-scroll">
                    <Show when={files().length > 0} fallback={<p class="muted tree-empty">No files match.</p>}>
                      <FileTree
                        nodes={tree()}
                        current={current()}
                        isViewed={viewed.isViewed}
                        setViewed={markViewedInTree}
                        threadCount={threadCount}
                        onSelect={select}
                      />
                    </Show>
                  </div>
                </>
              }
            >
              <div class="sidebar-head">
                <div class="sidebar-title">
                  <span>Guide</span>
                  <span class="sidebar-count">
                    {partsViewed(guideView().all)} / {guideView().all.length} parts viewed
                  </span>
                </div>
                <div class="progress" title={`${partsViewed(guideView().all)} of ${guideView().all.length} parts viewed`}>
                  <div class="progress-bar" style={{ width: `${(100 * partsViewed(guideView().all)) / Math.max(1, guideView().all.length)}%` }} />
                </div>
              </div>
              <div class="tree-scroll">
                <ol class="guide-steps">
                  <Index each={guideView().steps}>
                    {(s, k) => (
                      <li>
                        <button class="guide-step-link" classList={{ current: currentStep() === k + 1, viewed: partsViewed(s().items) === s().items.length }} onClick={() => goToStep(k + 1)}>
                          <span class="guide-step-num">{k + 1}</span>
                          <span class="guide-step-name" innerHTML={s().step.titleHtml} />
                          <StepLines lines={linesOf(s().items)} />
                          <span class="guide-step-count">
                            {partsViewed(s().items)}/{s().items.length}
                          </span>
                        </button>
                      </li>
                    )}
                  </Index>
                  <Show when={guideView().outside.length > 0}>
                    <li>
                      <button class="guide-step-link outside" classList={{ current: currentStep() === "out", viewed: partsViewed(guideView().outside) === guideView().outside.length }} onClick={() => goToStep("out")}>
                        <span class="guide-step-num" />
                        <span class="guide-step-name">Not in the guide</span>
                        <StepLines lines={linesOf(guideView().outside)} />
                        <span class="guide-step-count">
                          {partsViewed(guideView().outside)}/{guideView().outside.length}
                        </span>
                      </button>
                    </li>
                  </Show>
                </ol>
              </div>
            </Show>
            <div class="sidebar-foot muted">
              <button class="link-button" onClick={() => setHelp(true)}>
                Keyboard shortcuts <kbd>?</kbd>
              </button>
            </div>
            </div>
            </div>
            <div class="sidebar-resize" onPointerDown={startResize} title="Drag to resize" />
          </aside>

          <div class="code-main" ref={main}>
            <div
              class="code-toolbar"
              classList={{ compact: compact() }}
              ref={(el) => {
                toolbar = el;
                toolbarResized.observe(el);
                // Its items, once they are in it (the page renders after the review loads).
                requestAnimationFrame(() => {
                  for (const item of el.children) toolbarResized.observe(item);
                });
              }}
            >
              {/* The toggle in the toolbar, right before its first control, when the hidden tree's own toggle would
                  stand apart: a toolbar that wraps (and scrolls away), and a narrow window (styles.css). */}
              <div class="toolbar-lead">
                <button
                  class="icon-button sidebar-toggle toolbar-toggle"
                  title="Show the file tree (b)"
                  aria-label="Show the file tree"
                  aria-expanded={false}
                  onClick={() => toggleSidebar(true)}
                >
                  <SidebarIcon />
                </button>
              <Show when={guideAsked()}>
                <div class="segmented view-switch">
                  <button classList={{ active: !guide() }} onClick={() => showGuide(false)} title="Every file, in the order of the tree (g)">
                    Files
                  </button>
                  <button classList={{ active: guide() }} disabled={!guideReady()} onClick={() => showGuide(true)} title={guideTitle()}>
                    <Show when={guideBusy()}>
                      <span class="spinner" aria-hidden="true" />
                    </Show>
                    Guide
                  </button>
                </div>
              </Show>
              <Show when={incremental()}>
                <div class="segmented">
                  <button classList={{ active: !wantWhole() }} onClick={() => setParams({ diff: undefined })}>
                    Since round {Number(r().round.since)}
                  </button>
                  <button classList={{ active: wantWhole() }} onClick={() => setParams({ diff: "full" })}>
                    Whole change
                  </button>
                </div>
              </Show>
              </div>
              <span class="code-totals">
                {allFiles().length} files, <span class="add">+{totals().additions}</span> <span class="del">−{totals().deletions}</span>
              </span>
              <div class="change-nav" title="Changes: j next, k previous">
                <button class="icon-button" onClick={() => (showNavMarks(), keys.k())} title="Previous change (k)" aria-label="Previous change">
                  <ArrowUpIcon />
                </button>
                <span class="change-pos">
                  <span class="change-word">change </span>
                  {/* As wide as the total, so the counter does not shift as the reader moves. */}
                  <span class="change-index" style={{ "min-width": `${String(position().total).length}ch` }}>
                    {position().index || "–"}
                  </span>{" "}
                  of {position().total}
                </span>
                <button class="icon-button" onClick={() => (showNavMarks(), keys.j())} title="Next change (j)" aria-label="Next change">
                  <ArrowDownIcon />
                </button>
              </div>
              {/* The threads in the order of the page: the files', or the guide's. */}
              <Show when={threadPosition().total > 0}>
                <div class="change-nav thread-nav" title="Comments: ] next, [ previous">
                  <button class="icon-button" onClick={() => (showNavMarks(), keys["["]())} title="Previous comment ([)" aria-label="Previous comment">
                    <ArrowUpIcon />
                  </button>
                  <span class="change-pos">
                    {/* Kept when "change" goes for room: two bare "1 of 3" side by side would not tell which is which. */}
                    comment{" "}
                    <span class="change-index" style={{ "min-width": `${String(threadPosition().total).length}ch` }}>
                      {threadPosition().index || "–"}
                    </span>{" "}
                    of {threadPosition().total}
                  </span>
                  <button class="icon-button" onClick={() => (showNavMarks(), keys["]"]())} title="Next comment (])" aria-label="Next comment">
                    <ArrowDownIcon />
                  </button>
                </div>
              </Show>
              <div class="segmented" title={guide() ? "The guide shows the changes" : "f switches"}>
                <button classList={{ active: guide() || !wholeFile() }} disabled={guide()} onClick={() => setWholeFile(false)} title="Only the changes and the lines around them">
                  Changes
                </button>
                <button classList={{ active: !guide() && wholeFile() }} disabled={guide()} onClick={() => setWholeFile(true)} title="Every line of each file">
                  Whole file
                </button>
              </div>
              <div class="segmented icons" title="s switches">
                <button classList={{ active: mode() === "unified" }} onClick={() => setMode("unified")} aria-label="Unified" title="Unified (s)">
                  <UnifiedIcon />
                </button>
                <button classList={{ active: mode() === "split" }} onClick={() => setMode("split")} aria-label="Split" title="Split (s)">
                  <SplitIcon />
                </button>
              </div>
              <button
                class="icon-button comments-toggle"
                classList={{ active: commentsHidden() }}
                aria-pressed={commentsHidden()}
                onClick={() => setCommentsHidden(!commentsHidden())}
                title={commentsHidden() ? "Show all comments (h)" : "Hide all comments: each thread folds to its author's avatar beside its line (h)"}
                aria-label={commentsHidden() ? "Show all comments" : "Hide all comments"}
              >
                <CommentsIcon />
              </button>
            </div>
            <Show when={whole()}>
              <p class="muted code-note">The whole change as of this round. Comments are made on the changes since round {Number(r().round.since)}.</p>
            </Show>
            <Show
              when={guide()}
              fallback={
                <For each={files()} fallback={<p class="muted code-note">No files match the filter.</p>}>
                  {(file) => <ItemDiff item={fileItem(file)} />}
                </For>
              }
            >
              <Index each={guideView().steps}>
                {(s, k) => (
                  <section class="guide-step" id={`guide-step-${k + 1}`}>
                    <header class="guide-step-head">
                      <h2 class="guide-step-title">
                        <span class="guide-step-num">Step {k + 1}</span>
                        <span innerHTML={s().step.titleHtml} />
                      </h2>
                      <p class="guide-step-text" innerHTML={s().step.html} />
                    </header>
                    <For each={s().items}>{(item) => <ItemDiff item={item} />}</For>
                  </section>
                )}
              </Index>
              <Show when={guideView().outside.length > 0}>
                <section class="guide-step outside" id="guide-step-out">
                  <header class="guide-step-head">
                    <h2 class="guide-step-title">Not in the guide</h2>
                    <p class="guide-step-text">The rest of the diff, in the order of the files: what the guide leaves out, mechanical changes most often.</p>
                  </header>
                  <For each={guideView().outside}>{(item) => <ItemDiff item={item} />}</For>
                </section>
              </Show>
            </Show>
            <Show when={items().length > 0}>
              <div class="code-end muted">
                <Show when={unviewed() > 0} fallback={<span>{guide() ? "Every part is viewed." : "Every file is viewed."}</span>}>
                  {unviewed()} not viewed yet. <button class="link-button" onClick={nextUnviewed}>Go to the next one</button> <kbd>u</kbd>
                </Show>
              </div>
            </Show>
            <selection.Popover />
          </div>

          <Show when={toast()}>
            <div class="toast">{toast()}</div>
          </Show>
          <Show when={help()}>
            <ShortcutHelp onClose={() => setHelp(false)} />
          </Show>
          <Show when={celebrate()}>
            <Celebration
              files={allFiles().length}
              threads={(comments.state()?.threads ?? []).length}
              canFinish={!comments.state()?.finished}
              onFinish={() => {
                setCelebrate(false);
                openFinishDialog();
              }}
              onClose={() => setCelebrate(false)}
            />
          </Show>
        </div>
      )}
    </Show>
  );
}

/** The label of a part of the guide in its file's header: the lines its reference names, or that it is not in the guide. */
function partLabel(ref: DiffRef | undefined, file: DiffFile): string {
  if (!ref) return "not in the guide";
  if (ref.from === undefined || ref.to === undefined) return "";
  const one = ref.from === ref.to;
  const range = one ? `${ref.from}` : `${ref.from}–${ref.to}`;
  const deleted = ref.side === "old" || file.status === "deleted";
  return `${deleted ? (one ? "deleted line" : "deleted lines") : one ? "line" : "lines"} ${range}`;
}

/** The +/− of a step in the sidebar, as the file tree shows a file's; a side with nothing is left out. */
function StepLines(props: { lines: { additions: number; deletions: number } }) {
  return (
    <span class="guide-step-lines" title={`${props.lines.additions} added, ${props.lines.deletions} deleted`}>
      <Show when={props.lines.additions > 0}>
        <span class="add">+{props.lines.additions}</span>
      </Show>
      <Show when={props.lines.deletions > 0}>
        <span class="del">−{props.lines.deletions}</span>
      </Show>
    </span>
  );
}

/** Two parts of a file show the same lines (the same objects, as the store keeps them). */
function sameLines(a: DiffFile, b: DiffFile): boolean {
  if (a.hunks.length !== b.hunks.length) return false;
  return a.hunks.every((h, i) => h.lines.length === b.hunks[i].lines.length && h.lines.every((l, j) => l === b.hunks[i].lines[j]));
}

const SHORTCUTS: Array<[string[], string]> = [
  [["j", "k"], "next / previous change"],
  [["n", "p"], "next / previous file"],
  [["u"], "next file not viewed yet"],
  [["v"], "mark the file (in the guide, the part) viewed and go on"],
  [["x"], "collapse / expand the file or the part"],
  [["]", "["], "next / previous comment thread"],
  [["c"], "comment on the lines of the current change"],
  [["g"], "files / the guide, when the round has one"],
  [["h"], "hide / show all comments"],
  [["/"], "filter files"],
  [["b"], "show / hide the file tree"],
  [["s"], "unified / split view"],
  [["f"], "changes only / whole files"],
  [["Esc"], "clear the highlight, close this"],
];

function ShortcutHelp(props: { onClose: () => void }) {
  return (
    <div class="modal-backdrop" onClick={props.onClose}>
      <div class="modal" role="dialog" aria-label="Keyboard shortcuts" onClick={(e) => e.stopPropagation()}>
        <div class="modal-title">
          Keyboard shortcuts
          <button class="icon-button" onClick={props.onClose} title="Close (Esc)" aria-label="Close">
            <XmarkIcon />
          </button>
        </div>
        <table class="shortcuts">
          <tbody>
            <For each={SHORTCUTS}>
              {([combo, what]) => (
                <tr>
                  <td>
                    <For each={combo}>{(k) => <kbd>{k}</kbd>}</For>
                  </td>
                  <td>{what}</td>
                </tr>
              )}
            </For>
          </tbody>
        </table>
        <p class="muted modal-note">The current change is highlighted on the left edge; j from the last change of a file goes into the next file. A collapsed file with changes is a stop on the way: x opens it.</p>
      </div>
    </div>
  );
}

/** Shown once the last file gets marked as viewed. */
function Celebration(props: { files: number; threads: number; canFinish: boolean; onFinish: () => void; onClose: () => void }) {
  const pieces = Array.from({ length: 40 }, (_, i) => ({
    left: `${(i * 37) % 100}%`,
    delay: `${(i % 10) * 60}ms`,
    hue: (i * 47) % 360,
    drift: `${((i * 53) % 120) - 60}px`,
  }));
  return (
    <div class="celebration" role="status">
      <div class="confetti" aria-hidden="true">
        <For each={pieces}>
          {(p) => <i style={{ left: p.left, "animation-delay": p.delay, background: `hsl(${p.hue} 80% 55%)`, "--drift": p.drift }} />}
        </For>
      </div>
      <div class="celebration-card">
        <div class="celebration-title">All {props.files} files viewed</div>
        <div class="muted">
          {props.threads === 0 ? "No comments left." : props.threads === 1 ? "1 comment thread." : `${props.threads} comment threads.`}
        </div>
        <div class="celebration-actions">
          <button class="button" onClick={props.onClose}>
            Keep reading
          </button>
          <Show when={props.canFinish}>
            <button class="button primary" onClick={props.onFinish}>
              Finish review
            </button>
          </Show>
        </div>
      </div>
    </div>
  );
}

// Per-browser preferences. Storage may be unavailable (private windows), and
// every server port is a new origin, so these are conveniences only.
function stored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function store(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // ignore
  }
}
