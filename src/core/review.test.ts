import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, utimes, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { git } from "./git.ts";
import { currentTarget, listRounds, loadReview, loadRound, startReview } from "./review.ts";
import { THREADS_FILE } from "./threads.ts";

async function project() {
  const dir = await mkdtemp(path.join(tmpdir(), "mex-"));
  await git(dir, ["init", "-q", "-b", "main"]);
  await git(dir, ["config", "user.email", "t@example.com"]);
  await git(dir, ["config", "user.name", "t"]);
  await writeFile(path.join(dir, "a.txt"), "one\ntwo\nthree\n");
  await git(dir, ["add", "."]);
  await git(dir, ["commit", "-q", "-m", "init"]);
  await writeFile(path.join(dir, "full.md"), "## One\n## Two\n");
  await writeFile(path.join(dir, "followup.md"), "## Addressed\n");
  await git(dir, ["add", "."]);
  await git(dir, ["commit", "-q", "-m", "prompts"]);
  const opts = { projectDir: dir, subject: "uncommitted changes", target: "uncommitted", base: "HEAD", head: "WORKTREE", aspectsFile: path.join(dir, "full.md"), followupFile: path.join(dir, "followup.md") };
  return { dir, opts };
}

test("rounds: full, then incremental since the previous snapshot, unchanged reopens, --full and --fresh", async () => {
  const { dir, opts } = await project();
  await writeFile(path.join(dir, "a.txt"), "one\nTWO\nthree\n");

  const r1 = await startReview(opts);
  assert.equal(r1.round.id, "01");
  assert.equal(r1.round.kind, "full");
  assert.deepEqual(r1.aspects.map((a) => a.file), ["01-one.md", "02-two.md"]);
  assert.equal(currentTarget(dir), path.dirname(r1.dir));
  await writeFile(path.join(r1.dir, "aspects", "01-one.md"), "# One\n\nThe summary.\n\n---\n\ndetails\n");
  const thread = { id: 1, anchor: { kind: "line", file: "a.txt", side: "new", line: 2 }, messages: [{ id: 2, author: "user", text: "shout less", html: "", createdAt: "" }] };
  await writeFile(path.join(r1.dir, THREADS_FILE), JSON.stringify({ nextId: 3, threads: [thread] }));

  assert.equal((await startReview(opts)).unchanged, true, "same change again reopens round 01");

  await writeFile(path.join(dir, "a.txt"), "one\nTwo\nthree\nfour\n");
  const r2 = await startReview(opts);
  assert.equal(r2.round.id, "02");
  assert.equal(r2.round.kind, "incremental");
  assert.equal(r2.round.since, "01");
  assert.deepEqual(r2.aspects.map((a) => a.file), ["01-addressed.md"]);
  const inc = await readFile(path.join(r2.dir, "diff.patch"), "utf8");
  assert.match(inc, /^-TWO$/m, "the incremental diff starts from round 01's snapshot");
  assert.doesNotMatch(inc, /^-two$/m);
  assert.match(await readFile(path.join(r2.dir, "full.patch"), "utf8"), /^-two$/m);
  const previous = await readFile(path.join(r2.dir, "previous.md"), "utf8");
  assert.match(previous, /Thread 01\/1 · a\.txt:2/);
  assert.match(previous, /shout less/);
  assert.match(previous, /The summary\./);

  await writeFile(path.join(r2.dir, "aspects", "01-addressed.md"), "# Addressed\n\n![shot](media/a.png)\n\n---\n");
  const review = await loadReview(path.dirname(r2.dir), "02", { full: true });
  assert.match(review.aspects[0].summaryHtml, /src="\/api\/media\/02\/a\.png"/, "media are served per round");
  assert.deepEqual(review.rounds.map((r) => r.id), ["01", "02"]);
  assert.equal(review.fullDiff?.length, 1);
  const { newVersions } = await loadRound(path.dirname(r2.dir), "02", { full: true });
  const a = ["one", "Two", "three", "four"];
  assert.deepEqual([newVersions.diff.get("a.txt"), newVersions.fullDiff.get("a.txt")], [a, a], "the new versions read for both diffs");
  await writeFile(path.join(r1.dir, "aspects", "02-two.md"), "# Two\n\n[See](#why)\n\n---\n\n## Why\n");
  assert.match((await loadReview(path.dirname(r1.dir), "01", {})).aspects[1].summaryHtml, /href="\/aspects\/02-two\?round=01#why"/, "a past round keeps its round in #links");
  await writeFile(path.join(r1.dir, "aspects", "02-two.md"), "# Two\n");
  const skipped = await loadReview(path.dirname(r1.dir), "01", {});
  assert.deepEqual([skipped.aspects.map((a) => a.id), skipped.pending], [["01-one"], []], "an aspect with only its heading is written but not shown");
  assert.match((await loadReview(path.dirname(r2.dir), "02", {})).aspects[0].summaryHtml, /src="\/api\/media\/02\/a\.png"/);

  const r3 = await startReview({ ...opts, full: true });
  assert.equal(r3.round.kind, "full");
  assert.equal(r3.round.id, "03");

  const r4 = await startReview({ ...opts, fresh: true });
  assert.equal(r4.round.id, "01");
  assert.deepEqual(listRounds(path.dirname(r4.dir)), ["01"]);
  assert.equal((await git(dir, ["for-each-ref", "refs/mex/uncommitted/"])).trim().split("\n").length, 1);
});

