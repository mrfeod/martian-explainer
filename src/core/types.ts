// Data model shared by the server and the UI. Everything the UI needs for one
// round of a review is one `Review` object fetched from `/api/review?round=`.

export interface Review {
  subject: string;
  createdAt: string;
  /** This round; `rounds` lists every round of the target, oldest first (the last one is live). */
  round: RoundInfo;
  rounds: RoundInfo[];
  aspects: Aspect[];
  /** Questions of the aspects `aspects.md` declares but the agent has not written yet. */
  pending: string[];
  /** How many aspects `aspects.md` declares, written or not. */
  declared: number;
  /** The diff this round reviews: the whole change, or for an incremental round the changes since `round.since`. */
  diff: DiffFile[];
  /** The whole change of an incremental round; sent only when asked for (`&full=1`). */
  fullDiff?: DiffFile[];
  /** The round's reading guide (`guide.md`), once the agent has saved it. */
  guide?: Guide;
}

/**
 * The reading guide of a round (see MVP.md, "Guide"): its diff in steps, in
 * the order to read it. The page cuts the diff into the steps' parts itself
 * (`guideChunks` in core/guide.ts), from the same lines it shows.
 */
export interface Guide {
  steps: GuideStep[];
  /** When `guide.md` was saved (ISO). */
  savedAt: string;
}

export interface GuideStep {
  title: string;
  /** The title and the text rendered as inline markdown. */
  titleHtml: string;
  html: string;
  refs: DiffRef[];
}

/**
 * One `/mex` run on a target (see MVP.md, "Rounds"). A `full` round reviews
 * the whole change; an `incremental` one only what changed since round `since`.
 */
export interface RoundInfo {
  id: string;
  kind: "full" | "incremental";
  since?: string;
  subject: string;
  createdAt: string;
  /**
   * The base of the change moved since `since` (a rebase, a merge of the base
   * branch), and the incremental diff leaves out what came with the new base.
   * In `conflicts`, the files that conflicted on the way, the removed side of
   * the diff is the conflict as git left it, markers included (a file changed
   * on one side and deleted on the other has none).
   */
  rebased?: { conflicts: string[] };
  /**
   * Rounds from before `rebased` only: the base moved since `since` and the
   * incremental diff may include its changes in the files of the change.
   */
  baseMoved?: boolean;
  /** No aspects are written for this round: it is the diff alone, with its comments. */
  diffOnly?: boolean;
  /** A reading guide was asked for (`mex start --guide`); `Review.guide` is there once it is written. */
  guide?: boolean;
  /** When the agent was last told to write the guide: a guide saved before it is the previous one, being rewritten. */
  guideAskedAt?: string;
}

export interface Aspect {
  /** Stable id derived from the file name, e.g. `01-high-level`. */
  id: string;
  /** The `#` heading of the aspect file; the question shown in the UI. */
  question: string;
  summaryHtml: string;
  /** Details split into prose and embedded diffs (`@diff` references). */
  details: DetailsBlock[];
  /** Why the file does not follow the aspect format (see `checkAspect`); the UI shows them instead of the summary. */
  problems?: string[];
}

export type DetailsBlock =
  | { type: "html"; html: string }
  | { type: "diff"; ref: DiffRef; file: DiffFile | null }
  | { type: "thread"; ref: ThreadRef; thread: Thread | null };

/** `@thread 01/3`: thread 3 of round 01. */
export interface ThreadRef {
  round: string;
  id: number;
}

/**
 * `path`, `path:from-to` or `path:old:from-to` (see `parseDiffRef`). Line
 * numbers are of the new version of the file, of the old one with `side:
 * "old"` and for a deleted file.
 */
export interface DiffRef {
  path: string;
  from?: number;
  to?: number;
  side?: "old";
}

export type DiffStatus = "added" | "deleted" | "modified" | "renamed";

