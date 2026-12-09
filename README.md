# Martian Explainer

<img align="right" width="96" height="96" alt="Martian Explainer logo" src="src/ui/logo.svg">

> **Review agent decisions instead of code.**

A Claude/Codex plugin by [Evil Martians](https://evilmartians.com/) for reviewing agent decisions and high-level questions that are hard to control with a harness, like:

- Did the agent fix the **root cause** of the issue **or just the symptom**?
- Did some harness **rule cause more problems** than it solved in this particular task?
- What questions did the agent run into while implementing the feature in practice? What **decisions did it silently make** that may be risky?
- Where are the changes with a wide blast radius?
- What **compromises and questionable decisions** did the agent make?
- Review **data and API** changes separately.
- _Optionally_, it is just a nice UX for reading agent changes and finding **hidden side effects** the agent did not notice.

<img src="docs/ui.jpg" alt="Martian Explainer review UI: design and UI">

<img src="docs/compromises.jpg" alt="Martian Explainer review UI: compromises">

It is a professional tool for improving software quality on top of other agentic tooling, optimized to **save time** without sacrificing project understanding or feature delivery.

---

<img src="https://cdn.evilmartians.com/badges/logo-no-label.svg" alt="" width="22" height="16" /> Martian Explainer is built by <b><a href="https://evilmartians.com/">Evil Martians</a></b>, an American design and engineering consultancy for startups. Evil Martians do FDE for Decagon, help bolt.new scale, and run LLM benchmarks for the Rails Foundation.

---

## How to Use This Tool

_Right now, the tool supports only local development. We plan to fix this soon._

1. Generate changes using Codex or Claude.
2. Run `/mex` or `$mex:mex` in the agent session _that wrote the code_.
3. The review opens automatically in your browser.
4. Review the agent’s decisions and doubts. Ask for changes.
5. Press `Finish review`. The agent will fix everything you found.
6. Run `/mex` again for a quick review round to check that everything was fixed.
7. Optionally, review the code for hidden side effects by asking the agent to explain any line.
8. Create a PR.

<img src="docs/tasks.jpg" alt="Martian Explainer review UI: comments and tasks">

You can also use this tool to review other people’s PRs locally (for now).

## Motivation

You will like this tool if you agree that:

1. **AI is the most useful tool.** Human time and attention are incredibly valuable, so we optimize for using them wisely.
2. **Outcomes** over output.
3. **Better work** over easier work.
4. Without review, we just get the same output as everyone else.

See [the full manifesto](https://www.slopmanifesto.com/).

## Usage

### Install

Claude:

```sh
claude plugin install mex --marketplace evilmartians/martian-explainer
```

Codex:

```sh
codex plugin marketplace add evilmartians/martian-explainer --ref plugin
codex plugin add mex@mex
```

You can enable the `Decisions` tab by enabling the decision-collection skill. Install it only locally and it will cost a small amount of context.

```sh
claude plugin install mex-breadcrumbs@mex --scope local
```

Subagents started with the Agent tool log their decisions too, into the checkout they work in: with `isolation: "worktree"` that is the worktree's own `.mex/breadcrumbs/`, under the branch checked out there. Read-only agents (Explore, Plan and the like) are not asked to.

<img src="docs/decisions.jpg" alt="Martian Explainer review UI: decisions">

### Dev Containers

Dev Containers in VS Code just work. Other IDEs may need:

```json
  "containerEnv": { "MEX_HOST": "0.0.0.0", "MEX_PORT": "3719" },
  "appPort": [3719]
```

### Update

Claude Code:

```
claude plugin update mex@mex
```

Codex:

```
codex plugin marketplace upgrade mex
codex plugin add mex@mex
```

If you use the breadcrumbs plugin, update it too:

```
claude plugin update mex-breadcrumbs@mex --scope local
```

### Commands

In Codex, replace `/` with `$`.

Running `/mex` again on something that was reviewed before starts a new round: only the changes since the previous round, explained by the follow-up prompt.

- `/mex uncommitted changes`, `/mex this branch`, `/mex PR 12`, `/mex last 3 commits` (`[what]` below): review changes made by another session or agent.
- `/mex:customize` copies the built-in prompts into the project as `.mex/aspects.md`, `.mex/aspects-followup.md` and `.mex/guide.md`, which then override them for every run in that project. Existing files are left alone.
- `/mex rerun [aspect]` regenerates all aspects (or one) for the same diff with the current `aspects.md`, without collecting the diff again.
- `/mex [what] full` reviews the whole change; `/mex [what] fresh` forgets the earlier rounds.
- `/mex [what] diff-only` skips the explanation, if you just want our diff tool.
- `/mex [what] guide` adds a reading guide: the Code page can show the diff in the order to read it, step by step, with the agent's own remarks on the code where you should stop. Goes with `diff-only` too.

## License

[MIT](LICENSE)