test("a diff on stdin always gives a full round", async () => {
  const { dir, opts } = await project();
  const stdin = { ...opts, base: undefined, head: undefined, subject: "staged changes", target: undefined };
  const r1 = await startReview({ ...stdin, patch: "diff --git a/x b/x\n" });
  assert.equal(path.basename(path.dirname(r1.dir)), "staged-changes");
  const r2 = await startReview({ ...stdin, patch: "diff --git a/y b/y\n" });
  assert.equal(r2.round.kind, "full");
  assert.equal(r2.round.id, "02");
  assert.equal(existsSync(path.join(dir, ".mex", "reviews", "staged-changes", "02", "full.patch")), false);
});

test("reuse and clear manage the generated aspects and media of the latest round", async () => {
  const { dir, opts } = await project();
  await writeFile(path.join(dir, "a.txt"), "changed\n");
  const { dir: round } = await startReview(opts);
  await writeFile(path.join(round, "aspects", "01-one.md"), "# One\n");
  await writeFile(path.join(round, "aspects", "02-two.md"), "# Two\n");
  await writeFile(path.join(round, "media", "shot.png"), "");

  // reuse keeps generated aspects, drops the ones the prompt no longer defines
  await writeFile(opts.aspectsFile, "## One\n## Three\n");
  await startReview({ ...opts, reuse: true });
  assert.deepEqual(await readdir(path.join(round, "aspects")), ["01-one.md"]);
  assert.deepEqual(await readdir(path.join(round, "media")), ["shot.png"]);

  await startReview({ ...opts, reuse: true, clear: true });
  assert.deepEqual(await readdir(path.join(round, "aspects")), []);
  assert.deepEqual(await readdir(path.join(round, "media")), []);

  await assert.rejects(startReview({ ...opts, projectDir: await mkdtemp(path.join(tmpdir(), "mex-")), reuse: true }), /Nothing to reuse/);
});

test("a round's source/ snapshot gives the full files, as for the fixture review", async () => {
  const fixture = path.resolve(import.meta.dirname, "../../fixtures/sample");
  for (const round of listRounds(fixture)) {
    const review = await loadReview(fixture, round, { full: true });
    for (const f of [...review.diff, ...(review.fullDiff ?? [])]) {
      if (f.status === "deleted") continue;
      assert.ok(f.lineCount, `round ${round}: ${f.path} has no source`);
    }
  }
});