export interface DiffFile {
  /** Path after the change (the old path for deleted files). */
  path: string;
  /**
   * `<path>@<hash of the hunks>`: what the reviewer's marks on the file are
   * kept under (see `ViewedState`), so they hold only while its diff is the
   * same. A snippet of the file has the key of the file.
   */
  key: string;
  oldPath: string;
  status: DiffStatus;
  binary: boolean;
  /**
   * Git's ids of the file's content before and after the change (the diff's `index` line, abbreviated as it is
   * there); absent on the side where the file does not exist, and when the diff has no such line. An image is
   * shown from them (see `readBlob` in source.ts).
   */
  oldBlob?: string;
  newBlob?: string;
  /** Lock files, generated files and similar: collapsed by default in the UI. */
  noise: boolean;
  hunks: Hunk[];
  additions: number;
  deletions: number;
  /**
   * Line count of the new version when its full text is available (see
   * `source.ts`), so the UI can expand the context around hunks. Absent otherwise.
   */
  lineCount?: number;
}

/**
 * Unchanged new-file lines `start..end` before a hunk (or after the last one);
 * empty when `end < start`. The old-file number of line `n` is `n + offset`.
 */
export interface Gap {
  start: number;
  end: number;
  offset: number;
}

/** `GET /api/source?path=` - the new version of a file, highlighted. */
export interface Source {
  lines: Array<{ text: string; html: string }>;
}

export interface Hunk {
  header: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: DiffLine[];
}

export type LineKind = "context" | "add" | "del";

export interface DiffLine {
  kind: LineKind;
  oldNumber: number | null;
  newNumber: number | null;
  text: string;
  /** Syntax-highlighted `text` as HTML spans; filled in by the server. */
  html: string;
}

// Comment threads. Saved per round in `threads.json`.

export type Anchor = LineAnchor | FileAnchor | TextAnchor | DecisionAnchor;

/**
 * A line of the diff, or a range of lines ending at it. Deleted lines are on
 * the `old` side, everything else on `new`. A range starts at
 * `startSide`/`startLine` (as on GitHub) and runs to `side`/`line` in the
 * order of the unified diff, so it may begin with deleted lines and end with
 * added ones. The thread is shown under its last line.
 */
export interface LineAnchor {
  kind: "line";
  file: string;
  side: "old" | "new";
  line: number;
  /** First line of a multi-line range; absent for a single line. */
  startLine?: number;
  /** Side of `startLine`; defaults to `side`. */
  startSide?: "old" | "new";
}

/** A file of the diff as a whole. */
export interface FileAnchor {
  kind: "file";
  file: string;
}

/** A piece of an aspect's text, identified by the quoted text itself. */
export interface TextAnchor {
  kind: "text";
  aspect: string;
  quote: string;
}

/**
 * A logged decision (the Decisions page): a piece of its text when `quote` is
 * set, the decision as a whole otherwise. `question` is the decision's
 * question as it was when the thread was started, so the thread tells what it
 * is about wherever the log is not at hand (`previous.md`, `mex threads`).
 */
export interface DecisionAnchor {
  kind: "decision";
  /** The `id` of the Breadcrumb. */
  decision: string;
  question: string;
  quote?: string;
}

export interface Message {
  id: number;
  author: "user" | "agent";
  text: string;
  /** `text` rendered as markdown; filled in by the server. */
  html: string;
  createdAt: string;
}

export interface Thread {
  id: number;
  anchor: Anchor;
  messages: Message[];
  /**
   * The changes to the code the reviewer asked for in this thread: whoever
   * answers the thread notes them (see `splitChanges`), and the "Finish
   * review" dialog drafts the final review note from these.
   */
  changes?: RequestedChange[];
}

/** One change a thread asks for, as an instruction to the agent that makes it. */
export interface RequestedChange {
  /** Its number in the thread, from 1; it is how an answer rewords it or takes it back. */
  id: number;
  text: string;
}

/**
 * The agent that runs the review (not the answerer, which is the server's own):
 * - `working`: it is writing the aspects, or was heard of recently;
 * - `waiting`: it is in its `mex wait` loop, done writing;
 * - `gone`: its process has exited;
 * - `silent`: no sign of it for a long time, or it left the `mex wait` loop - interrupted, most likely.
 */
export type AgentState = "working" | "waiting" | "gone" | "silent";

