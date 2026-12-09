// Focusing a comment thread from a list of them (the header's Conversations popup,
// the "Finish review" dialog): bring it on screen and flash it. A thread
// already visible on the current page is focused in place; otherwise the UI
// goes to the thread's home page - the aspect page for a thread on text, the
// Code page for one on a line or a file, the Decisions page for one on a
// decision - and waits for it to render.
//
// The request is a signal, not part of the URL: focusing is a one-off action,
// and a reload or a refetch of the review must not repeat it. The Code page
// reads it to uncover the thread's file (see CodePage), the Decisions page to
// uncover the thread's decision.

import { createSignal } from "solid-js";
import { useLocation, useNavigate } from "@solidjs/router";
import type { Decisions, Review, Thread } from "../core/types.ts";
import { anchorFile, describeAnchor } from "../core/anchor.ts";
import { useReview } from "./review.tsx";
import { filesTop, readingLine, scrollPageBy } from "./codeNav.ts";
import { expandThread } from "./components/TextComments.tsx";
import { unfoldThread } from "./hiddenThreads.ts";

const [request, setRequest] = createSignal<Thread | null>(null);

/** The thread being brought on screen, until it is shown or given up on. */
export const focusRequest = request;

/** How long a thread may take to render after navigating to its page. */
const WAIT_MS = 3000;
/** How long the thread stays marked (the `thread-focus` animation in styles.css). */
const FLASH_MS = 1800;
/** Room left between the sticky header and a thread scrolled to, off the Code page. */
const MARGIN = 16;

/** Where a thread is, for a list of threads: the aspect's question, `src/a.ts:12-15`, or `Decision: <its question>`. */
export function threadPlace(thread: Thread, review: Review | undefined): string {
  const a = thread.anchor;
  if (a.kind === "decision") return `Decision: ${a.question}`;
  if (a.kind !== "text") return describeAnchor(a);
  return review?.aspects.find((x) => x.id === a.aspect)?.question ?? describeAnchor(a);
}

/** The thread's aspect, file or decision is part of the shown round, so there is a place to take the reader to. */
export function canLocate(thread: Thread, review: Review | undefined, decisions: Decisions | undefined): boolean {
  const a = thread.anchor;
  if (a.kind === "decision") return !!decisions?.entries.some((e) => e.id === a.decision);
  if (a.kind === "text") return !!review?.aspects.some((x) => x.id === a.aspect);
  return !!review?.diff.some((f) => f.path === a.file);
}

/** Returns `focus(thread)`: shows the thread, navigating to its page if it is not on this one. */
export function useThreadFocus(): (thread: Thread) => void {
  const review = useReview();
  const navigate = useNavigate();
  const location = useLocation();
  return (thread) => {
    // A collapsed margin card does not render its thread.
    if (thread.anchor.kind === "text" || thread.anchor.kind === "decision") expandThread(thread.id);
    // A thread of the diff folded to its avatar while comments are hidden.
    else unfoldThread(thread.id);
    const here = findThread(thread.id);
    // A thread on a decision is on show beside it even while the decision is collapsed;
    // the Decisions page opens it on request, so that the quoted passage shows too.
    if (here && thread.anchor.kind !== "decision") {
      setRequest(null);
      return reveal(here, ++run);
    }
    const path = thread.anchor.kind === "text" ? `/aspects/${thread.anchor.aspect}` : thread.anchor.kind === "decision" ? "/decisions" : "/code";
    if (location.pathname !== path) navigate(review.link(path));
    setRequest(thread);
    waitFor(thread, ++run);
  };
}

// The latest focus; an earlier one still waiting or settling stops.
let run = 0;

/** The rendered thread, wherever it is shown; not a hidden one (a margin card whose quote is not on the page). */
function findThread(id: number): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>(`[data-thread-id="${id}"]`)].find((el) => el.getClientRects().length > 0);
}

function waitFor(thread: Thread, mine: number) {
  const deadline = performance.now() + WAIT_MS;
  const look = () => {
    if (mine !== run) return;
    const el = findThread(thread.id);
    if (el) {
      setRequest(null);
      return reveal(el, mine);
    }
    if (performance.now() < deadline) return void requestAnimationFrame(look);
    setRequest(null);
    // A thread on a line that is not shown (context that was expanded when it was left): its file at least.
    const path = anchorFile(thread.anchor);
    const file = path && [...document.querySelectorAll<HTMLElement>("section.diff:not(.embedded)")].find((f) => f.dataset.path === path);
    // Where the Code page itself puts a file gone to (`n`/`p`, the file tree).
    if (file) scrollPageBy(file.getBoundingClientRect().top - filesTop(file.closest(".code-layout") ?? undefined));
  };
  look();
}

/** Scrolls to the thread and flashes it. Margin cards are placed a frame after they render and then slide, so it scrolls twice. */
function reveal(thread: HTMLElement, mine: number) {
  const el = thread.closest<HTMLElement>(".margin-card") ?? thread;
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      if (mine !== run || !el.isConnected) return;
      scrollTo(el);
      el.classList.remove("thread-focus");
      void el.offsetWidth; // restarts the animation when the same thread is focused again
      el.classList.add("thread-focus");
      setTimeout(() => el.classList.remove("thread-focus"), FLASH_MS);
      const left = window.scrollY;
      // Unless the reader has scrolled away meanwhile.
      setTimeout(() => mine === run && el.isConnected && window.scrollY === left && scrollTo(el), 250);
    }),
  );
}

/**
 * Puts `el` in the middle of what the sticky headers leave of the window, or
 * its top right under them if it does not fit. On the Code page "under them"
 * is the reading line its own navigation scrolls threads to (codeNav.ts).
 */
function scrollTo(el: HTMLElement) {
  const code = el.closest<HTMLElement>(".code-layout");
  const top = code ? readingLine(code) : Math.max(0, document.querySelector(".masthead")?.getBoundingClientRect().bottom ?? 0) + MARGIN;
  const rect = el.getBoundingClientRect();
  const spare = window.innerHeight - top - rect.height;
  scrollPageBy(rect.top - top - Math.max(0, spare / 2));
}
