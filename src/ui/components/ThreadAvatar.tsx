import { For, Show } from "solid-js";
import type { Thread } from "../../core/types.ts";
import { lineLabel, openedByAgent } from "../../core/anchor.ts";
import { PersonIcon, SparkleIcon } from "../icons.tsx";
import { unfoldThread } from "../hiddenThreads.ts";

/** Who started a thread: the agent (a remark it left on the code) or the reviewer. */
export function ThreadAvatar(props: { thread: Thread }) {
  const agent = () => openedByAgent(props.thread);
  return (
    <span class="avatar" classList={{ "avatar-agent": agent(), "avatar-user": !agent() }} aria-hidden="true">
      <Show when={agent()} fallback={<PersonIcon />}>
        <SparkleIcon />
      </Show>
    </span>
  );
}

/**
 * The threads of a line (or a file) folded while comments are hidden: the
 * avatar of each one's author, in the gutter beside the line. A click unfolds
 * that one thread. A press does not start a selection of lines under it.
 */
export function ThreadAvatars(props: { threads: Thread[] }) {
  const title = (t: Thread) => {
    const who = openedByAgent(t) ? "the agent" : "you";
    const where = t.anchor.kind === "line" ? lineLabel(t.anchor) : "Whole file";
    const n = t.messages.length;
    return `${where}: ${n} ${n === 1 ? "message" : "messages"}, started by ${who}. Click to show`;
  };
  return (
    <Show when={props.threads.length > 0}>
      <span class="thread-avatars" onPointerDown={(e) => e.stopPropagation()}>
        <For each={props.threads}>
          {(t) => (
            <button class="thread-avatar" data-thread-avatar={t.id} title={title(t)} aria-label={title(t)} onClick={() => unfoldThread(t.id)}>
              <ThreadAvatar thread={t} />
            </button>
          )}
        </For>
      </span>
    </Show>
  );
}