test("the working tree snapshot includes untracked files, but not ignored ones, and leaves the index alone", async () => {
  const { dir, opts } = await project();
  await writeFile(path.join(dir, ".gitignore"), "ignored.txt\n");
  await git(dir, ["add", "."]);
  await git(dir, ["commit", "-q", "-m", "ignore"]);
  await writeFile(path.join(dir, "new.txt"), "brand new\n");
  await writeFile(path.join(dir, "ignored.txt"), "secret\n");
  const status = await git(dir, ["status", "--porcelain"]);

  const r1 = await startReview(opts);
  const patch = await readFile(path.join(r1.dir, "diff.patch"), "utf8");
  assert.match(patch, /^\+\+\+ b\/new\.txt$/m, "a change that is only an untracked file is still a change");
  assert.match(patch, /^\+brand new$/m);
  assert.doesNotMatch(patch, /ignored\.txt|\.mex/);
  assert.equal(await git(dir, ["status", "--porcelain"]), status, "new.txt is still untracked");
  const review = await loadReview(path.dirname(r1.dir), "01");
  assert.equal(review.diff.find((f) => f.path === "new.txt")?.lineCount, 1, "the file is readable from the snapshot");

  await writeFile(path.join(dir, "new.txt"), "brand new\nand more\n");
  const r2 = await startReview(opts);
  assert.equal(r2.round.kind, "incremental");
  const inc = await readFile(path.join(r2.dir, "diff.patch"), "utf8");
  assert.match(inc, /^\+and more$/m);
  assert.doesNotMatch(inc, /^\+brand new$/m, "the untracked file was part of round 01's snapshot");
});

test("the working tree snapshot leaves out mex's reviews when run from a subdirectory", async () => {
  const { dir, opts } = await project();
  const sub = path.join(dir, "packages", "app");
  await mkdir(sub, { recursive: true });
  await writeFile(path.join(dir, "new.txt"), "at the root\n");
  const subOpts = { ...opts, projectDir: sub };

  const r1 = await startReview(subOpts);
  assert.equal(r1.dir, path.join(sub, ".mex", "reviews", "uncommitted", "01"));
  assert.match(await readFile(path.join(r1.dir, "diff.patch"), "utf8"), /^\+at the root$/m, "the snapshot covers the whole repository");
  assert.equal((await startReview(subOpts)).unchanged, true, "round 01's own files are not a change");
});

test("the working tree snapshot leaves out untracked nested repositories", async () => {
  const { dir, opts } = await project();
  await writeFile(path.join(dir, "new.txt"), "brand new\n");
  for (const name of ["empty", "vendor/full"]) {
    const nested = path.join(dir, name);
    await mkdir(nested, { recursive: true });
    await git(nested, ["init", "-q"]);
    await writeFile(path.join(nested, "inner.txt"), "inner\n");
  }
  await git(path.join(dir, "vendor/full"), ["add", "."]);
  await git(path.join(dir, "vendor/full"), ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "inner"]);

  const r1 = await startReview(opts);
  const patch = await readFile(path.join(r1.dir, "diff.patch"), "utf8");
  assert.match(patch, /^\+brand new$/m);
  assert.doesNotMatch(patch, /empty|vendor|Subproject/);
});

test("the working tree snapshot sees an edit that leaves a file's size and timestamp as the index recorded them", async () => {
  const { dir, opts } = await project();
  // Git then tells the edit only by the file being no older than the index, which a copy of the index must not lose.
  const then = new Date("2020-01-01T00:00:00Z");
  const file = path.join(dir, "a.txt");
  await utimes(file, then, then);
  await git(dir, ["update-index", "--refresh"]);
  await utimes(path.join(dir, ".git", "index"), then, then);
  await writeFile(file, "one\nTWO\nthree\n");
  await utimes(file, then, then);

  const r1 = await startReview(opts);
  assert.match(await readFile(path.join(r1.dir, "diff.patch"), "utf8"), /^\+TWO$/m);
});

test("a diff-only round has no aspects to write, and becomes a normal round when they are asked for", async () => {
  const { dir, opts } = await project();
  await writeFile(path.join(dir, "a.txt"), "one\nTWO\nthree\n");

  const r1 = await startReview({ ...opts, diffOnly: true });
  assert.equal(r1.round.diffOnly, true);
  assert.deepEqual(r1.aspects, []);
  assert.equal(existsSync(path.join(r1.dir, "aspects.md")), false);
  const loaded = await loadReview(path.dirname(r1.dir), "01");
  assert.equal(loaded.round.diffOnly, true);
  assert.deepEqual([loaded.declared, loaded.pending.length, loaded.diff.length], [0, 0, 1]);
  await writeFile(path.join(r1.dir, THREADS_FILE), JSON.stringify({ nextId: 1, threads: [] }));

  const again = await startReview({ ...opts, diffOnly: true });
  assert.equal(again.unchanged, true, "the same diff again reopens the round");
  assert.equal(again.round.diffOnly, true);

  const upgraded = await startReview(opts);
  assert.equal(upgraded.round.id, "01", "the same round, now with aspects to write");
  assert.equal(upgraded.unchanged, undefined);
  assert.equal(upgraded.round.diffOnly, undefined);
  assert.deepEqual(upgraded.aspects.map((a) => a.file), ["01-one.md", "02-two.md"]);
  assert.equal(existsSync(path.join(r1.dir, THREADS_FILE)), true, "its discussion stays");

  await writeFile(path.join(dir, "a.txt"), "one\nTwo\nthree\n");
  const r2 = await startReview({ ...opts, diffOnly: true });
  assert.deepEqual([r2.round.id, r2.round.kind, r2.round.diffOnly], ["02", "incremental", true]);
  assert.equal(existsSync(path.join(r2.dir, "aspects.md")), false);

  const reused = await startReview({ ...opts, reuse: true });
  assert.equal(reused.round.diffOnly, undefined, "rerun writes aspects for it");
  assert.deepEqual(reused.aspects.map((a) => a.file), ["01-addressed.md"]);
});

