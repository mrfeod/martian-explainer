// Whether the agent is still writing the aspects of the shown round, and how
// far it is. Shared by the "Review" tab (spinner + counter) and the main page.
// The same for the reading guide: the "Code" tab, the Code page's "Guide".

import { useReview } from "./review.tsx";
import { useComments } from "./comments.tsx";
import { openedByAgent } from "../core/anchor.ts";

export interface Progress {
  /** Aspects already written (including those with nothing to show). */
  done: number;
  /** Aspects `aspects.md` declares. */
  total: number;
  left: number;
  /**
   * The agent is not writing any more, so the rest will not come: its
   * process has exited (`gone`) or it has been silent for too long (`silent`).
   */
  stopped: "gone" | "silent" | null;
}

/**
 * Null when nothing is missing, and once the agent is in its `mex wait` loop:
 * it has finished writing then, so a missing file (e.g. a misnamed one) is
 * not announced as still coming.
 */
export function useProgress(): () => Progress | null {
  const review = useReview();
  const comments = useComments();
  return () => {
    const r = review();
    const agent = comments.state()?.agent;
    if (!r || !review.isLatest() || r.pending.length === 0 || agent === "waiting" || comments.state()?.finished) return null;
    const left = r.pending.length;
    const total = Math.max(r.declared, left);
    return { done: total - left, total, left, stopped: agent === "gone" || agent === "silent" ? agent : null };
  };
}

/**
 * Where the agent is with the reading guide of the shown round (`mex start --guide`):
 * - `writing`: no guide saved since it was asked for (the one there is, if any, is the previous one);
 * - `remarks`: the guide is saved, and the agent is leaving its remarks on the code (`mex comment`);
 * - `done`: it has gone on, to the aspects or to its `mex wait` loop, or the round is not being written any more;
 * - `missing`: no guide was saved, and the agent will not save one now (it has stopped, or is waiting for comments).
 */
export interface GuideProgress {
  phase: "writing" | "remarks" | "done" | "missing";
  /** Steps of the guide shown, the previous one while it is rewritten; 0 without one. */
  steps: number;
  /** The agent's remarks on the code since the guide was asked for. */
  remarks: number;
}

/** Null when the round has no guide and none was asked for. The agent writes the guide and its remarks before the aspects. */
export function useGuideProgress(): () => GuideProgress | null {
  const review = useReview();
  const comments = useComments();
  return () => {
    const r = review();
    if (!r || (!r.round.guide && !r.guide)) return null;
    const state = comments.state();
    const asked = r.round.guideAskedAt ?? "";
    const saved = !!r.guide && r.guide.savedAt >= asked;
    const remarks = (state?.threads ?? []).filter((t) => openedByAgent(t) && t.messages[0].createdAt >= asked).length;
    const steps = r.guide?.steps.length ?? 0;
    const agent = state?.agent;
    const live = review.isLatest() && !state?.finished && agent !== "gone" && agent !== "silent";
    // An aspect saved, or the agent waiting for comments: it is past the guide and its remarks.
    const past = agent === "waiting" || r.declared - r.pending.length > 0;
    const phase = !saved ? (live && !past ? "writing" : "missing") : live && !past ? "remarks" : "done";
    return { phase, steps, remarks };
  };
}

/** What the agent is doing with the guide, in a word or two: `guide`, `3 remarks`. */
export function guideLabel(g: GuideProgress): string {
  return g.phase === "writing" ? "guide" : `${g.remarks} ${g.remarks === 1 ? "remark" : "remarks"}`;
}

/** Where the guide is, in a sentence; `written`: there is a guide to show (the previous one while it is rewritten). */
export function guideTitle(g: GuideProgress, written: boolean): string {
  if (g.phase === "writing") return written ? "The agent is writing the reading guide again; the Code page shows the previous one until then." : "The agent is writing the reading guide; the Code page offers it once it is saved.";
  const steps = `${g.steps} ${g.steps === 1 ? "step" : "steps"}`;
  if (g.phase === "remarks") return `The guide is ready: ${steps}. The agent is leaving its remarks on the code: ${g.remarks} so far.`;
  return g.phase === "done" ? `The guide is ready: ${steps}.` : "No guide was saved for this round.";
}
