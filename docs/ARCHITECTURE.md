# Aspects

An aspect is a question about the change plus the agent's answer to it. Aspects are defined in `aspects.md`:

- the text before the first `##` heading is the preamble - instructions common to all aspects (tone, length, what to avoid)
- each `##` heading is one aspect; the heading is the question shown in the UI, the body under it is extra instructions for that aspect (may be empty)
- order of headings is the order in the UI

The file ships with the skill (`skills/mex/aspects.md`), together with `aspects-followup.md` for follow-up rounds. A project can override them with its own `.mex/aspects.md` and `.mex/aspects-followup.md`: `/mex:customize` copies the built-in files there to start from. Edit it, then `/mex rerun` (or `/mex rerun <aspect>`) to see the result on the last review.

The initial aspects:

```
1. Explain on high level.
2. Explain data changes
3. Explain UI changes and how to see them.
4. Explain architecture and API changes.
5. Point out changes with a wide blast radius
6. Explain compromises and questionable decisions
7. Which decision could we revisit to make this change much simpler?
```

For every aspect the agent writes one markdown file with two parts:

- summary - 1-2 paragraphs, shown on the main page
- details - a broader explanation that reads as prose, with diffs of the related code embedded where they help

A `---` line separates the two. The agent saves every aspect through `mex aspect`, which refuses text that breaks this format and tells the agent what to fix, so a forgotten separator never spills the details onto the main page. An aspect that has nothing to show for a change is written as its heading alone, and the UI leaves it out.

Diffs are not pasted into the text. The agent references them and the server renders them from the stored diff:

```
@diff src/api/users.ts:40-72
```

Line numbers refer to the new version of the file (the old one for deleted files); the range is optional. The server renders the hunks overlapping the range with the same diff component as the Code page, so line comments work the same way everywhere and each snippet links to its place in the full diff. A hunk read there can be ticked as "Viewed": its changed lines are then marked on the Code page too, so they are not read twice, and a file with every hunk ticked counts as viewed. Screenshots and videos work the same way: when the project lets the agent run it and capture the screen (a dev server plus a browser tool, Storybook, a simulator), the UI aspect shows the change with `![caption](media/name.png)`, the file saved next to the review. See MVP.md for the exact file format.

# Guide

Reading a diff file by file puts the code in the order of the tree, which is rarely the order it makes sense in. With `guide` in the request (`/mex this branch guide`, with `diff-only` or without), the agent also writes a reading guide: the diff in steps, from the contract (types, interfaces) down the main path, then error handling, then the wiring, each step a title and a sentence on why it comes now. The prompt is `guide.md`, next to `aspects.md` and overridden the same way.

```
## Filters get a scope
A filter now belongs to a feed, a category, an account or all feeds: everything below takes a `FilterScope`.
@diff core/filter.ts:11-21
```

A step names its part of the diff with `@diff` lines (`path:old:from-to` for lines that were only deleted), and one file may come up in several steps. `mex guide` saves the guide only when every reference takes changed lines of the round's diff and none overlaps another, and lists what the guide leaves out. The agent also leaves its own remarks on the code where the reviewer should stop (`mex comment path:from-to`): threads like the reviewer's, which the reviewer can answer.

# UI

A navigation bar on top switches between three pages:

- Main - the list of aspects: the question followed by its summary. Each aspect is clickable and opens its details page.
- Code - GitHub-like diff of all the changes, with a collapsible file tree on the left. Files can be marked as viewed (the tree shows how many are left), and the keyboard moves through it: `j`/`k` from change to change, `n`/`p` file to file, `v` marks the file viewed and goes on to the next one, `c` comments on the current change, `?` lists the rest. With a guide, "Files | Guide" shows the same diff in the guide's order: step by step, then whatever the guide leaves out, every changed line once in both views, with "Viewed" per part. "Hide all comments" folds every thread to its author's avatar beside its line. A changed image is shown before and after: side by side, with a swipe line, or as an onion skin. The server reads both versions from the project's git objects by the ids in the diff, so nothing is shown for a diff whose objects were never fetched.

- Decisions (alpha, Claude Code only) - the technical decisions behind the change, logged on the reviewed branch (see "Breadcrumbs" below). The link shows up only once there are some, so projects that do not log decisions see no trace of it. Each is a collapsed block with the question on top; expanding it shows the decision, why, the options not taken, the files it shaped (linked to the Code page when they are in the diff) and details such as an approved plan. A filter narrows the list to one source: the agent's own calls, discussed, asked, approved plans. A decision can be discussed like the rest of the review: select any piece of it, or expand it and press "Discuss" for the decision as a whole. The page updates as the agent logs more.

Aspect details page - the details part of the aspect rendered as prose with the referenced diffs inline. Back link to Main.

Comments - GitHub-like comment threads, available on any piece of text of an aspect (select text, comment), on any line of a diff (on the Code page and in embedded snippets) and on the logged decisions. A comment is answered by a separate read-only session of the agent that the server runs, so the answer appears in the thread as it is written, and the thread can continue. If that session cannot run, the agent in the terminal answers instead.

# Breadcrumbs: the decisions behind a change

> [!WARNING]
> Install mex-breadcrumbs only per project (`--scope project` or `--scope local`). Installed for your user, it runs in every project and every Claude Code session: it adds instructions to each session and writes logs into every repository, which is untested.

Alpha, Claude Code only. While an agent implements something it settles questions: some the user answers (in a planning session, in discussion, by picking an option), many it answers itself with a sensible default. A separate plugin, `mex-breadcrumbs`, logs them so the review can check the decisions, not only the code; the Decisions page shows them. Enable it in the project:

```
claude plugin install mex-breadcrumbs@mex --scope project   # for everyone on the project
claude plugin install mex-breadcrumbs@mex --scope local     # only you
```

The agent logs the decisions only it knows about with a shell command, so Claude Code may ask for permission each time.

# Iterating on prompts and UI

The whole point of the second prototype is to make this loop fast:

- Prompts: edit `aspects.md` or `aspects-followup.md` (the built-in ones, or a project's own copies made by `/mex:customize`), run `/mex rerun` (or `/mex rerun <aspect>`), look at the result. The same for `guide.md` with `/mex rerun guide`.
- Output: every aspect is a markdown file in the review directory. Edit it by hand and the browser updates - useful to check how something would look before touching the prompt. A file that breaks the format is shown with what is wrong with it instead of its summary.
- UI: the repo ships a fixture review (a saved real review directory), and the UI dev server runs against it with hot reload, no agent involved. Any real review directory can be copied into fixtures.
- Different projects: the plugin is loaded in place from the local checkout (`claude --plugin-dir`), so edits to the skill and `aspects.md` apply on the next `/mex` run in any project; UI and CLI changes need `pnpm run build` first. See MVP.md, "Setup".
- Breadcrumbs plugin: `pnpm run build` also bundles it into `plugins/breadcrumbs/dist/breadcrumbs.js`; load it next to mex with `claude --plugin-dir <mex> --plugin-dir <mex>/plugins/breadcrumbs`. Hooks and the bundle are read at session start: rebuild, then restart or `/reload-plugins`.