/** A branch `feat` with one commit changing `a.txt`, reviewed against `main`, which is left checked out. */
async function branchProject() {
  const { dir, opts } = await project();
  await writeFile(path.join(dir, "a.txt"), "one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\n");
  await writeFile(path.join(dir, "b.txt"), "b\n");
  await git(dir, ["add", "."]);
  await git(dir, ["commit", "-q", "-m", "more lines"]);
  await git(dir, ["checkout", "-q", "-b", "feat"]);
  await writeFile(path.join(dir, "a.txt"), "one\nTWO\nthree\nfour\nfive\nsix\nseven\neight\n");
  await git(dir, ["commit", "-q", "-am", "work"]);
  await git(dir, ["checkout", "-q", "main"]);
  return { dir, opts: { ...opts, subject: "branch feat vs main", target: "branch-feat", base: "main", head: "feat" } };
}

test("a rebase between rounds: the incremental diff leaves out what came with the new base", async () => {
  const { dir, opts } = await branchProject();
  const r1 = await startReview(opts);

  // Main changes the file of the change (away from its lines) and another file.
  await writeFile(path.join(dir, "a.txt"), "one\ntwo\nthree\nfour\nfive\nsix\nSEVEN\neight\n");
  await writeFile(path.join(dir, "b.txt"), "B\n");
  await git(dir, ["commit", "-q", "-am", "upstream"]);
  await git(dir, ["checkout", "-q", "feat"]);
  await git(dir, ["rebase", "-q", "main"]);
  const same = await startReview(opts);
  assert.equal(same.unchanged, true, "a rebase alone is not a change");
  assert.equal(same.dir, r1.dir);

  await writeFile(path.join(dir, "a.txt"), "one\nTWO\nthree\nFOUR\nfive\nsix\nSEVEN\neight\n");
  await git(dir, ["commit", "-q", "-am", "follow-up"]);
  const r2 = await startReview(opts);
  assert.equal(r2.round.kind, "incremental");
  assert.deepEqual(r2.round.rebased, { conflicts: [] });
  assert.equal(r2.round.baseMoved, undefined);
  const inc = await readFile(path.join(r2.dir, "diff.patch"), "utf8");
  assert.match(inc, /^\+FOUR$/m, "the work of this round");
  assert.doesNotMatch(inc, /^[-+]SEVEN$/m, "not main's edit of the same file");
  assert.doesNotMatch(inc, /b\.txt/, "nor main's other files");
  assert.doesNotMatch(inc, /^[-+]TWO$/m, "nor what round 01 reviewed");
  assert.match(await readFile(path.join(r2.dir, "full.patch"), "utf8"), /^\+TWO$/m);
});

