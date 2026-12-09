import { readFile, readdir, writeFile, mkdir, rm, copyFile, stat } from "node:fs/promises";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseDiff } from "./diff.ts";
import { highlightDiff } from "./highlight.ts";
import { MEDIA_DIR, MEDIA_URL, aspectParts, isSkipped, parseAspect, renderInline } from "./aspect.ts";
import { GUIDE_FILE, parseGuide } from "./guide.ts";
import { readSource } from "./source.ts";
import * as git from "./git.ts";
import { formatThreads, readThreadsFile } from "./threads.ts";
import type { DiffFile, Review, RoundInfo, Thread, ThreadRef } from "./types.ts";

/**
 * Reviews live in `.mex/reviews/<target>/` (see MVP.md, "Review directory"),
 * one directory per round:
 *
 *   <target>/server.json     the running server, if any
 *   <target>/NN/review.json  {subject, createdAt, kind, since?, base?, head?, rebased?, baseMoved?}
 *   <target>/NN/diff.patch   what this round reviews
 *   <target>/NN/full.patch   incremental rounds: the whole change
 *   <target>/NN/previous.md  incremental rounds: the previous round's discussion, for the agent
 *   <target>/NN/aspects.md   the prompt file used for this round (a diff-only round has none)
 *   <target>/NN/aspects/NN-slug.md
 *   <target>/NN/guide.md     the reading guide, with `--guide` (see guide.ts)
 *   <target>/NN/media/       screenshots and videos the aspects reference
 *   <target>/NN/blobs/       optional: the diff's images by blob id, used instead of the
 *                            project's git objects (see `readBlob`)
 *   <target>/NN/threads.json comment threads
 *   <target>/NN/source/      optional: the changed files as of this round, used instead
 *                            of the reviewed project (the fixtures have no project)
 *
 * `.mex/reviews/current` names the target the other `mex` commands work on.
 */

export const REVIEWS_DIR = git.REVIEWS_DIR;
const CURRENT_FILE = "current";

export interface ReviewMeta {
  subject: string;
  createdAt: string;
  kind?: RoundInfo["kind"];
  since?: string;
  /** Merge base and snapshot commits; absent when the diff came on stdin. */
  base?: string;
  head?: string;
  rebased?: RoundInfo["rebased"];
  /** Rounds from before `rebased` only. */
  baseMoved?: boolean;
  diffOnly?: RoundInfo["diffOnly"];
  guide?: RoundInfo["guide"];
  guideAskedAt?: RoundInfo["guideAskedAt"];
  /** The branch the change was made on, whose decision log goes with the round (null: none; absent: a round from before). */
  branch?: string | null;
}

/** Round directories of a target, oldest first. */
export function listRounds(targetDir: string): string[] {
  if (!existsSync(targetDir)) return [];
  return readdirSync(targetDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && /^\d+$/.test(e.name))
    .map((e) => e.name)
    .sort((a, b) => Number(a) - Number(b));
}

export function roundInfo(targetDir: string, id: string): RoundInfo {
  const meta = readMetaSync(path.join(targetDir, id));
  return { id, kind: meta.kind ?? "full", since: meta.since, subject: meta.subject, createdAt: meta.createdAt, rebased: meta.rebased, baseMoved: meta.baseMoved, diffOnly: meta.diffOnly, guide: meta.guide, guideAskedAt: meta.guideAskedAt };
}

/** The target directory `mex start` last worked on, or null. */
export function currentTarget(projectDir: string): string | null {
  const file = path.join(projectDir, REVIEWS_DIR, CURRENT_FILE);
  if (!existsSync(file)) return null;
  const dir = path.join(projectDir, REVIEWS_DIR, readFileSync(file, "utf8").trim());
  return existsSync(dir) ? dir : null;
}

/** How many new versions of files are read at once when loading a review. */
const SOURCE_READS = 8;

/**
 * A loaded round: the review, and the lines of the new versions of its
 * files found while loading it (read to set `lineCount`), by path, for the
 * round's diff and, when loaded, its whole change. They are not part of the
 * `Review`, which has only the diff's own lines.
 */
