import { For, Show, Switch, Match, createEffect } from "solid-js";
import { A, useLocation, useParams } from "@solidjs/router";
import { useReview } from "../review.tsx";
import { Diff } from "../components/Diff.tsx";
import { MarginThreads, useSelectionPopover } from "../components/TextComments.tsx";
import { CommentThread } from "../components/CommentThread.tsx";
import { AspectProblems } from "../components/AspectProblems.tsx";
import { fileAnchor } from "../components/Diff.tsx";
import { useComments } from "../comments.tsx";
import { anchorQuote, describeAnchor } from "../../core/anchor.ts";
import { formatDiffRef } from "../../core/diff.ts";
import type { DiffRef, Thread, ThreadRef } from "../../core/types.ts";
import { ArrowLeftIcon, ArrowRightIcon } from "../icons.tsx";

/** One aspect in full: summary, then details with embedded diffs; its discussion in the margin beside them. */
export function AspectPage() {
  const params = useParams<{ id: string }>();
  const review = useReview();
  const comments = useComments();
  const aspect = () => review()?.aspects.find((a) => a.id === params.id);
  const index = () => review()?.aspects.findIndex((a) => a.id === params.id) ?? -1;
  const neighbour = (offset: number) => {
    const i = index();
    return i >= 0 ? review()?.aspects[i + offset] : undefined;
  };

  // The router scrolls to `#section` links clicked inside the app, but on a
  // page load the aspect renders only after the review arrives. Once per link,
  // so the review reloading while the agent writes does not scroll back.
  const location = useLocation();
  let scrolledTo = "";
  createEffect(() => {
    const target = `${params.id}${location.hash}`;
    if (!aspect() || !location.hash || target === scrolledTo) return;
    const el = document.getElementById(decodeURIComponent(location.hash.slice(1)));
    if (el) {
      el.scrollIntoView();
      scrolledTo = target;
    }
  });

  // Text selection inside the prose or a thread -> "Comment"/"Explain"/"Rephrase" popover -> a thread in the margin.
  let root: HTMLDivElement | undefined;
  let textRoot: HTMLDivElement | undefined;
  const selection = useSelectionPopover(() => root);

  return (
    <Show when={review()} fallback={<p class="muted">Loading…</p>}>
      <Show when={aspect()} fallback={<p class="muted">No such aspect.</p>}>
        {(a) => (
          <article class="aspect-page">
            <p class="breadcrumbs">
              <A href={review.link("/")}>Review</A> / {a().question}
            </p>
            <h1>{a().question}</h1>
            <Show when={a().problems}>{(problems) => <AspectProblems problems={problems()} />}</Show>
            <div class="with-margin" ref={root}>
              <div class="aspect-text" ref={textRoot} data-aspect={a().id}>
                <div class="prose summary" innerHTML={a().summaryHtml} />
                <Show when={a().details.length > 0}>
                  <Show when={a().summaryHtml !== ""}>
                    <hr />
                  </Show>
                  <For each={a().details}>
                    {(block) => (
                      <Switch>
                        <Match when={block.type === "html" && block}>
                          {(b) => <div class="prose" innerHTML={b().html} />}
                        </Match>
                        <Match when={block.type === "thread" && block}>
                          {(b) => <ThreadRefBlock ref={b().ref} thread={b().thread} />}
                        </Match>
                        <Match when={block.type === "diff" && block}>
                          {(b) => (
                            <Show when={b().file} fallback={<MissingDiff ref={b().ref} />}>
                              {(file) => <Diff file={file()} embedded />}
                            </Show>
                          )}
                        </Match>
                      </Switch>
                    )}
                  </For>
                </Show>
              </div>
              <MarginThreads
                text={() => textRoot}
                aspects={[a().id]}
                quoting={selection.quoting()}
                onDone={() => selection.setQuoting(null)}
                rerenderKey={aspect}
                empty={comments.readOnly() ? "No comments were left." : "Select any text to ask about it, or click a line number in the code (drag along them for several lines)."}
              />
            </div>
            <selection.Popover />

            <nav class="aspect-nav">
              <Show when={neighbour(-1)}>{(p) => <A class="aspect-nav-prev" href={review.link(`/aspects/${p().id}`)}>
                    <ArrowLeftIcon />
                    <span>{p().question}</span>
                  </A>}</Show>
              <span />
              <Show when={neighbour(1)}>{(n) => <A class="aspect-nav-next" href={review.link(`/aspects/${n().id}`)}>
                    <span>{n().question}</span>
                    <ArrowRightIcon />
                  </A>}</Show>
            </nav>
          </article>
        )}
      </Show>
    </Show>
  );
}

function MissingDiff(props: { ref: DiffRef }) {
  return (
    <div class="diff-missing">
      <code>@diff {formatDiffRef(props.ref)}</code>{" "}
      does not match anything in the diff.
    </div>
  );
}

/** `@thread NN/id`: a thread of an earlier round, shown read-only with a link to where it was left. */
function ThreadRefBlock(props: { ref: ThreadRef; thread: Thread | null }) {
  const review = useReview();
  const where = (t: Thread) => {
    if (t.anchor.kind === "decision") return { label: `the ${describeAnchor(t.anchor)}`, href: review.link("/decisions", props.ref.round) };
    if (t.anchor.kind !== "text") {
      return { label: describeAnchor(t.anchor), href: review.link(`/code#${fileAnchor(t.anchor.file)}`, props.ref.round) };
    }
    return { label: "a passage of the review", href: review.link(`/aspects/${t.anchor.aspect}`, props.ref.round) };
  };
  return (
    <Show
      when={props.thread}
      fallback={
        <div class="diff-missing">
          <code>
            @thread {props.ref.round}/{props.ref.id}
          </code>{" "}
          does not match any comment.
        </div>
      }
    >
      {(t) => (
        <div class="thread-ref">
          <div class="thread-ref-header">
            Comment from round {Number(props.ref.round)} on <A href={where(t()).href}>{where(t()).label}</A>
          </div>
          <Show when={anchorQuote(t().anchor)}>{(quote) => <blockquote class="quote">{quote()}</blockquote>}</Show>
          <CommentThread thread={t()} readOnly />
        </div>
      )}
    </Show>
  );
}