test("a rebase with a conflict: the diff of the conflicted file starts from the conflict", async () => {
  const { dir, opts } = await branchProject();
  await startReview(opts);

  await writeFile(path.join(dir, "a.txt"), "one\nzwei\nthree\nfour\nfive\nsix\nSEVEN\neight\n");
  await git(dir, ["commit", "-q", "-am", "upstream"]);
  await git(dir, ["checkout", "-q", "feat"]);
  await git(dir, ["rebase", "-q", "main"]).catch(() => {});
  await writeFile(path.join(dir, "a.txt"), "one\nZWEI\nthree\nfour\nfive\nsix\nSEVEN\neight\n");
  await git(dir, ["add", "a.txt"]);
  await git(dir, ["rebase", "--continue"], { GIT_EDITOR: "true" });

  const r2 = await startReview(opts);
  assert.deepEqual(r2.round.rebased, { conflicts: ["a.txt"] });
  const inc = await readFile(path.join(r2.dir, "diff.patch"), "utf8");
  assert.match(inc, /^-<<<<<<< round 01\n-TWO\n-=======\n-zwei\n->>>>>>> new base\n\+ZWEI$/m, "both sides of the conflict, then its resolution");
  assert.doesNotMatch(inc, /^[-+]SEVEN$/m);
  const review = await loadReview(path.dirname(r2.dir), "02");
  assert.deepEqual(review.round.rebased, { conflicts: ["a.txt"] });
  assert.equal(review.diff[0].lineCount, 8, "the new version is still read from the round's head");
});

test("a conflict in a file the base renamed: its markers are relabelled too", async () => {
  const { dir, opts } = await branchProject();
  await startReview(opts);

  await git(dir, ["mv", "a.txt", "c.txt"]);
  await writeFile(path.join(dir, "c.txt"), "one\nzwei\nthree\nfour\nfive\nsix\nseven\neight\n");
  await git(dir, ["commit", "-q", "-am", "upstream"]);
  await git(dir, ["checkout", "-q", "feat"]);
  await git(dir, ["rebase", "-q", "main"]).catch(() => {});
  await writeFile(path.join(dir, "c.txt"), "one\nZWEI\nthree\nfour\nfive\nsix\nseven\neight\n");
  await git(dir, ["add", "c.txt"]);
  await git(dir, ["rebase", "--continue"], { GIT_EDITOR: "true" });

  const r2 = await startReview(opts);
  assert.deepEqual(r2.round.rebased, { conflicts: ["c.txt"] });
  const inc = await readFile(path.join(r2.dir, "diff.patch"), "utf8");
  assert.match(inc, /^-<<<<<<< round 01:a\.txt\n-TWO\n-=======\n-zwei\n->>>>>>> new base:c\.txt\n\+ZWEI$/m);
});

test("a moved base git cannot carry the previous round over to: the round reviews the whole change", async () => {
  const { dir, opts } = await branchProject();
  const r1 = await startReview(opts);
  // Git fails here on a snapshot that does not exist; an old git fails the same way on `merge-tree --merge-base`.
  const metaFile = path.join(r1.dir, "review.json");
  await writeFile(metaFile, JSON.stringify({ ...JSON.parse(await readFile(metaFile, "utf8")), head: "0".repeat(39) + "1" }));

  await writeFile(path.join(dir, "a.txt"), "one\ntwo\nthree\nfour\nfive\nsix\nSEVEN\neight\n");
  await git(dir, ["commit", "-q", "-am", "upstream"]);
  await git(dir, ["checkout", "-q", "feat"]);
  await git(dir, ["rebase", "-q", "main"]);

  const r2 = await startReview(opts);
  assert.equal(r2.round.kind, "full");
  assert.equal(r2.baseNotCarriedOver, true);
  assert.equal(r2.round.baseMoved, undefined);
  const patch = await readFile(path.join(r2.dir, "diff.patch"), "utf8");
  assert.match(patch, /^\+TWO$/m);
  assert.doesNotMatch(patch, /^[-+]SEVEN$/m);
});

test("a rebase onto a base that took in the first commit of the change is not a conflict", async () => {
  const { dir, opts } = await branchProject();
  await git(dir, ["checkout", "-q", "feat"]);
  await writeFile(path.join(dir, "a.txt"), "one\nDOS\nthree\nfour\nfive\nsix\nseven\neight\n");
  await git(dir, ["commit", "-q", "-am", "more work on the same line"]);
  await git(dir, ["checkout", "-q", "main"]);
  const r1 = await startReview(opts);

  // Main gets what the first commit did (and something else), as after a squash merge of a part of the branch.
  await writeFile(path.join(dir, "a.txt"), "one\nTWO\nthree\nfour\nfive\nsix\nseven\neight\n");
  await writeFile(path.join(dir, "b.txt"), "B\n");
  await git(dir, ["commit", "-q", "-am", "upstream"]);
  await git(dir, ["checkout", "-q", "feat"]);
  await git(dir, ["rebase", "-q", "main"]);

  const same = await startReview(opts);
  assert.equal(same.unchanged, true, "one merge of the whole change would conflict in a.txt");
  assert.equal(same.dir, r1.dir);
});