export interface LoadedRound {
  review: Review;
  newVersions: { diff: Map<string, string[]>; fullDiff: Map<string, string[]> };
}

/** Runs `fn` over `items`, at most `limit` at a time. */
async function eachLimited<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await fn(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

export async function loadReview(targetDir: string, round: string, opts: { full?: boolean } = {}): Promise<Review> {
  return (await loadRound(targetDir, round, opts)).review;
}

export async function loadRound(targetDir: string, round: string, opts: { full?: boolean } = {}): Promise<LoadedRound> {
  const dir = path.join(targetDir, round);
  const meta = readMetaSync(dir);
  const source = roundSource(targetDir, round);
  const newVersions: LoadedRound["newVersions"] = { diff: new Map(), fullDiff: new Map() };
  const load = async (file: string, versions: Map<string, string[]>): Promise<DiffFile[]> => {
    const diff = parseDiff(await readOptional(path.join(dir, file)));
    // The new versions are read while the diff is highlighted (a `git show` each).
    const read = source
      ? eachLimited(diff, SOURCE_READS, async (f) => {
          const lines = await readSource(source.dir, f, source.head);
          if (!lines) return;
          f.lineCount = lines.length;
          versions.set(f.path, lines);
        })
      : null;
    await Promise.all([highlightDiff(diff), read]);
    return diff;
  };
  const diff = await load("diff.patch", newVersions.diff);
  const incremental = meta.kind === "incremental";
  const fullDiff = opts.full && incremental ? await load("full.patch", newVersions.fullDiff) : undefined;

  const threads = new Map<string, Thread[]>();
  const thread = (ref: ThreadRef): Thread | null => {
    if (!threads.has(ref.round)) threads.set(ref.round, readThreadsFile(path.join(targetDir, ref.round)).threads);
    return threads.get(ref.round)!.find((t) => t.id === ref.id) ?? null;
  };
  const aspectsDir = path.join(dir, "aspects");
  const names = existsSync(aspectsDir) ? (await readdir(aspectsDir)).filter((n) => n.endsWith(".md")).sort() : [];
  // Links on a past round keep it; the latest round has no `?round` in its URLs.
  const linkQuery = round === listRounds(targetDir).at(-1) ? "" : `?round=${round}`;
  const sources = await Promise.all(names.map(async (name) => ({ name, source: await readFile(path.join(aspectsDir, name), "utf8") })));
  const aspects = sources
    .filter(({ source }) => !isSkipped(source))
    .map(({ name, source }) => parseAspect(name.replace(/\.md$/, ""), source, diff, { thread, mediaUrl: `${MEDIA_URL}${round}/`, linkQuery }));
  const specs = aspectSpecs(await readOptional(path.join(dir, "aspects.md")));
  const pending = specs
    .filter((spec) => !names.includes(spec.file))
    .map((spec) => spec.question);
  const rounds = listRounds(targetDir).map((id) => roundInfo(targetDir, id));
  const review: Review = {
    subject: meta.subject,
    createdAt: meta.createdAt,
    round: rounds.find((r) => r.id === round) ?? roundInfo(targetDir, round),
    rounds,
    aspects,
    pending,
    declared: specs.length,
    diff,
    fullDiff,
  };
  const guide = await readOptional(path.join(dir, GUIDE_FILE));
  if (guide.trim()) {
    review.guide = {
      savedAt: (await stat(path.join(dir, GUIDE_FILE))).mtime.toISOString(),
      steps: parseGuide(guide).steps.map(({ title, text, refs }) => ({ title, titleHtml: renderInline(title), html: renderInline(text), refs })),
    };
  }
  return { review, newVersions };
}

/** The reviewed project for a target directory at its standard place, `<project>/.mex/reviews/<target>`. */
export function projectDirOf(targetDir: string): string | null {
  const parent = path.dirname(path.resolve(targetDir));
  return parent.endsWith(path.sep + path.normalize(REVIEWS_DIR)) ? path.resolve(parent, "..", "..") : null;
}

/**
 * Where the full versions of a round's changed files are read from: the
 * round's own `source/` snapshot if it has one, else the reviewed project and
 * the commit the round's diff ends at (if it was taken from git).
 */
export function roundSource(targetDir: string, round: string): { dir: string; head?: string } | null {
  const snapshot = path.resolve(targetDir, round, "source");
  if (existsSync(snapshot)) return { dir: snapshot };
  const projectDir = projectDirOf(targetDir);
  return projectDir ? { dir: projectDir, head: readMetaSync(path.join(targetDir, round)).head } : null;
}

export function readMetaSync(dir: string): ReviewMeta {
  const file = path.join(dir, "review.json");
  if (!existsSync(file)) return { subject: path.basename(dir), createdAt: "" };
  return JSON.parse(readFileSync(file, "utf8"));
}

async function readOptional(file: string): Promise<string> {
  return existsSync(file) ? readFile(file, "utf8") : "";
}

/** The aspects declared in an `aspects.md` prompt file, in order. */
export interface AspectSpec {
  /** File name the agent must write, e.g. `01-explain-on-high-level.md`. */
  file: string;
  question: string;
}

export function aspectSpecs(aspectsMd: string): AspectSpec[] {
  const questions = aspectsMd
    .split("\n")
    .filter((l) => /^##\s+/.test(l))
    .map((l) => l.replace(/^##\s+/, "").trim());
  return questions.map((question, i) => ({
    file: `${String(i + 1).padStart(2, "0")}-${slugify(question)}.md`,
    question,
  }));
}

/** Lower-case words joined by `-`, cut at a word boundary at about 40 characters. */
export function slugify(s: string): string {
  const words = s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  let slug = "";
  for (const w of words) {
    if (slug && slug.length + 1 + w.length > 40) break;
    slug += (slug ? "-" : "") + w;
  }
  return slug;
}

export interface StartOptions {
  /** Project root; the review directory is created under it. */
  projectDir: string;
  subject: string;
  /** Name of the target; rounds of the same target build on each other. Defaults to the slug of `subject`. */
  target?: string;
  /**
   * Where the change starts and ends (`head` may be `WORKTREE`). The round
   * reviews `merge-base(base, head)..head`, and the snapshot makes the next
   * round incremental. Without them the diff comes in `patch`.
   */
  base?: string;
  head?: string;
  patch?: string;
  /** Prompt files to copy in: for full rounds and for incremental ones. */
  aspectsFile: string;
  followupFile: string;
  /** The prompt for the reading guide, given to the agent when `guide` is asked for. */
  guideFile?: string;
  /** Ask for a reading guide of the round's diff (`guide.md`), in a round with aspects or without. */
  guide?: boolean;
  /** A full round even when an earlier one could be built on. */
  full?: boolean;
  /** Forget the target's earlier rounds. */
  fresh?: boolean;
  /** A round without aspects: the reviewer gets the diff alone and asks questions on it. */
  diffOnly?: boolean;
  /** Keep the latest round's diff and subject; only refresh aspects.md. */
  reuse?: boolean;
  /**
   * The branch the change was made on, whose decision log the round shows
   * (e.g. a PR's head branch). Default: the checked-out branch when the round
   * reviews it (the working tree, a diff on stdin, or a head that is HEAD),
   * else none.
   */
  branch?: string | null;
  /** With `reuse`: remove all generated aspects instead of keeping them for overwrite. */
  clear?: boolean;
}

export interface StartResult {
  /** The round directory to write aspects into. */
  dir: string;
  round: RoundInfo;
  aspectsFile: string;
  aspects: AspectSpec[];
  /** Nothing changed since the latest round, which is returned as is. */
  unchanged?: boolean;
  /** The agent is to write the round's reading guide, following this prompt file. */
  guidePrompt?: string;
  /** `reuse` with `diffOnly` and `guide`: only the guide is written again, nothing else of the round changes. */
  guideOnly?: boolean;
  /**
   * The round is full only because the base moved since the previous round
   * and git could not carry that round's snapshot over to the new base.
   */
  baseNotCarriedOver?: boolean;
}

/**
 * Starts a round. A target's first round, a round with `full`, and a round
 * without a git snapshot on either side review the whole change; otherwise
 * the round is incremental: it reviews the changes since the previous round's
 * snapshot. When nothing changed, the latest round is returned untouched,
 * unless it is a diff-only one and aspects are asked for now: then it gets its
 * prompt and is returned as a round to write, with its discussion kept.
 *
 * When the base moved between the two rounds (a rebase, a merge of the base
 * branch), `prev.head..head` would also hold everything the base gained. The
 * incremental diff then starts from the previous snapshot carried over to the
 * new base (`git.rebasedTree`), which leaves this round's own work, and for a
 * file that conflicted on the way, how the conflict was resolved. When git
 * cannot do that, the round reviews the whole change.
 */
export async function startReview(opts: StartOptions): Promise<StartResult> {
  if (opts.reuse) return reuseRound(opts);
  const name = slugify(opts.target ?? opts.subject) || "review";
  const targetDir = path.join(opts.projectDir, REVIEWS_DIR, name);
  const refs = `refs/mex/${name}/`;
  const inGit = await git.excludeFromGit(opts.projectDir, `${REVIEWS_DIR}/`);
  if (opts.fresh) {
    await rm(targetDir, { recursive: true, force: true });
    if (inGit) await git.unpinAll(opts.projectDir, refs);
  }

  let base: string | undefined;
  let head: string | undefined;
  let fullPatch = opts.patch ?? "";
  if (opts.base || opts.head) {
    if (!opts.base || !opts.head) throw new Error("--base and --head go together");
    head = await git.resolveCommit(opts.projectDir, opts.head);
    base = await git.mergeBase(opts.projectDir, await git.resolveCommit(opts.projectDir, opts.base), head);
    fullPatch = await git.diff(opts.projectDir, base, head);
  }
  if (!fullPatch.trim()) throw new Error("empty diff");

  const prevId = listRounds(targetDir).at(-1);
  const prev = prevId ? readMetaSync(path.join(targetDir, prevId)) : null;
  const unchanged = async (): Promise<StartResult> => {
    await writeCurrent(opts.projectDir, name);
    const prevDir = path.join(targetDir, prevId!);
    if (!prev!.diffOnly || opts.diffOnly) return describeRound(targetDir, prevId!, opts, { unchanged: true });
    await dropDiffOnly(prevDir);
    await copyFile(promptFor(prev!, opts), path.join(prevDir, "aspects.md"));
    return describeRound(targetDir, prevId!, opts, { keepGuide: true });
  };
  if (prevId && !opts.full && (await fullPatchOf(path.join(targetDir, prevId))) === fullPatch) return unchanged();

  const meta: ReviewMeta = { subject: opts.subject, createdAt: new Date().toISOString(), kind: "full", base, head, diffOnly: opts.diffOnly || undefined, guide: opts.guide || undefined, branch: await reviewedBranch(opts, head) };
  let patch = fullPatch;
  let baseNotCarriedOver = false;
  if (prevId && prev?.head && head && !opts.full) {
    const baseMoved = prev.base !== base;
    const rebased = baseMoved ? await git.rebasedTree(opts.projectDir, prev.head, prev.base!, base!, head) : null;
    if (rebased) {
      patch = relabelConflicts(await git.diff(opts.projectDir, rebased.tree, head), { [prev.head]: `round ${prevId}`, [base!]: "new base" });
      meta.rebased = { conflicts: rebased.conflicts };
    } else if (!baseMoved) {
      patch = await git.diff(opts.projectDir, prev.head, head);
    } else {
      // Git could not carry the snapshot over, and `prev.head..head` would show the base's changes as the author's.
      baseNotCarriedOver = true;
    }
    if (!baseNotCarriedOver) {
      if (!patch.trim()) return unchanged();
      Object.assign(meta, { kind: "incremental", since: prevId });
    }
  }

  const id = String(Number(prevId ?? 0) + 1).padStart(2, "0");
  const dir = path.join(targetDir, id);
  await mkdir(path.join(dir, "aspects"), { recursive: true });
  await mkdir(path.join(dir, MEDIA_DIR), { recursive: true });
  await writeFile(path.join(dir, "diff.patch"), patch);
  if (meta.kind === "incremental") {
    await writeFile(path.join(dir, "full.patch"), fullPatch);
    await writeFile(path.join(dir, "previous.md"), await previousRound(targetDir, prevId!));
  }
  await writeFile(path.join(dir, "review.json"), JSON.stringify(meta, null, 2) + "\n");
  if (!meta.diffOnly) await copyFile(promptFor(meta, opts), path.join(dir, "aspects.md"));
  if (head) await git.pin(opts.projectDir, refs + id, head);
  await writeCurrent(opts.projectDir, name);
  return { ...(await describeRound(targetDir, id, opts)), baseNotCarriedOver: baseNotCarriedOver || undefined };
}

/**
 * Conflict markers that a diff from `git.rebasedTree` removes name their two
 * sides by commit id, followed by `:path` when the file was renamed on one
 * side; `labels` gives the names to show instead of the ids.
 */
function relabelConflicts(patch: string, labels: Record<string, string>): string {
  return patch.replace(/^(-(?:<{7,}|>{7,}) )([0-9a-f]{40,64})(?=(?::.*)?\r?$)/gm, (line, marker, commit) => (labels[commit] ? marker + labels[commit] : line));
}

/**
 * The branch whose decisions go with a round (see `StartOptions.branch`). A
 * head other than HEAD (a PR fetched without checking it out, an older
 * commit) gets none: the checked-out branch's log would not be about it.
 */
async function reviewedBranch(opts: StartOptions, head: string | undefined): Promise<string | null> {
  if (opts.branch !== undefined) return opts.branch;
  const local = opts.head === undefined || opts.head === git.WORKTREE || head === (await git.resolveCommit(opts.projectDir, "HEAD").catch(() => null));
  return local ? git.currentBranch(opts.projectDir) : null;
}

/**
 * The latest round of the current target, with a fresh copy of its prompt.
 * Generated aspects and their media are kept for overwrite (or all removed
 * with `clear`), except aspect files whose names the current prompt no longer
 * produces. A diff-only round stops being one. With `diffOnly` and `guide`
 * only the guide is asked for again.
 */
async function reuseRound(opts: StartOptions): Promise<StartResult> {
  const targetDir = currentTarget(opts.projectDir);
  const id = targetDir && listRounds(targetDir).at(-1);
  if (!targetDir || !id) throw new Error(`Nothing to reuse: no review in ${path.join(opts.projectDir, REVIEWS_DIR)}`);
  const dir = path.join(targetDir, id);
  if (opts.diffOnly && opts.guide) {
    // The guide alone is written again: the round keeps its aspects, or its having none.
    return { ...(await describeRound(targetDir, id, opts)), aspects: [], guideOnly: true };
  }
  const aspectsFile = promptFor(readMetaSync(dir), opts);
  const aspects = aspectSpecs(await readFile(aspectsFile, "utf8"));
  const aspectsDir = path.join(dir, "aspects");
  const mediaDir = path.join(dir, MEDIA_DIR);
  if (opts.clear) {
    await rm(aspectsDir, { recursive: true, force: true });
    await rm(mediaDir, { recursive: true, force: true });
  }
  await mkdir(aspectsDir, { recursive: true });
  await mkdir(mediaDir, { recursive: true });
  await mkdir(mediaDir, { recursive: true });
  for (const name of await readdir(aspectsDir)) {
    if (!aspects.some((a) => a.file === name)) await rm(path.join(aspectsDir, name), { force: true });
  }
  await copyFile(aspectsFile, path.join(dir, "aspects.md"));
  await dropDiffOnly(dir);
  return describeRound(targetDir, id, opts);
}

/**
 * A guide is asked for: the round has one from now on, and when the agent is to write it (`write`), when it was
 * asked for, so the page can tell a guide saved since then from the one there was before (`/mex rerun guide`).
 */
async function askForGuide(dir: string, write: boolean): Promise<void> {
  const meta = readMetaSync(dir);
  if (meta.guide && !write) return;
  const asked = write ? { guideAskedAt: new Date().toISOString() } : {};
  await writeFile(path.join(dir, "review.json"), JSON.stringify({ ...meta, guide: true, ...asked }, null, 2) + "\n");
}

/** Aspects are asked for a diff-only round after all: from now on it is a round like any other. */
async function dropDiffOnly(dir: string): Promise<void> {
  const { diffOnly, ...meta } = readMetaSync(dir);
  if (diffOnly) await writeFile(path.join(dir, "review.json"), JSON.stringify(meta, null, 2) + "\n");
}

/**
 * `unchanged`: the round is returned as it was. `keepGuide`: a guide it has
 * already is not to be written again (only `reuse` rewrites one).
 */
async function describeRound(targetDir: string, id: string, opts: StartOptions, flags: { unchanged?: boolean; keepGuide?: boolean } = {}): Promise<StartResult> {
  const unchanged = flags.unchanged ?? false;
  const keepGuide = flags.keepGuide ?? unchanged;
  const dir = path.join(targetDir, id);
  const aspectsFile = promptFor(readMetaSync(dir), opts);
  const writeGuide = !!opts.guide && !!opts.guideFile && !(keepGuide && existsSync(path.join(dir, GUIDE_FILE)));
  if (opts.guide) await askForGuide(dir, writeGuide);
  return {
    dir,
    round: roundInfo(targetDir, id),
    aspectsFile,
    aspects: aspectSpecs(await readOptional(path.join(dir, "aspects.md"))),
    unchanged: unchanged || undefined,
    ...(writeGuide ? { guidePrompt: opts.guideFile } : {}),
  };
}

function promptFor(meta: ReviewMeta, opts: Pick<StartOptions, "aspectsFile" | "followupFile">): string {
  return meta.kind === "incremental" ? opts.followupFile : opts.aspectsFile;
}

async function fullPatchOf(roundDir: string): Promise<string> {
  const full = path.join(roundDir, "full.patch");
  return readOptional(existsSync(full) ? full : path.join(roundDir, "diff.patch"));
}

/** `previous.md` of an incremental round: what the reviewer saw and said in the round it builds on. */
async function previousRound(targetDir: string, id: string): Promise<string> {
  const dir = path.join(targetDir, id);
  const info = roundInfo(targetDir, id);
  const kind = info.kind === "incremental" ? `changes since round ${info.since}` : "whole change";
  const aspectsDir = path.join(dir, "aspects");
  const names = existsSync(aspectsDir) ? (await readdir(aspectsDir)).filter((n) => n.endsWith(".md")).sort() : [];
  const sources = await Promise.all(names.map((n) => readFile(path.join(aspectsDir, n), "utf8")));
  const summaries = sources
    .filter((source) => !isSkipped(source))
    .map((source) => {
      const { question, summary } = aspectParts(source);
      return `### ${question}\n\n${summary.trim()}\n`;
    });
  return [
    `# Round ${id} (${kind}): ${info.subject}`,
    "",
    `The diff of that round is \`../${id}/diff.patch\`, its aspects are in \`../${id}/aspects/\`.`,
    "",
    "## Discussion",
    "",
    formatThreads(id, readThreadsFile(dir).threads, readThreadsFile(dir).note),
    "## Summaries of its aspects",
    "",
    summaries.join("\n") || "None were written.\n",
  ].join("\n");
}

async function writeCurrent(projectDir: string, name: string): Promise<void> {
  await mkdir(path.join(projectDir, REVIEWS_DIR), { recursive: true });
  await writeFile(path.join(projectDir, REVIEWS_DIR, CURRENT_FILE), name + "\n");
}