/** `GET /api/threads` */
export interface ThreadsState {
  /** The round these threads are of. Thread and message ids are a round's own: every round counts them from 1. */
  round: string;
  threads: Thread[];
  /** Somebody answers comments: the streaming answerer runs, or the agent has called `mex wait` recently. */
  agentConnected: boolean;
  /** What the agent that runs the review is doing. */
  agent: AgentState;
  /** "Finish review" was pressed. About the review as a whole, whichever round's threads these are. */
  finished: boolean;
  /** The agent's `mex wait` has taken the `finished` event, so the agent is closing the server. */
  finishTaken: boolean;
  /** The final review note left when finishing, if any. */
  note?: string;
  /** A past round: its threads can be read but not added to. */
  readOnly: boolean;
  /**
   * Threads whose last comment the streaming answerer could not answer, by
   * thread id, with the reason: the agent's `mex wait` has them, and the
   * answer arrives whole.
   */
  unstreamed?: Record<number, string>;
  /** The streaming answerer gave up after failing several times in a row: the last reason. */
  streamingOff?: string;
}

/**
 * An answer being written by the streaming answerer (the server's `draft`
 * event); the message replaces it when it is complete.
 */
export interface Draft {
  thread: number;
  /** The user message it answers. */
  question: number;
  /** What is written so far, rendered as markdown; empty while the answerer is looking something up. */
  html: string;
  /** What the answerer is doing before it writes, in a few plain words: `Reading src/a.ts`. */
  activity?: string;
}

/** A thread as `POST /api/threads` answers with it, and a draft as the `draft` event carries it: with the round whose ids they use. */
export type InRound<T> = T & { round: string };

/** What `mex wait` prints, one JSON object per call. */
export type AgentEvent =
  | { type: "comment"; id: number; anchor: Anchor; text: string; history: Array<{ author: Message["author"]; text: string }>; /** `Thread.changes` as noted so far. */ changes?: RequestedChange[] }
  | { type: "finished"; note?: string; /** Every change the threads ask for, to tell which ones the note leaves out. */ changes?: Array<{ thread: number; text: string }> }
  | { type: "timeout" };

export type CommentEvent = Extract<AgentEvent, { type: "comment" }>;

/**
 * `GET /api/viewed` - files marked as viewed on the Code page. Each entry is
 * `<path>@<hash of the file's hunks>`, so a file whose diff changed (or the
 * same file in the whole-change view) is not viewed yet. `lines` are the
 * changed lines marked as viewed (the "Viewed" checkbox of a hunk, in a
 * snippet of the review or on the Code page): by the same file key, each
 * `old:<n>` for a removed line and `new:<n>` for an added one.
 */
export interface ViewedState {
  files: string[];
  lines: Record<string, string[]>;
}

/**
 * Who settled a logged decision (see core/breadcrumbs.ts):
 *
 * - `asked`     the user picked an answer in AskUserQuestion (logged by the hook)
 * - `discussed` the user answered in conversation or a planning session (logged by the agent)
 * - `default`   the agent decided on its own; the ones a reviewer most needs to see
 * - `plan`      the user approved a plan in plan mode (logged by the hook)
 */
export type BreadcrumbSource = "asked" | "discussed" | "default" | "plan";

export interface Alternative {
  option: string;
  /** Why it was not chosen, or what it meant (the option's description for `asked`). */
  note?: string;
}

/** One logged decision: a line of `.mex/breadcrumbs/<branch>.jsonl`. */
export interface Breadcrumb {
  id: string;
  time: string;
  source: BreadcrumbSource;
  /** The question, phrased so it stands on its own. */
  question: string;
  /** The decision, in one line. */
  answer: string;
  /** Why this answer: the user's words, or the agent's reasoning for a default. */
  reason?: string;
  alternatives?: Alternative[];
  /** Project-relative paths the decision shaped. */
  files?: string[];
  /** Longer markdown: the approved plan, the user's notes on an answer. */
  details?: string;
  /** HEAD when the entry was written, to place it among the commits. */
  head?: string;
  session?: string;
}

/** `GET /api/decisions`: the decision log of the branch a round was started on. */
export interface Decisions {
  /** The branch whose log this is; null when the round has none (a PR that is not checked out, a detached HEAD, the fixtures). */
  branch: string | null;
  entries: DecisionView[];
}

/** A Breadcrumb with its texts rendered: the one-line ones as inline markdown. */
export interface DecisionView extends Breadcrumb {
  questionHtml: string;
  answerHtml: string;
  reasonHtml?: string;
  detailsHtml?: string;
  alternatives?: (Alternative & { optionHtml: string; noteHtml?: string })[];
}