/** `branchProject` with a second commit on `feat` that edits the line of the first again. */
async function twoCommitProject() {
  const { dir, opts } = await branchProject();
  await git(dir, ["checkout", "-q", "feat"]);
  const first = (await git(dir, ["rev-parse", "HEAD"])).trim();
  await writeFile(path.join(dir, "a.txt"), "one\nDOS\nthree\nfour\nfive\nsix\nseven\neight\n");
  await git(dir, ["commit", "-q", "-am", "more work on the same line"]);
  await git(dir, ["checkout", "-q", "main"]);
  return { dir, opts, first };
}

test("a rebase skips a commit the base has a copy of, even when the base edited its lines afterwards", async () => {
  const { dir, opts } = await branchProject();
  await git(dir, ["checkout", "-q", "feat"]);
  const first = (await git(dir, ["rev-parse", "HEAD"])).trim();
  await writeFile(path.join(dir, "a.txt"), "one\nTWO\nthree\nfour\nfive\nsix\nSEVEN\neight\n");
  await git(dir, ["commit", "-q", "-am", "another line"]);
  await git(dir, ["checkout", "-q", "main"]);
  await startReview(opts);

  await writeFile(path.join(dir, "b.txt"), "B\n");
  await git(dir, ["commit", "-q", "-am", "upstream"]);
  await git(dir, ["cherry-pick", first]);
  await writeFile(path.join(dir, "a.txt"), "one\nZWEI\nthree\nfour\nfive\nsix\nseven\neight\n");
  await git(dir, ["commit", "-q", "-am", "upstream edits the picked line"]);
  await git(dir, ["checkout", "-q", "feat"]);
  await git(dir, ["rebase", "-q", "main"]);

  assert.equal((await startReview(opts)).unchanged, true, "replaying the picked commit would conflict with the base's edit");
});

test("work on a line the base reverted shows up after a rebase", async () => {
  const { dir, opts, first } = await twoCommitProject();
  await git(dir, ["checkout", "-q", "feat"]);
  await writeFile(path.join(dir, "a.txt"), "one\nDOS\nthree\nfour\nfive\nsix\nSEVEN\neight\n");
  await git(dir, ["commit", "-q", "-am", "another line"]);
  const second = (await git(dir, ["rev-parse", "HEAD~1"])).trim();
  await git(dir, ["checkout", "-q", "main"]);
  await startReview(opts);

  // Main takes the first two commits as they are, then reverts them: line 2 is `two` again.
  await git(dir, ["merge", "-q", "--ff-only", second]);
  await git(dir, ["revert", "--no-edit", second, first]);
  await git(dir, ["checkout", "-q", "feat"]);
  await git(dir, ["rebase", "-q", "main"]);
  assert.equal((await startReview(opts)).unchanged, true, "the rebase alone: line 2 is the base's again, line 7 the change's");

  await writeFile(path.join(dir, "a.txt"), "one\nZWEI\nthree\nfour\nfive\nsix\nSEVEN\neight\n");
  await git(dir, ["commit", "-q", "-am", "line 2 again"]);
  const r2 = await startReview(opts);
  assert.equal(r2.round.kind, "incremental");
  assert.match(await readFile(path.join(r2.dir, "diff.patch"), "utf8"), /^-two\n\+ZWEI$/m, "one merge of the whole change would start from DOS");
});

