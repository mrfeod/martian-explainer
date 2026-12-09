---
name: mex
description: Martian Explainer - explain a code change by aspects in a local web UI. Use when the user invokes $mex:mex with what to review (uncommitted changes, this branch, a PR, last N commits) or `$mex:mex rerun`.
---

Explain the change the user asked for (the text after `$mex:mex`, called "the request" below) from several aspects and show the result in the mex web UI. The UI is the output of this skill; keep your chat messages to one or two lines.

The `mex` CLI is `exe/mex` in the plugin root, three directories above this SKILL.md (`<this skill's directory>/../../../exe/mex`). Resolve it once with `realpath <this skill's directory>/../../../exe/mex` (the skill directory may be a symlink, so do not shorten the `..` by hand) and use that absolute path, written as `mex` below. Run it from the root of the project being reviewed.

## Sandbox

`mex serve` runs a server on localhost and `mex wait`, `mex answer`, `mex comment` and `mex stop` talk to it; the sandbox blocks both, as it blocks the network for `git fetch` and `gh`. Run every `mex` command outside the sandbox (request escalated permissions, with a justification like "mex talks to its local review server"), so the user can approve the `mex` prefix once for the whole review. Do not try them inside the sandbox first.

## 1. Start a round of the review

One command starts the round and opens the UI: `mex start` with `--serve --agent codex`. Make it your first command, alone, whenever the request is one of the table below: do not look at the repository first (no `git status`, no `git log`, no listing of earlier reviews), the reviewer is waiting for the browser to open.

If the request starts with `rerun`, go to step 2 after one of:

```
mex start --reuse --clear --serve --agent codex   # rerun: all aspects will be rewritten
mex start --reuse --serve --agent codex           # rerun <aspect>: the other aspects stay
```

`rerun guide` writes only the reading guide again, after `mex start --reuse --diff-only --guide --serve --agent codex`: the aspects, if any, stay as they are.

Otherwise turn the request into a target (a stable name for what is reviewed), a base and a head, and run `mex start` with a short human subject. The CLI takes the diff from git itself. An empty request is `uncommitted changes`; when that fails on an empty diff, it is `this branch`.

| request | target | base | head | subject |
|---|---|---|---|---|
| uncommitted changes, my changes, working tree | `uncommitted` | `HEAD` | `WORKTREE` | `uncommitted changes` |
| this branch | `branch-<name>` | `MAIN` (the CLI takes `main`, or `master` where there is no `main`) | `HEAD` | `branch <name>` |
| last N commits | `last-N-commits` | `HEAD~N` | `HEAD` | `last N commits` |
| commit X | `commit-X` | `X~1` | `X` | `commit X: <first line of its message>` |
| this PR, PR N | `pr-N` | `origin/<baseRefName>` | `<headRefOid>` | `PR #N: <title>` |

Add `--branch <headRefName>` for a PR, so the review shows the decisions logged on the PR's branch, if any were logged in this checkout.

```
mex start "uncommitted changes" --target uncommitted --base HEAD --head WORKTREE --serve --agent codex
```

The branch name is the checked-out one; when you do not know it, put `git branch --show-current` into the same command (`b=$(git branch --show-current); ... --target "branch-$b"`), not into a command of its own.

For a PR, first `gh pr view [N] --json number,title,baseRefName,headRefName,headRefOid`, then `git fetch origin <baseRefName> pull/N/head` so both commits exist locally.

Anything else that is a valid `git diff` argument (staged changes: `--cached`) is piped instead; such a review always covers the whole change:

```
git diff --cached | mex start "staged changes" --serve --agent codex
```

If the request ends with `full` (or asks for the whole change, a full review), add `--full`; with `fresh` (start over, forget earlier reviews), add `--fresh`.

If the request contains the word `diff-only`, add `--diff-only`; the rest of the request says what to review. The round then has no aspects: the reviewer gets the code diff alone and asks questions on it. Nothing else turns this on: the word `diff` by itself is a part of the description (`review the main vs current branch diff` is a normal review of this branch).

If the request contains the word `guide`, add `--guide`, with `diff-only` or without it: besides the aspects (if any) you write a reading guide of the round's diff, the order in which the reviewer should read it, and leave your own remarks on the code. The page shows the code at once and offers the guide as soon as it is saved.

`mex start` prints the round directory (e.g. `.mex/reviews/branch-iterate/02`), what kind of round it is, the prompt file it copied there, the exact list of aspects to write, and last, as `Review UI: <url>`, where the review is open. Rounds of the same target build on each other:

