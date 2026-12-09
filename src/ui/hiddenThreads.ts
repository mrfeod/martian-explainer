// "Hide comments" on the Code page: every thread of the diff folds to its
// author's avatar beside its line, and a click on an avatar unfolds that one
// thread. Kept in the browser; every server port is a new origin, so it is a
// convenience, as the other preferences of the page are.

import { createSignal } from "solid-js";

const KEY = "mex.hideComments";

const [hidden, setHidden] = createSignal(read());
/** Threads unfolded while the rest stay hidden, by id. */
const [unfolded, setUnfolded] = createSignal<ReadonlySet<number>>(new Set());

/** All comments of the diff are hidden. */
export const commentsHidden = hidden;

/** Hides every thread, or shows them all again; either way no thread is an exception any more. */
export function setCommentsHidden(value: boolean) {
  setHidden(value);
  setUnfolded(new Set<number>());
  try {
    localStorage.setItem(KEY, value ? "1" : "0");
  } catch {
    // storage may be unavailable (private windows)
  }
}

/** The thread is folded to its avatar: comments are hidden and it was not unfolded. */
export const isFolded = (id: number) => hidden() && !unfolded().has(id);

/** Unfolds one thread while the rest stay hidden (its avatar clicked, a thread focused, a comment just written). */
export function unfoldThread(id: number) {
  if (!hidden() || unfolded().has(id)) return;
  setUnfolded((prev) => new Set([...prev, id]));
}

/** Folds an unfolded thread back to its avatar. */
export function foldThread(id: number) {
  setUnfolded((prev) => {
    const next = new Set(prev);
    next.delete(id);
    return next;
  });
}

function read(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}