test("the base merged into the change: the conflict of that merge is shown, and what the base added is not", async () => {
  const { dir, opts } = await branchProject();
  await git(dir, ["checkout", "-q", "feat"]);
  await writeFile(path.join(dir, "a.txt"), "one\nTWO\nthree\nfour\nfive\nsix\nseven\neight\nnine\n");
  await git(dir, ["commit", "-q", "--amend", "-am", "work"]);
  await writeFile(path.join(dir, "a.txt"), "one\nDOS\nthree\nfour\nfive\nsix\nseven\neight\n");
  await git(dir, ["commit", "-q", "-am", "more work on the same line, and the new line goes"]);
  await git(dir, ["checkout", "-q", "main"]);
  await startReview(opts);

  // Main takes the state after the first commit, as a squash merge of a part of the branch does.
  await writeFile(path.join(dir, "a.txt"), "one\nTWO\nthree\nfour\nfive\nsix\nseven\neight\nnine\n");
  await git(dir, ["commit", "-q", "-am", "upstream"]);
  await git(dir, ["checkout", "-q", "feat"]);
  await git(dir, ["merge", "-q", "main"]).catch(() => {});
  await writeFile(path.join(dir, "a.txt"), "one\nDOS\nthree\nfour\nfive\nsix\nseven\neight\nnine\n");
  await git(dir, ["commit", "-q", "-am", "merge main"]);

  const r2 = await startReview(opts);
  assert.deepEqual(r2.round.rebased, { conflicts: ["a.txt"] });
  const inc = await readFile(path.join(r2.dir, "diff.patch"), "utf8");
  assert.match(inc, /^-<<<<<<< round 01\n DOS\n-=======\n-TWO\n->>>>>>> new base$/m, "the author's side was kept");
  assert.doesNotMatch(inc, /^[-+]nine$/m, "a replay of the two commits would end without the line");
});

test("the base moved forward into the change: the previous round is taken as it is", async () => {
  const { dir, opts, first } = await twoCommitProject();
  await startReview(opts);
  await git(dir, ["merge", "-q", "--ff-only", first]);
  assert.equal((await startReview(opts)).unchanged, true, "a merge of the round with its own first commit would conflict");
});

test("a rebase onto another branch: what only the old base had is not this round's work", async () => {
  const { dir, opts } = await project();
  await git(dir, ["branch", "release"]);
  await writeFile(path.join(dir, "m.txt"), "main only\n");
  await git(dir, ["add", "."]);
  await git(dir, ["commit", "-q", "-m", "main only"]);
  await git(dir, ["checkout", "-q", "-b", "feat"]);
  await writeFile(path.join(dir, "a.txt"), "one\nTWO\nthree\n");
  await git(dir, ["commit", "-q", "-am", "work"]);
  const branch = { ...opts, subject: "branch feat", target: "branch-feat", head: "feat" };
  await startReview({ ...branch, base: "main" });

  await git(dir, ["rebase", "-q", "--onto", "release", "main", "feat"]);
  await writeFile(path.join(dir, "a.txt"), "one\nTWO\nTHREE\n");
  await git(dir, ["commit", "-q", "-am", "follow-up"]);
  const r2 = await startReview({ ...branch, base: "release" });
  assert.deepEqual(r2.round.rebased, { conflicts: [] });
  const inc = await readFile(path.join(r2.dir, "diff.patch"), "utf8");
  assert.match(inc, /^\+THREE$/m);
  assert.doesNotMatch(inc, /m\.txt/, "the old base's commit is not replayed with the change");
});

test("the base took the first commit of the change and was merged in cleanly: no conflict", async () => {
  const { dir, opts, first } = await twoCommitProject();
  await startReview(opts);

  await git(dir, ["merge", "-q", "--ff-only", first]);
  await writeFile(path.join(dir, "b.txt"), "B\n");
  await git(dir, ["commit", "-q", "-am", "upstream"]);
  await git(dir, ["checkout", "-q", "feat"]);
  await git(dir, ["merge", "-q", "--no-edit", "main"]);
  await writeFile(path.join(dir, "a.txt"), "one\nDOS\nthree\nFOUR\nfive\nsix\nseven\neight\n");
  await git(dir, ["commit", "-q", "-am", "follow-up"]);

  const r2 = await startReview(opts);
  assert.deepEqual(r2.round.rebased, { conflicts: [] }, "a merge from the old base would conflict on line 2");
  const inc = await readFile(path.join(r2.dir, "diff.patch"), "utf8");
  assert.match(inc, /^\+FOUR$/m);
  assert.doesNotMatch(inc, /b\.txt|^[-+](DOS|TWO)$/m);
});

