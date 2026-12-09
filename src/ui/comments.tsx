// Comment threads: the `ThreadsState` from `/api/threads`, refetched on the
// server's `threads` event, plus the actions that change it and the answers
// being written right now (the server's `draft` events).

import { createContext, createMemo, createSignal, onCleanup, useContext, type JSX } from "solid-js";
import type { Anchor, DiffLine, Draft, InRound, LineAnchor, Thread, ThreadsState } from "../core/types.ts";
import { sameAnchor } from "../core/anchor.ts";
import { createLiveStore, onServerEvent, postJson } from "./events.ts";
import { useReview } from "./review.tsx";

/**
 * A conversation as a page lists it: a thread, or a comment being written
 * that becomes one. The object stays the same when the comment is sent, so
 * what is rendered from it - the textarea with its focus - survives the submit.
 */
export interface Conversation {
  thread: () => Thread | undefined;
}

export interface CommentsApi {
  state: () => ThreadsState | undefined;
  /** A past round, or the review was finished: show threads without composers. */
  readOnly: () => boolean;
  threadsFor: (anchor: Anchor) => Thread[];
  threadsForAspect: (aspect: string) => Thread[];
  /** Threads on a logged decision: on a piece of its text or on the whole of it. */
  threadsForDecision: (decision: string) => Thread[];
  /** Line threads of a file, keyed by `${side}:${line}` of their last line. */
  lineThreads: (file: string) => Map<string, Thread[]>;
  /** Threads on a file as a whole. */
  fileThreads: (file: string) => Thread[];
  /** The answer to the last comment of `thread` in progress: what is written of it, or what the answerer is doing before it writes. */
  draftFor: (thread: Thread) => Draft | undefined;
  /** A conversation with no thread yet, for a comment being written. */
  newConversation: () => Conversation;
  /** The conversations of `threads`, the same object for a thread every time, followed by `pending` while it is not one of them. */
  conversations: (threads: Thread[], pending?: Conversation) => Conversation[];
  /**
   * Starts a thread. `as` is the conversation the comment was written in: it becomes that thread. `started` gets
   * the thread's id before the thread is listed.
   */
  start: (anchor: Anchor, text: string, as?: Conversation, started?: (id: number) => void) => Promise<void>;
  reply: (threadId: number, text: string) => Promise<void>;
  /** "Finish review" with the final review note. */
  finish: (note: string) => Promise<void>;
}

const CommentsContext = createContext<CommentsApi>();

export function CommentsProvider(props: { children: JSX.Element }) {
  const review = useReview();
  const { get: state, refetch, hold } = createLiveStore<ThreadsState>(() => `/api/threads${review.round() ? `?round=${review.round()}` : ""}`, "threads", "id");

  // Thread ids are a round's own, and the round shown changes without a page load - another one is opened, a new one
  // is written - so whatever is kept about a thread is kept by its round as well.
  const keyOf = (round: string, id: number) => `${round}/${id}`;

  // The latest draft of each thread. An answered thread's draft stays here, unused.
  const [drafts, setDrafts] = createSignal<Record<string, Draft>>({});
  onCleanup(
    onServerEvent("draft", (e) => {
      const draft = JSON.parse(e.data) as InRound<Draft>;
      setDrafts((prev) => ({ ...prev, [keyOf(draft.round, draft.thread)]: draft }));
    }),
  );

  const threads = () => state()?.threads ?? [];
  const byId = createMemo(() => new Map(threads().map((t) => [t.id, t])));
  // The conversation of each thread, and how a conversation is given its thread.
  type ThreadRef = { round: string; id: number };
  const known = new Map<string, Conversation>();
  const adopt = new WeakMap<Conversation, (ref: ThreadRef) => void>();
  const conversation = (initial?: ThreadRef): Conversation => {
    const [ref, setRef] = createSignal(initial);
    const c: Conversation = {
      thread: () => {
        const r = ref();
        return r && r.round === state()?.round ? byId().get(r.id) : undefined;
      },
    };
    adopt.set(c, setRef);
    return c;
  };
  const api: CommentsApi = {
    state,
    readOnly: () => state()?.readOnly ?? !review.isLatest(),
    threadsFor: (anchor) => threads().filter((t) => sameAnchor(t.anchor, anchor)),
    threadsForAspect: (aspect) => threads().filter((t) => t.anchor.kind === "text" && t.anchor.aspect === aspect),
    threadsForDecision: (decision) => threads().filter((t) => t.anchor.kind === "decision" && t.anchor.decision === decision),
    lineThreads: (file) => {
      const map = new Map<string, Thread[]>();
      for (const t of threads()) {
        if (t.anchor.kind !== "line" || t.anchor.file !== file) continue;
        const key = lineKey(t.anchor);
        map.set(key, [...(map.get(key) ?? []), t]);
      }
      return map;
    },
    fileThreads: (file) => threads().filter((t) => t.anchor.kind === "file" && t.anchor.file === file),
    draftFor: (thread) => {
      const round = state()?.round;
      const draft = round === undefined ? undefined : drafts()[keyOf(round, thread.id)];
      return draft && (draft.html || draft.activity) && draft.question === thread.messages.at(-1)?.id ? draft : undefined;
    },
    newConversation: () => conversation(),
    conversations: (list, pending) => {
      const round = state()?.round;
      if (round === undefined) return pending ? [pending] : []; // no threads to list yet
      const all = list.map((t) => {
        const key = keyOf(round, t.id);
        let c = known.get(key);
        if (!c) known.set(key, (c = conversation({ round, id: t.id })));
        return c;
      });
      return pending && !all.includes(pending) ? [...all, pending] : all;
    },
    start: async (anchor, text, as, started) => {
      // `as` gets the thread's id before the thread is listed, or the thread would be rendered anew. The server's
      // `threads` event can get here before the response, so the threads fetched meanwhile wait for it.
      const posted = postJson<InRound<Thread>>("/api/threads", { anchor, text }).then((thread) => {
        started?.(thread.id);
        const key = keyOf(thread.round, thread.id);
        if (as && !known.has(key)) {
          known.set(key, as);
          adopt.get(as)?.({ round: thread.round, id: thread.id });
        }
      });
      hold(posted);
      await posted;
      await refetch();
    },
    reply: async (threadId, text) => {
      await postJson(`/api/threads/${threadId}/messages`, { text });
      await refetch();
    },
    finish: async (note) => {
      await postJson("/api/finish", { note });
      await refetch();
    },
  };
  return <CommentsContext.Provider value={api}>{props.children}</CommentsContext.Provider>;
}

export function useComments(): CommentsApi {
  const ctx = useContext(CommentsContext);
  if (!ctx) throw new Error("useComments outside CommentsProvider");
  return ctx;
}

export function lineKey(a: Pick<LineAnchor, "side" | "line">): string {
  return `${a.side}:${a.line}`;
}

/** Where a line of the diff is anchored: deleted lines on the `old` side, everything else on `new`. */
export function lineOf(line: DiffLine): Pick<LineAnchor, "side" | "line"> {
  return line.kind === "del" ? { side: "old", line: line.oldNumber! } : { side: "new", line: line.newNumber! };
}