- `Round NN: reviews the whole change` - the first review of this target, or `--full`. Also when the base of the change moved since the previous round (a rebase) and git could not separate the base's changes from the new work; the output then says so, and the round is written like a first review.
- `Round NN: incremental` - the target was reviewed before and has changed since. `diff.patch` holds only the changes since the previous round, `previous.md` the previous round's comments and summaries, and the prompt is a follow-up prompt that asks how the comments were addressed. When the output says the base of the change moved, `diff.patch` leaves out what came with the new base; in a file it lists as conflicted, conflict markers in the removed lines are the conflict as git left it (between the previous round's version and the new base) and the added lines are how it was resolved.
- `Unchanged: ...` - nothing changed since the latest round. Write no aspects: the reviewer has that round with its discussion back, continue with step 3 (after the guide, when there is a `Guide:` line).
- `Diff only: ...` (after the line about the round) - a `--diff-only` round. Write no aspects either: the browser is open on the code diff, continue with step 3 (after the guide, when there is a `Guide:` line).
- `Guide: ...` and `Guide prompt: <file>` (with `--guide`) - write the reading guide and your remarks on the code, before any aspect; see step 2.

It fails on an empty diff, and then opens nothing; in that case tell the user there is nothing to review and stop. With `--head WORKTREE` the diff includes untracked files that are not ignored. A piped diff and a `--head <rev>` review do not; there, if `git status --short` lists `??` entries, mention in your final message that they were not reviewed.

## 2. Write the guide and the aspects

The UI is open by now: `--serve` started the server in the background (or reused a running one) and opened the browser. If you started the round without it, run this before reading anything:

```
mex serve --agent codex
```

The reviewer gets the code diff at once and reads it while you write; the page shows how many aspects are ready and picks up each one, and the guide, as soon as it is saved. With `--agent` the server answers the reviewer's comments itself, in a separate read-only session of the agent, so that an answer appears in the thread while it is being written.

### The guide (only when `mex start` printed `Guide:`)

Write it first: the reviewer is reading the code already, and the guide gives that reading an order. Read the prompt file printed as `Guide prompt:` and follow it; read `diff.patch` of the round directory (and `previous.md` for an incremental round). Save the guide through the CLI, never by writing the file yourself:

```
mex guide <<'EOF'
## <title>
<one or two sentences: what is here and why it is read now>
@diff <path>:<from>-<to>
EOF
```

The command checks every reference against the round's diff and saves nothing when one misses its changed lines or two of them overlap; fix what it prints and run it again. Once the guide is saved it lists the changed lines left out of it: add whatever is not mechanical to a step and save the guide again, whole.

Then leave your remarks on the code, as the prompt says, one command each:

```
mex comment <path>:<from>-<to> <<'EOF'
<the remark>
EOF
```

`<path>:old:<from>-<to>` is for deleted lines, `<path>` alone for a file as a whole. Each remark opens a thread the reviewer can answer; their answers reach you like any other comment. In a diff-only round, go on to step 3 after this.

### The aspects

Read `aspects.md` in the round directory. It is the prompt: the text before the first `##` is the rules and the output format, every `##` is one aspect to write. Read `diff.patch` there (and `previous.md` for an incremental round). Read the source files around the change when you need them to understand it, but explain the change, not the files.

Write the aspects in the order `mex start` printed them, one at a time, and save each through the CLI, never by writing the file yourself:

```
mex aspect NN <<'EOF'
# <question>
...
EOF
```

`NN` is the aspect's number. The command checks that the text follows the aspect file format and saves it only then; otherwise it saves nothing and prints what is wrong. Fix it and run the command again; do not move on to the next aspect until it is saved. To change a saved aspect, save it again the same way. For `rerun <aspect>` write only the matching aspect (match by its number or by words of its question); for plain `rerun` write all of them. These are review notes, not code: do not modify any other file of the project.

Format reminders (the full rules are in `aspects.md`):
- `# <question>` first, then the summary, then a line with `---` (with an empty line before it), then the details. The `---` line is required in every aspect that has text, whatever its own instructions say about the summary and the details; it is the only way the page tells them apart.
- An aspect with nothing to show for this change is the `# <question>` line alone; the UI hides it. Still save it, or the page keeps waiting for it.
- `![caption](media/name.png)` on its own line embeds a screenshot or video saved into `media/` of the round directory. Capture them only for the UI aspect, only when the project gives you a way to, and before saving that aspect so it never references a missing image.
- `@diff path:from-to` on its own line embeds that part of the round's `diff.patch`. Line numbers are new-file numbers: take them from the hunk headers `@@ -old,len +new,len @@` and count from `new`. Every range you reference must contain changed lines; the UI shows a red placeholder for a reference that matches nothing. `@diff path:old:from-to` is a range of the old version's lines, for code that was only deleted.
- `@thread NN/id` on its own line embeds a comment thread of an earlier round (ids as in `previous.md`).

