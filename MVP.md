This is the scope of the second prototype of the skill and UI server. Target is a workable prototype that is cheap to iterate on: prompts, generated content and UI are all plain files that can be changed and rerun independently.

/mex skill is distributed as a claude code plugin but the core has to stay agent agnostic for future repackage for other types of agents. The agent-specific part is only the skill text; everything else is the `mex` CLI, files on disk and the server.

UI server stack is
- NodeJS for server
- SolidJS with Vite on client (it is prebuilt so clients don't have to build it themselves)

UI server lifecycle:
- opens on random free port
- opens browser automatically; the skill starts it right after `mex start`, before any aspect is written, so the code diff can be read while the aspects are generated
- while some aspects declared in `aspects.md` are still missing and the agent has not entered the `mex wait` loop yet: a spinner with a written/declared counter (`2/6`) next to "Review" in the top bar on every page, the same counter in the browser tab's title ("[2/6] martian explainer"), and below the written aspects on the main page a message saying how many are still being written
- watches the review directory and pushes changes to the open pages (no manual refresh)
- autoclose after 30mins if it is not used and page is not opened in any browser
- can be closed by the skill when it decides that review is finished

Who produces the content:
- Agent (claude/codex/etc) reads the diff and writes one markdown file per aspect, following `aspects.md`. The server renders those files together with the stored diff. No structured JSON from the agent, no classification step.
- For the UI aspect the agent also captures screenshots or short videos into `media/`, when the project gives it a way to (a dev server plus a browser tool, Storybook, a simulator, a screenshot script). mex itself does not capture anything: what can be run differs per project, so it is the agent's job, steered by `aspects.md`

Review directory:
- `.mex/reviews/<target>/` inside the reviewed project; the skill adds `.mex/reviews/` to `.git/info/exclude` so it never shows up in the project's own diff. A target is a stable name for what is reviewed (`uncommitted`, `branch-<name>`, `pr-12`); `.mex/reviews/current` names the one the other `mex` commands work on
- `server.json` - `{port, pid, url}` of the running server, written by `mex serve`, removed on stop
- one directory per round, `NN/`:
  - `review.json` - `{subject, createdAt, kind, since?, base?, head?, rebased?, baseMoved?, diffOnly?, guide?, guideAskedAt?}`; `subject` is the human description of what is reviewed ("uncommitted changes", "PR #12: ..."), `kind` is `full` or `incremental`
  - `diff.patch` - the raw unified diff this round reviews
  - `full.patch`, `previous.md` - incremental rounds only, see "Rounds"
  - `aspects.md` - copy of the prompt file used for this round, so the output can always be traced to the prompt that produced it
  - `aspects/NN-slug.md` - one file per aspect, `NN` gives the order; the UI lists whatever files exist, so aspects appear as they get written
  - `guide.md` - the reading guide of the round's diff, when one was asked for (`guide` in `review.json`); see "Guide"
  - `media/` - screenshots and videos the agent captured for the aspects; served at `/api/media/<round>/<name>`. Emptied by `--reuse --clear`, kept by `--reuse`
  - `blobs/<id>` - optional: the content of the diff's images, named by the blob ids of its `index` lines; without it they are read from the project's git objects (the fixtures have no project)
  - `threads.json` - the comment threads of the round
  - `viewed.json` - the files marked as viewed on the Code page, as `<path>@<hash of its hunks>` (the file's `key` in `/api/review`) so a file whose diff changed is unviewed again, and under `lines` the changed lines marked as viewed, by the same file key (`old:<n>` for a removed line, `new:<n>` for an added one). On disk because every server gets a new port, and browser storage is per origin

Rounds (iterative work: the agent changes the code after a review, the reviewer runs `/mex` again):
- `mex start` takes `--target`, `--base` and `--head` (a revision, or `WORKTREE` for uncommitted changes) and gets the diff from git itself: `merge-base(base, head)..head`. `head` is snapshotted (for the working tree: a commit made through a throwaway index, so untracked files that are not ignored are in it and the real index and the stash list stay untouched; `.mex/reviews/` directories and untracked nested repositories are left out) and pinned as `refs/mex/<target>/<NN>`, so the next round can diff against exactly what this one saw
- the first round of a target is `full`. When the target was reviewed before and has changed, the round is `incremental`: `diff.patch` is `prev.head..head`, `full.patch` the whole change, `previous.md` the previous round's threads and aspect summaries for the agent, and the prompt is `aspects-followup.md` (how the comments were addressed, what else changed, what needs another look)
- nothing changed since the latest round (same whole diff): no new round, `mex start` says `Unchanged` and the agent reopens it with `mex serve`
- `--full` makes a full round even when it could be incremental; `--fresh` forgets the target's rounds and refs
- `--diff-only` makes a round without aspects (`diffOnly` in `review.json`, no `aspects.md`): the reviewer reads the diff and asks questions on it. `mex serve` opens such a round on its Code page; in the UI its Review tab is disabled, and the main page only says so and links to the code. It is a round like any other otherwise: incremental after an earlier round, and the base of the next one. When aspects are asked for it after all (the same `mex start` without the flag while nothing has changed, or `--reuse`), it gets the prompt and becomes a normal round, keeping its comments
- the base moved since the previous round (a rebase, a merge of the base branch): `prev.head..head` would also hold everything the base gained, so the incremental diff starts from `prev.head` carried over to the new base instead, a tree that is never checked out. It is built the way the change got onto the new base. Rebased (`prev.head` is no longer in the history of `head`): the commits of `prev.base..prev.head` that the new base neither contains nor has a copy of are replayed onto it one by one, as `git rebase --onto` does. The base merged in, or a replay that conflicts or meets a merge commit: one merge, `git merge-tree --merge-base=prev.base prev.head base` (from git's own merge base of the two instead, when the base moved forward and took commits of the change with it). The new base is ahead of `prev.base` and lies inside the history of `prev.head` (`last N commits` after a new commit): `prev.head` as it is. A pure rebase is then `Unchanged`. A file that conflicted on the way has the conflict markers on the removed side of its diff, so the diff shows how the conflict was resolved; `review.json` lists such files in `rebased.conflicts` and the UI names them. When git cannot build that tree (older than 2.40: no `merge-tree --merge-base`), the round is `full` and `mex start` says why. `baseMoved` in `review.json` is read only for rounds from before this rule, whose incremental diff may hold upstream edits; the UI says so
- a diff piped on stdin (no `--base/--head`) always gives a full round
- `@thread NN/id` on its own line in an aspect embeds a thread of an earlier round, read-only

Prompt file `aspects.md` (and `aspects-followup.md` for incremental rounds, same format):
- lives in the plugin (`skills/mex/`); a project can override it with its own `.mex/aspects.md` / `.mex/aspects-followup.md`
- preamble before the first `##` - instructions shared by all aspects
- each `##` is an aspect: heading = the question, body = aspect-specific instructions
- output format rules (summary/details split, `@diff` syntax) are also part of the preamble so the whole prompt is in one file

Aspect file format:
```
# Explain data changes

Summary paragraphs. 1-2 paragraphs, this is what the main page shows.

---

Details. Prose with embedded diffs:

@diff db/migrations/20240501_add_status.sql

More prose...

@diff src/models/order.ts:12-40
```
- the `#` heading is the question (same as in `aspects.md`)
- text before the first `---` line (outside code, with an empty line before it) is the summary, after it the details. The line is required whenever there is text under the heading, even with no details; without it the file is malformed
- `mex aspect NN` (text on stdin) saves the file only when it follows these rules and otherwise prints what to fix. A malformed file that gets into `aspects/` anyway (edited by hand, or from before the check) shows the problems instead of a summary on the main page, and all its text as details on its own page
- a file with nothing but the heading means the aspect has nothing to show for this change: it counts as written but is not shown, nor listed in the next round's `previous.md`
- `![caption](media/<name>)` embeds a file from `media/`: images (`.png`, `.jpg`, `.gif`, `.webp`, `.svg`) as `<img>` linking to the full-size file, `.mp4`/`.webm`/`.mov` as a `<video>` player. Other image URLs are left as they are
- headings get ids made of their text (lowercase, runs of non-letters/digits replaced by `-`, repeats suffixed `-2`, `-3`...), and links to `#id` are rewritten to `/aspects/<aspect>#id` (`/aspects/<aspect>?round=NN#id` on a past round), so a summary item can link to its section of the details from the main page as well
- `@diff <path>[:<from>-<to>]` on its own line is replaced by the hunks of that file overlapping the range, trimmed to the range plus 2 lines of context (the whole file diff if no range). Line numbers are of the new version of the file (old version for deleted files). Unknown path or no overlapping hunk renders a visible placeholder instead of failing

Guide (`mex start --guide`, `/mex <what> guide`; with aspects or `--diff-only`):
- the agent writes a reading guide of the round's `diff.patch` (in an incremental round, of the changes since the previous one): the order in which to read the diff, and its own remarks on the code. The prompt is `guide.md` (built in next to `aspects.md`; a project's `.mex/guide.md` overrides it, `mex customize` copies it there); `mex start` prints `Guide:` and the prompt's path, and the skill writes the guide before the aspects, so the reviewer, who has the code already, gets an order to read it in
- file format, `NN/guide.md`: steps, each a `## <title>` line, one or two sentences on what is in it and why it is read at that point, and one or more `@diff` lines naming its part of the diff. The order of the steps is the order on the page
- a reference is `path`, `path:from-to` (new-file numbers; old ones for a deleted file) or `path:old:from-to` (old-file numbers, for lines that were only deleted; `@diff` in aspects takes it too). What it takes of the diff is exact (core/guide.ts): the changed lines in its range, and with a range of new lines also the deleted lines right before them (what those lines replaced; deleted lines at the end of a hunk go with the line before them). A file without a range is taken whole: the only way to name a binary file
- `mex guide` (the guide on stdin) saves the file only when every reference names a file of `diff.patch` and takes changed lines of it, and no two references overlap (in the numbers of one side, or in a changed line), and every step has its title, text and references; otherwise it prints what to fix. It then prints, as information, the changed lines no step takes, as references: they are shown after the steps. A blank changed line no step takes (one between two functions) is neither listed nor shown apart: it goes with the part next to it, as an unchanged line would
- the agent's remarks are threads it opens itself: `mex comment <path>:<from>-<to>` (`path:old:...` for deleted lines, `path` for a file as a whole), the text on stdin. The lines must be lines of the diff's hunks. It goes through the server (which owns `threads.json`), as `mex answer` does: a thread whose first message is the agent's, shown in both views of the Code page, listed in `mex threads` and `previous.md` as "opened by the agent", answered like any other when the reviewer replies (the answerer and `mex wait` get the remark in `history`). A thread rather than a part of `guide.md`, so that the guide can be saved again without anything to reconcile with the discussion
- on the page: the Code page offers "Files | Guide" (`?view=guide`) in the rounds that asked for a guide; it opens on the files, and "Guide" is enabled once `guide.md` is there. The guide view shows the same diff, cut into parts: each step with its parts, in the order of its references, then "Not in the guide": everything no step takes, by file in the order of the tree, each part labelled so. Every line of the diff is in exactly one part: a hunk is cut where the step that takes its changed lines changes, the unchanged lines between two parts split between them; expanding a part shows unchanged lines of the file but never another part's. A part has the "Viewed" of a file: it marks the part's changed lines (the same marks as a hunk's "Viewed"), so a file whose parts are all viewed is viewed among the files as well. The sidebar lists the steps instead of the tree. Comments work as among the files, with the same threads; a thread on a file as a whole is shown with the file's first part. The whole change of an incremental round has no guide view
- progress: the number of steps is not known before the guide is saved, so the page tells the stage instead of a count, from what it sees (`useGuideProgress` in ui/progress.ts): the guide being written (none saved since `guideAskedAt`, which `mex start` records whenever it asks for one, so a guide rewritten by `/mex rerun guide` counts from then), then the agent's remarks coming (`3 remarks`: threads it opened since), then done once the agent saves an aspect or enters its `mex wait` loop. A spinner with the stage stands next to "Code" in the top bar on every page, and on the "Guide" button, with the stage in their titles; the browser tab's title has it too (`[guide · 2/6]`). An agent that stopped without saving a guide leaves "Guide" disabled, saying so

Diff viewer (Code page and embedded snippets share it):
- collapse diffs for lock files, binaries
- unified plus split toggle (`/code?mode=split`), with Shiki highlighting
- GitHub-style expand (up/down by 20 lines, all) around hunks on the Code page and around embedded snippets; a snippet expands into the rest of the file's diff. Unchanged lines come from the working tree or HEAD, used only if they match the diff; otherwise expanding stops at the hunk edges
- embedded snippets show only the referenced hunks and link to the same place on the Code page
- comment thread can be started on any line
- "Viewed" checkbox in every hunk header, the same mark as a file's "Viewed" for one hunk: marks the changed lines the hunk shows, with a green bar on the left edge; nothing collapses. The marks are per line and shared, so a hunk viewed in a snippet is already marked on the Code page (half-checked there when the snippet showed only part of it) and in every other snippet of the same lines. A file whose every changed line is viewed is viewed, the same as one marked so itself: it counts in the progress and the tree and is collapsed when the Code page is opened; a file whose last hunk is ticked on the Code page stays open (the celebration stays with ticking the last file's "Viewed"). Unticking "Viewed" on a file takes the marks off its lines

Code page:
- a file tree on the left (directories first, single-child directories joined), resizable and collapsible; the diffs follow the tree's order. It highlights the file being read, shows status, `+/-` and comment threads per file, and filters by path or hides viewed files
- "Viewed" checkbox per file (and per directory in the tree) with a progress counter; a viewed file collapses. Marking the last one shows a short celebration with "Finish review"
- keyboard: `j`/`k` next/previous change (a run of changed lines, highlighted on the left edge), `n`/`p` file, `u` next unviewed file, `v` viewed and on to the next file, `x` collapse, `]`/`[` comment threads (also the toolbar's "comment N of M" arrows, beside "change N of M", in the files and in the guide alike), `c` comment on the current change, `/` filter, `b` tree, `s` unified/split, `g` files/guide, `h` hide/show comments, `?` help; in the guide view the keys that act on a file act on a part of one
- "Hide all comments" (the toolbar's last button, `h`), as on GitHub and GitLab: every thread of the diff, the agent's and the reviewer's, folds to the avatar of whoever started it (the agent's violet with a sparkle, the reviewer's grey), in the gutter of the thread's last line, one per thread; a file's threads as a whole fold into a row under its header. A click on an avatar opens that thread, a click on its head folds it back, the button again opens them all. A comment written meanwhile stays open. Works in both views, and the choice is kept in the browser (`localStorage`, per origin: a new server port starts with the comments shown)

Comments:
- github-like threads; anchored to a line or a range of lines of the diff (click a line number; drag along the numbers or shift+click for a range), to a whole file (the file header's "Comment on file"), to a selected piece of aspect text, or to a logged decision on the Decisions page: a selected piece of its text, or the decision as a whole ("Discuss" in the expanded decision)
- a new comment or a reply in a thread is answered by the streaming answerer (see the loop below), the answer shows up in the thread while it is being written; without the answerer it is forwarded to the agent and the answer is appended whole
- a thread in which the reviewer asks for changes to the code notes them (`changes` of the thread, numbered from 1): whoever answers ends the answer with a line `@change: <what to change>` for each new one, and these lines are kept out of the thread's text (`@change 2: <…>` rewords the thread's change 2, `@change 2: none` takes it back). The thread shows its requested changes, and the "Finish review" dialog starts the final review note with them, one line per change, for the reviewer to edit
- the agent can start a thread on lines or a file of the diff itself (`mex comment`, see "Guide"): its first message is the agent's, and its head shows the agent's avatar
- threads are numbered 1, 2, 3 in each round, their messages on a count of their own (`nextId` in `threads.json`; in a file from before the two shared it)
- saved per round in `threads.json`; reopening a round shows its discussion, and questions left without an answer are handed to the agent again. `mex threads [--round NN]` prints them as markdown (to hand to whoever works on them)
- only the latest round takes comments; earlier rounds are read-only

Rounds in the UI:
- a round picker in the top bar when there is more than one; `?round=NN` in the URL, none means the latest
- an incremental round says what it is reviewed against; its Code page toggles between the changes since the previous round and the whole change (`?diff=full`, no comments there)

Agent ↔ UI loop (agent-agnostic, CLI-based):
- `mex start "<subject>" --target <name> --base <rev> --head <rev|WORKTREE>` (or `git diff ... | mex start "<subject>"`) - creates the next round of the target (see "Rounds"), copies the prompt into it, prints the kind of round and the list of aspects to generate. `mex start --reuse` works on the latest round of the current target: keeps `diff.patch` and the subject, refreshes `aspects.md` and keeps generated aspects for overwrite (dropping files the prompt no longer defines); `--reuse --clear` removes them. `/mex rerun <aspect>` uses the former, `/mex rerun` the latter. `--guide` (with a new round, `--reuse`, or the same diff again) asks for a reading guide: `mex guide` saves it, `mex comment` opens the agent's threads on the code
- the agent runs `mex start` with `--serve` (`mex start ... --serve --agent <claude|codex>`), which after making the round does what `mex serve` does: starts the server in the background and opens the browser. One command, because every command of its own costs the agent a model turn, seconds the reviewer spends waiting for the browser; for the same reason `--base MAIN` (`main`, or `master` without it) saves the agent a look at the branches. Then it saves the aspects one by one with `mex aspect NN`, which writes `aspects/NN-slug.md`
- after the last aspect the agent runs `mex wait` in a loop
- `mex wait` blocks until the UI emits an event and prints it as JSON to stdout:
  - `{type: "comment", id, anchor, text, history}` where `id` is the thread, `anchor` is `{kind: "line", file, side, line, startSide?, startLine?}` (a range when `startLine` is set), `{kind: "file", file}`, `{kind: "text", aspect, quote}` or `{kind: "decision", decision, question, quote?}` (a logged decision by its id, with its question; as a whole when there is no `quote`) and `history` the earlier messages of the thread - agent answers with `mex answer <id> "<text>"` (or text on stdin), then calls `mex wait` again
  - `{type: "finished", note?}` - loop ends, agent runs `mex stop`; `note` is the final review note the user wrote in the "Finish review" dialog (saved in `threads.json`, included in `mex threads` and the next round's `previous.md`). The note is the list of changes to make: `changes` holds what the threads asked for, and one that the note leaves out (the reviewer deleted its line) is not made without the user's confirmation - the agent warns about it in its last message; the changes the note does ask for the agent makes right away, in the same turn, without asking, and `mex threads` and `previous.md` say the same above the threads
- `mex serve --agent <claude|codex>` (what the skills run): comments do not go to `mex wait` but to the streaming answerer, a headless read-only session of that agent the server runs itself (`claude -p` with stream-json, `codex app-server`). It is started with the server, so code can be commented on while the aspects are still being written, and again (when aspects were written since) at the agent's first `mex wait` or on a comment; it gets the round (diff, aspects, `previous.md`, the decision log) as its first message and every comment as the next one (a comment on a decision with that decision in full); its reply is the answer. What it has written so far reaches the UI as `draft` events; until it writes, they carry what it is doing ("Reading src/a.ts", from its tool calls), which the waiting thread shows instead of "Agent is thinking". A session is replaced by a new one when the round it was given has changed (an aspect was added, a new round). `MEX_ANSWER_MODEL` sets its model, the default is the agent's own. When the session cannot be started or fails on a comment (also: nothing written for 5 minutes, an empty reply), that comment goes to `mex wait` as before, its thread says why the answer is not streamed, and the next comment gets a new session. After three failures in a row the answerer gives up: all comments go to `mex wait` and the top bar says "answers are not streamed" with the reason. The session's stderr and every failure are also in `mex-answerer-<pid>.log` in the temp directory
- `mex wait` returns periodically with `{type: "timeout"}` so it fits shell command time limits; agent just calls it again
- while the review is open the terminal is busy: user talks to the agent through the UI until "Finish review" is pressed
- the server tells what the agent is doing from what it can observe (the agent reports nothing while it writes): its `mex wait` calls, its process (`mex serve --agent` finds the `claude`/`codex` process among its ancestors and passes the pid to the server; a `mex serve` on a running server re-registers it) and the files it writes. The UI shows "agent working", "agent connected" (in the `mex wait` loop), "agent stopped" (its process has exited) or "agent away" (it left the `mex wait` loop, or nothing was written for 10 minutes - an interrupted session, most likely). When the agent stopped with aspects still missing, the spinner goes and the main page says how many were not written. A thread waiting for an answer says whether anybody answers. After "Finish review" the server closes itself when nobody is there to run `mex stop`: at once when the agent's process has exited, else when no `mex wait` has taken the `finished` event for 5 minutes. The finished banner says only what is known: the agent took the event, it has not yet, or the server is closed

Skill commands:
- `/mex <what to review>` - full run; a later run on the same target reviews what changed since the previous round
- `/mex <what to review> full` - review the whole change again; `fresh` - forget earlier rounds
- `/mex <what to review> diff-only` - no aspects: only the code diff, open on the Code page, with comments answered as usual. Only the word `diff-only`, anywhere in the request, turns the mode on; `diff` by itself does not
- `/mex <what to review> guide` - also a reading guide of the diff and the agent's remarks on the code (see "Guide"); goes with `diff-only` too, and `/mex rerun guide` writes only the guide again (`mex start --reuse --diff-only --guide`)
- `/mex rerun` - regenerate all aspects for the stored diff with the current `aspects.md`
- `/mex rerun <aspect>` - regenerate one aspect (matched by its number or a part of the question)
- `/mex:customize` - `mex customize` copies the built-in `aspects.md`, `aspects-followup.md` and `guide.md` to the project's `.mex/` (skipping existing ones), so the prompt can be edited per project and tried with `/mex rerun`

Setup (the plugin is loaded in place from the checkout, so edits apply on the next run):
- `pnpm install && pnpm run build` in the checkout (`dist/` is not committed); working on mex needs Node 22.6+, since the dev server and the unit tests run the TypeScript sources with `--experimental-strip-types`, while the built plugin runs on Node 20+ (CI checks that)
- `claude --plugin-dir /path/to/mex` in the project to review, then `/mex uncommitted changes`
- after changing the UI or the CLI: `pnpm run build` again; changing `SKILL.md` or `aspects.md` needs nothing
- Codex has no `--plugin-dir`, and an installed plugin is a copy: `pnpm run codex:install` builds and (re)installs the plugin from the checkout, run it after every change and start a new Codex session; `pnpm run codex:uninstall` removes it and the local marketplace

Codex packaging: `.codex-plugin/plugin.json` points at `codex/skills/`, Codex versions of the two skills (Codex has no `${CLAUDE_PLUGIN_ROOT}`, `$ARGUMENTS` or `allowed-tools`; the skill finds `exe/mex` relative to its own directory, and `agents/openai.yaml` turns off implicit invocation). A change to `skills/*/SKILL.md` has to be repeated in `codex/skills/*/SKILL.md`. Codex's sandbox blocks binding and connecting to localhost, so the Codex skill runs every `mex` command with escalated permissions.

Distribution (see README.md, "Install"):
- `.github/workflows/plugin.yml` runs on every push to `main`: typecheck, tests, build, then publishes the built plugin (`dist/cli.js` has its dependencies bundled in, so there is no `node_modules`) as a single force-pushed commit to the `plugin` branch
- the Claude Code marketplace is on `main`: `.claude-plugin/marketplace.json` lists the plugins with sources that point at the `plugin` branch (`github` for mex, `git-subdir` for mex-breadcrumbs, both with `ref: plugin`), users add it with `claude plugin marketplace add evilmartians/martian-explainer`; the workflow leaves that file out of the `plugin` branch
- for Codex the `plugin` branch is still the marketplace: `.agents/plugins/marketplace.json` lists the plugin at `./`, `codex plugin marketplace add evilmartians/martian-explainer --ref plugin`
- each build stamps the version in both `plugin.json` files as `<version>-<commit>`, because installed copies are refreshed only when the version changes

Dev loop without an agent:
- `fixtures/<name>/` - saved target directories (rounds with a real `diff.patch` plus the generated aspects); `fixtures/sample` has a full round with comments and an incremental round that answers them, `fixtures/images` a diff of images (`mex serve --review fixtures/images`), `fixtures/guide` a diff-only round with its guide
- `pnpm run dev` - serves `fixtures/sample` with the Vite dev server (hot reload) on top of a `mex serve` process on port 3719
- `mex serve --review <dir> --no-open` serves any target directory with the built UI
- `pnpm test` - unit tests for the diff parser, `@diff` resolution and the aspect file format
- a real `.mex/reviews/<target>/` from any project can be copied into `fixtures/` to become a test case

Design:
- neutral GitHub-like look
- light theme only (no dark mode for now)
- no branding

Not in this prototype (was in prototype 1 or came up while scoping):
- change requests accumulated during the review and handed to the agent at the end
- change classification (bugfix / feature / refactoring) picking different aspect sets - if needed later it is just several `aspects.md` files
