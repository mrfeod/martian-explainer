import { For, Show } from "solid-js";
import { A } from "@solidjs/router";
import { useReview } from "../review.tsx";
import { useComments } from "../comments.tsx";
import { MarginThreads, threadCount, useSelectionPopover } from "../components/TextComments.tsx";
import { AspectProblems } from "../components/AspectProblems.tsx";
import { useGuideProgress, useProgress } from "../progress.ts";
import { ArrowRightIcon } from "../icons.tsx";

const plural = (n: number) => (n === 1 ? "aspect" : "aspects");

/**
 * The list of aspects: each question followed by its summary. Text in a
 * summary can be commented on; the threads sit in the margin beside the
 * cards. Threads on an aspect's details stay on the aspect page; the card's
 * footer counts them along with the rest.
 */
export function MainPage() {
  const review = useReview();
  const comments = useComments();
  let root: HTMLDivElement | undefined;
  let list: HTMLDivElement | undefined;
  const selection = useSelectionPopover(() => root);
  const progress = useProgress();
  const guide = useGuideProgress();

  return (
    <Show when={review()} fallback={<p class="muted">Loading…</p>}>
      {(r) => (
        <div class="with-margin" ref={root}>
          <div class="aspects" ref={list}>
            {/* `mex serve` opens such a round on its Code page; an old link or the round picker may still lead here. */}
            <Show when={r().round.diffOnly}>
              <p class="muted">
                This is a diff-only review: no explanation was written for it. <A href={review.link("/code")}>Read the code diff</A>
                <Show when={guide()?.phase === "writing"}>; the agent is writing a reading guide of it, offered there once it is saved</Show>
              </p>
            </Show>
            <Show when={!r().round.diffOnly && r().aspects.length === 0 && !progress()}>
              <p class="muted">No aspects yet. They appear here as the agent writes them.</p>
            </Show>
            <For each={r().aspects}>
              {(aspect) => (
                <article class="aspect-card" data-aspect={aspect.id}>
                  <h2>
                    <A href={review.link(`/aspects/${aspect.id}`)}>{aspect.question}</A>
                  </h2>
                  <Show when={aspect.problems} fallback={<div class="prose" innerHTML={aspect.summaryHtml} />}>
                    {(problems) => <AspectProblems problems={problems()} />}
                  </Show>
                  <div class="aspect-card-footer">
                    <A class="more" href={review.link(`/aspects/${aspect.id}`)}>
                      Details
                      <ArrowRightIcon />
                    </A>
                    <Show when={comments.threadsForAspect(aspect.id).length > 0}>
                      <span class="muted">{threadCount(comments.threadsForAspect(aspect.id))}</span>
                    </Show>
                  </div>
                </article>
              )}
            </For>
            <Show when={progress()}>
              {(p) => (
                <Show
                  when={!p().stopped}
                  fallback={
                    <div class="in-progress stopped" role="status">
                      <div>
                        <strong>
                          {p().stopped === "gone" ? "The agent stopped before finishing the review" : "The agent seems to have stopped"}:{" "}
                          {p().left} of {p().total} {plural(p().total)} {p().left === 1 ? "was" : "were"} not written.
                        </strong>{" "}
                        <span class="muted">
                          {p().stopped === "gone" ? "Its session has ended." : "It has not written anything for a while."} Run <code>/mex rerun</code> to
                          write the review again.
                        </span>
                      </div>
                    </div>
                  }
                >
                  <div class="in-progress" role="status">
                    <span class="spinner" aria-hidden="true" />
                    <div>
                      <strong>
                        {p().left === p().total
                          ? `The agent is writing the review: ${p().total} ${plural(p().total)} to come.`
                          : `${p().left} of ${p().total} ${plural(p().total)} ${p().left === 1 ? "is" : "are"} still being written.`}
                      </strong>{" "}
                      <span class="muted">
                        {p().done === 0 ? "They appear here one by one." : "They appear here as soon as they are ready."} Meanwhile the{" "}
                        <A href={review.link("/code")}>code diff</A> is ready to read.
                      </span>
                    </div>
                  </div>
                </Show>
              )}
            </Show>
          </div>
          <MarginThreads
            text={() => list}
            aspects={r().aspects.map((a) => a.id)}
            quoting={selection.quoting()}
            onDone={() => selection.setQuoting(null)}
            rerenderKey={review}
            hideMissing
          />
          <selection.Popover />
        </div>
      )}
    </Show>
  );
}