test("--base MAIN is main, or master in a repository without main", async () => {
  const { dir, opts } = await project();
  await git(dir, ["checkout", "-q", "-b", "feature"]);
  await writeFile(path.join(dir, "a.txt"), "one\nTWO\nthree\n");
  await git(dir, ["commit", "-q", "-am", "shout"]);
  const branch = { ...opts, target: "branch-feature", base: "MAIN", head: "HEAD" };

  const onMain = await startReview(branch);
  assert.match(await readFile(path.join(onMain.dir, "diff.patch"), "utf8"), /^\+TWO$/m);

  await git(dir, ["branch", "-q", "-m", "main", "master"]);
  assert.equal((await startReview(branch)).unchanged, true, "the same change against master");

  await git(dir, ["branch", "-q", "-m", "master", "trunk"]);
  await assert.rejects(startReview(branch), /no main or master branch/);
});

test("a guide is asked for with the round, of a diff-only round too, and its steps come with the review", async () => {
  const { dir, opts } = await project();
  await writeFile(path.join(dir, "a.txt"), "one\nTWO\nthree\n");
  const guided = { ...opts, guide: true, guideFile: path.join(dir, "guide-prompt.md") };

  const r1 = await startReview({ ...guided, diffOnly: true });
  assert.deepEqual([r1.round.diffOnly, r1.round.guide, r1.guidePrompt], [true, true, guided.guideFile]);
  const target = path.dirname(r1.dir);
  assert.equal((await loadReview(target, "01")).guide, undefined, "no guide until the agent saves one");
  const asked = r1.round.guideAskedAt!;
  assert.ok(asked, "when it was asked for");
  await writeFile(path.join(r1.dir, "guide.md"), "## The `TWO`\nShouting, *on purpose*.\n@diff a.txt:2\n");
  const { guide } = await loadReview(target, "01");
  assert.deepEqual(guide?.steps, [{ title: "The `TWO`", titleHtml: "The <code>TWO</code>", html: "Shouting, <em>on purpose</em>.", refs: [{ path: "a.txt", from: 2, to: 2 }] }]);
  assert.ok(guide!.savedAt >= asked, "saved after it was asked for");

  const kept = await startReview({ ...guided, diffOnly: true });
  assert.deepEqual([kept.guidePrompt, kept.round.guideAskedAt], [undefined, asked], "an unchanged round keeps the guide it has");
  await new Promise((resolve) => setTimeout(resolve, 5));
  const rerun = await startReview({ ...guided, reuse: true });
  assert.equal(rerun.guidePrompt, guided.guideFile, "a rerun writes it again");
  assert.ok(rerun.round.guideAskedAt! > guide!.savedAt, "and the guide there is the previous one until then");

  await writeFile(path.join(dir, "a.txt"), "one\nTwo\nthree\n");
  const r2 = await startReview(opts);
  assert.deepEqual([r2.round.guide, r2.guidePrompt], [undefined, undefined], "only the round asked for one has a guide");
  const thread = { id: 1, anchor: { kind: "line", file: "a.txt", side: "new", line: 2 }, messages: [{ id: 2, author: "agent", text: "Is this shouting needed?", html: "", createdAt: "" }] };
  await writeFile(path.join(r2.dir, THREADS_FILE), JSON.stringify({ nextId: 3, threads: [thread] }));
  const upgraded = await startReview(guided);
  assert.deepEqual([upgraded.unchanged, upgraded.round.guide, upgraded.guidePrompt], [true, true, guided.guideFile], "an unchanged round without a guide gets one");
  await writeFile(path.join(dir, "a.txt"), "one\nTwo\nthree\nfour\n");
  const r3 = await startReview({ ...guided, diffOnly: true });
  assert.deepEqual([r3.round.id, r3.guidePrompt], ["03", guided.guideFile]);
  assert.match(await readFile(path.join(r3.dir, "previous.md"), "utf8"), /Thread 02\/1 · a\.txt:2 · opened by the agent/);
});

test("rerun guide writes only the guide again, whatever the round has", async () => {
  const { dir, opts } = await project();
  await writeFile(path.join(dir, "a.txt"), "one\nTWO\nthree\n");
  const r1 = await startReview(opts);
  await writeFile(path.join(r1.dir, "aspects", "01-one.md"), "# One\n\nSummary.\n\n---\n");
  const again = await startReview({ ...opts, reuse: true, diffOnly: true, guide: true, guideFile: "guide.md" });
  assert.deepEqual([again.guideOnly, again.aspects, again.guidePrompt, again.round.guide, again.round.diffOnly], [true, [], "guide.md", true, undefined]);
  assert.equal(existsSync(path.join(r1.dir, "aspects", "01-one.md")), true, "the aspects stay");
});