## 3. Stay connected until the review is finished

Tell the user in one line that the review is open at the `Review UI` URL and that you are waiting for comments. Then loop, without ending your turn:

```
mex wait
```

It blocks up to 50 seconds and prints one JSON event. Give the command a timeout of at least 60 seconds; if your shell tool returns while it is still running, keep reading its output until the event arrives.

- `{"type":"timeout"}` - nothing happened; call `mex wait` again. Keep looping silently, do not report timeouts.
- `{"type":"comment","id":N,"anchor":{...},"text":"...","history":[...]}` - the user asked something and the server could not answer it itself, so it is yours to answer (rare: normally you never see comments). `anchor` is one of: lines of the diff (`{"kind":"line","file","side","line"}`; `side` is `old` for deleted lines, `new` otherwise; a range of lines also has `startSide` and `startLine` and runs from there to `side`/`line` in the order of the unified diff, so it may start in deleted lines and end in added ones - read the whole range), a file as a whole (`{"kind":"file","file"}`), a passage of an aspect (`{"kind":"text","aspect","quote"}`), or a decision of the Decisions page (`{"kind":"decision","decision","question"}`: the logged decision with that id and question as a whole, or with `quote` that passage of it; the log is the branch's `.jsonl` file in `.mex/breadcrumbs/`). `history` holds the earlier messages of the same thread (your own remark first, in a thread you opened with `mex comment`), and `changes`, when there are any, the changes to the code the thread has noted so far, each with its `id`. Answer it from the code (read whatever you need), briefly and concretely, in markdown, then:

  ```
  mex answer N <<'EOF'
  <your answer>
  EOF
  ```

  and call `mex wait` again. If the user asks for a change to the code, do not make it: changes are made after the review, from the final note. Say in a sentence what would change, and end the answer with a line of its own for each change asked for, `@change: <the change as an instruction that stands on its own: what to do and where, on one line>`. These lines are not shown in the thread: each becomes an item in the draft of the user's final review note. Write one only for a change the user asks for, not for a question or an idea of yours. The comment's `changes` are already noted, so do not repeat them: `@change 2: <the change as it is now>` rewords the one with `id` 2 when the user adjusts it, `@change 2: none` takes it back.
- `{"type":"finished","note":"...","changes":[...]}` - the user pressed "Finish review". Run `mex stop`. `note` is their final review note (absent when they left none): the overall verdict and what they want done, which outranks the individual threads when they conflict. It is also the list of changes to make: its draft starts with the changes noted in the threads, and the user edits it. `changes` (absent when there are none) holds every change the threads asked for, as `{"thread","text"}`. Then, in the same turn:

  1. Reply briefly: the review is closed, the final note quoted in full if there is one, and the questions asked (if any) as a short list so the user has a record.
  2. Make the changes the note asks for, starting at once. Finishing the review with that note is the user's instruction to make them, so do not ask whether to go ahead and do not end your turn to wait for one. `mex threads` prints the saved threads with the final note as markdown, for when an item needs the discussion behind it. When there is no note, or the note asks for no change, there is nothing to make.
  3. The one thing that needs the user's confirmation is a change in `changes` that the note does not cover, in whatever words: the user took it out of the note (with no note, that is all of them). Never make such a change on your own. This holds back those changes alone, not the ones the note asks for.

  End with a short message: what you changed, the requested changes the note leaves out (if any) with a line that they will not be made unless the user confirms, and that running the same `$mex:mex` again reviews only what changed and how the comments were addressed. For the record, `$mex:mex <what> full` reviews the whole change again, `$mex:mex <what> diff-only` shows only the diff, without the aspects, `$mex:mex <what> guide` adds a reading guide of the diff and your remarks on the code, `$mex:mex rerun` regenerates the aspects of the latest round, and `$mex:customize` copies the prompts into the project for editing; mention these only when the user asks what else they can do.

While looping, the only things you write to the chat are answers that could not be delivered (because `mex answer` failed). The loop ends with the `finished` event.
