import { execFileSync } from "node:child_process";
import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { test as base, expect, type Page } from "@playwright/test";
import { ROOT, serveFixture } from "./serve.ts";

// The guide's view of the Code page and the agent's own comments, on
// fixtures/guide: a diff-only round asked for a guide (`mex start --diff-only
// --guide`), its guide saved. core/filter.ts is cut into parts of three steps;
// what the guide leaves out (core/menu.ts, the web/ files, one line of
// core/post.ts, ...) comes after the steps.

const test = base.extend<{ mex: { dir: string; url: string } }>({
  mex: async ({}, use) => {
    const served = await serveFixture(path.join(ROOT, "fixtures/guide"));
    // A diff-only round is served at its Code page: the base URL is the server's.
    await use({ dir: served.dir, url: `${new URL(served.url).origin}/` });
    await served.stop();
  },
});

/** Runs the built `mex` CLI on the served review, `input` on its stdin. */
function cli(dir: string, args: string[], input = ""): string {
  return execFileSync(process.execPath, [path.join(ROOT, "dist/cli.js"), ...args, "--review", dir], { input, encoding: "utf8" });
}

const guideButton = (page: Page) => page.locator(".view-switch").getByRole("button", { name: "Guide" });
const filesButton = (page: Page) => page.locator(".view-switch").getByRole("button", { name: "Files" });

/** Every changed line on the page, as `path|key`, in the order shown. */
async function changedLines(page: Page): Promise<string[]> {
  return page.locator("section.diff tr.line.add, section.diff tr.line.del").evaluateAll((rows) =>
    rows.map((r) => `${r.closest<HTMLElement>("section.diff")!.dataset.path}|${(r as HTMLElement).dataset.lineKey}`),
  );
}

async function openGuide(page: Page, url: string) {
  await page.goto(`${url}code`);
  await guideButton(page).click();
  await expect(page).toHaveURL(/view=guide/);
  await expect(page.locator(".guide-step").first()).toBeVisible();
}

test("the guide shows every changed line once: its steps in order, then the rest, marked as not in the guide", async ({ page, mex }) => {
  await page.goto(`${mex.url}code`);
  await expect(filesButton(page)).toHaveClass(/active/);
  const files = await changedLines(page);
  expect(files.length).toBeGreaterThan(100);

  await guideButton(page).click();
  await expect(page.locator(".guide-step-head .guide-step-title")).toHaveText([
    /^Step 1\s*Filters get a scope$/,
    /^Step 2\s*The query language$/,
    /^Step 3\s*Applying the filters to a post$/,
    /^Step 4\s*Saved posts follow a change of the filters$/,
    /^Step 5\s*Tests$/,
    "Not in the guide",
  ]);
  const guide = await changedLines(page);
  expect(new Set(guide).size).toBe(guide.length);
  expect([...guide].sort()).toEqual([...files].sort());

  // One file in several steps, each part with the lines it was named by.
  const parts = page.locator('section.diff[data-path="core/filter.ts"]');
  await expect(parts.locator(".part-label")).toHaveText(["lines 11–21", "lines 1–5", "lines 22–40", "lines 42–46"]);
  await expect(page.locator("#guide-step-1 section.diff")).toHaveCount(1);
  await expect(page.locator("#guide-step-3 section.diff")).toHaveCount(2);
  // A part counts its own lines.
  await expect(page.locator("#guide-step-1 .diff-header .stat")).toHaveText("+7 −3");

  const outside = page.locator("#guide-step-out section.diff");
  await expect(outside.first().locator(".part-label")).toHaveText("not in the guide");
  await expect(outside.locator(".diff-path")).toContainText(["core/menu.ts", "core/post.ts"]);
  // The rest of a file in a step: the import of core/post.ts, while its body is in step 4.
  await expect(page.locator('#guide-step-out section.diff[data-path="core/post.ts"] tr.line.add')).toHaveCount(1);

  // The sidebar lists the steps, each with the lines of its parts, and takes the reader to one.
  await expect(page.locator(".guide-step-link")).toHaveCount(6);
  const stepLines = (k: number) => page.locator(".guide-step-link").nth(k).locator(".guide-step-lines");
  await expect(stepLines(0).locator(".add")).toHaveText("+7");
  await expect(stepLines(0).locator(".del")).toHaveText("−3");
  const sum = async (step: string) => {
    const stats = await page.locator(`#guide-step-${step} .diff-header .stat`).allTextContents();
    const n = (re: RegExp) => stats.reduce((total, s) => total + Number(s.match(re)?.[1] ?? 0), 0);
    return { add: n(/\+(\d+)/), del: n(/−(\d+)/) };
  };
  const third = await sum("3");
  expect(third.add).toBeGreaterThan(0);
  await expect(stepLines(2).locator(".add")).toHaveText(`+${third.add}`);
  // A side with nothing is left out.
  await expect(stepLines(2).locator(".del")).toHaveCount(third.del > 0 ? 1 : 0);
  const out = await sum("out");
  await expect(stepLines(5).locator(".add")).toHaveText(`+${out.add}`);
  await page.locator(".guide-step-link").nth(3).click();
  // Right under the toolbar, though the parts above it were never laid out.
  const toolbar = await page.locator(".code-toolbar").boundingBox();
  await expect.poll(async () => Math.round((await page.locator("#guide-step-4").boundingBox())!.y - toolbar!.y - toolbar!.height)).toBeLessThanOrEqual(13);
  await expect.poll(async () => Math.round((await page.locator("#guide-step-4").boundingBox())!.y - toolbar!.y - toolbar!.height)).toBeGreaterThanOrEqual(-1);

  await filesButton(page).click();
  await expect(page).not.toHaveURL(/view=guide/);
  expect(await changedLines(page)).toEqual(files);
});

test("a part is viewed by its changed lines, and the files agree", async ({ page, mex }) => {
  await openGuide(page, mex.url);
  const viewed = (part: string) => page.locator(`section.diff[data-nav="g:${part}"] .diff-actions`).getByRole("checkbox", { name: "Viewed", exact: true });
  const save = async (action: () => Promise<unknown>) => {
    const done = page.waitForResponse((res) => res.request().method() === "POST" && new URL(res.url()).pathname.startsWith("/api/viewed"));
    await action();
    await done;
  };
  await save(() => viewed("1.1").check());
  await expect(page.locator('section.diff[data-nav="g:1.1"]')).toHaveClass(/\bcollapsed\b/);
  await expect(page.locator(".guide-step-link").first()).toContainText("1/1");

  // core/filter.ts has three more parts: it is not viewed in the files yet.
  await filesButton(page).click();
  const file = page.locator('section.diff[data-path="core/filter.ts"]');
  await expect(file.locator(".diff-actions").getByRole("checkbox", { name: "Viewed", exact: true })).not.toBeChecked();
  await expect(file.locator('tr.line[data-line-key="new:11"]')).toHaveClass(/\bviewed\b/);
  await expect(file.locator('tr.line[data-line-key="new:24"]')).not.toHaveClass(/\bviewed\b/);

  await guideButton(page).click();
  for (const part of ["3.1", "3.2", "4.1"]) await save(() => viewed(part).check());
  await filesButton(page).click();
  await expect(file.locator(".diff-actions").getByRole("checkbox", { name: "Viewed", exact: true })).toBeChecked();

  // Unticking one part of a file viewed as a whole leaves the others viewed.
  await save(() => file.locator(".diff-actions").getByRole("checkbox", { name: "Viewed", exact: true }).uncheck());
  await save(() => file.locator(".diff-actions").getByRole("checkbox", { name: "Viewed", exact: true }).check());
  await guideButton(page).click();
  await save(() => viewed("3.2").uncheck());
  await expect(viewed("3.2")).not.toBeChecked();
  for (const part of ["1.1", "3.1", "4.1"]) await expect(viewed(part)).toBeChecked();
});

test("the agent comments on the code; the reviewer answers in the thread and the agent replies there", async ({ page, mex }) => {
  expect(cli(mex.dir, ["comment", "core/filter.ts:36-37"], "A post that cannot answer the query is **kept**.")).toMatch(/opened thread 1 on core\/filter\.ts:36-37/);
  expect(() => cli(mex.dir, ["comment", "core/filter.ts:6"], "x")).toThrow(/Line 6 of core\/filter\.ts is not shown in the diff; its hunks show lines 1-5, 8-47/);

  await openGuide(page, mex.url);
  const card = page.locator("#guide-step-3 .line-thread");
  await expect(card).toHaveCount(1);
  await expect(card.locator(".inline-card-head .avatar-agent")).toBeVisible();
  await expect(card.locator(".inline-label")).toHaveText("Lines 36–37");
  await expect(card.locator(".message.agent")).toContainText("A post that cannot answer the query is kept.");

  await card.locator("textarea").fill("Should such posts be logged?");
  await card.getByRole("button", { name: "Comment" }).click();
  await expect(card.locator(".message.user")).toContainText("Should such posts be logged?");

  // Nobody streams answers here: the comment goes to the agent's `mex wait`, with the remark it answers.
  const event = JSON.parse(cli(mex.dir, ["wait", "--timeout", "5"]));
  expect(event).toMatchObject({
    type: "comment",
    id: 1,
    text: "Should such posts be logged?",
    history: [{ author: "agent", text: "A post that cannot answer the query is **kept**." }],
  });
  cli(mex.dir, ["answer", "1"], "No: the filter popup already counts them.");
  await expect(card.locator(".message.agent")).toHaveCount(2);
  await expect(card.locator(".message.agent").last()).toContainText("the filter popup already counts them");

  // The same thread in the files, and in `mex threads`.
  await filesButton(page).click();
  await expect(page.locator('section.diff[data-path="core/filter.ts"] .line-thread')).toHaveCount(1);
  expect(cli(mex.dir, ["threads"])).toMatch(/### Thread 01\/1 · core\/filter\.ts:36-37 · opened by the agent/);
});

test("hiding all comments folds each thread to its author's avatar; one opens by its avatar, all by the button again", async ({ page, mex }) => {
  cli(mex.dir, ["comment", "core/filter.ts:36-37"], "The agent's remark.");
  const res = await fetch(`${mex.url}api/threads`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ anchor: { kind: "line", file: "core/filter.ts", side: "new", line: 37 }, text: "The reviewer's question." }),
  });
  expect(res.ok).toBe(true);
  cli(mex.dir, ["comment", "core/post.ts"], "On the file as a whole.");

  await openGuide(page, mex.url);
  const hide = page.getByRole("button", { name: "Hide all comments" });
  const line = page.locator('section.diff[data-path="core/filter.ts"] tr.line[data-line-key="new:37"]');
  await expect(page.locator(".line-thread")).toHaveCount(2);
  await hide.click();
  await expect(page.locator(".line-thread")).toHaveCount(0);
  await expect(page.locator(".file-threads:not(.folded)")).toHaveCount(0);
  // Two threads end on line 37: two avatars beside it, the agent's and the reviewer's.
  await expect(line.locator(".thread-avatar .avatar")).toHaveCount(2);
  await expect(line.locator(".avatar-agent")).toHaveCount(1);
  await expect(line.locator(".avatar-user")).toHaveCount(1);
  await expect(page.locator(".file-threads.folded .avatar-agent")).toHaveCount(1);

  await line.locator(".avatar-user").click();
  await expect(page.locator(".line-thread")).toHaveCount(1);
  await expect(page.locator(".line-thread")).toContainText("The reviewer's question.");
  await expect(line.locator(".thread-avatar")).toHaveCount(1);

  // Remembered in the browser, in the files as well.
  await page.reload();
  await expect(page.locator(".line-thread")).toHaveCount(0);
  await filesButton(page).click();
  await expect(page.locator(".line-thread")).toHaveCount(0);
  await expect(page.locator('section.diff[data-path="core/filter.ts"] .thread-avatar')).toHaveCount(2);
  await page.getByRole("button", { name: "Show all comments" }).click();
  await expect(page.locator(".line-thread")).toHaveCount(2);
  await expect(page.locator(".thread-avatar")).toHaveCount(0);
});

test("the Guide waits until the agent saves the guide, and the reader stays in the files until they switch", async ({ page, mex }) => {
  const file = path.join(mex.dir, "01", "guide.md");
  const guide = await readFile(file, "utf8");
  await rm(file);
  await page.goto(`${mex.url}code`);
  await expect(guideButton(page)).toBeDisabled();
  await writeFile(file, guide);
  await expect(guideButton(page)).toBeEnabled();
  await expect(page.locator(".guide-step")).toHaveCount(0);
  await guideButton(page).click();
  await expect(page.locator(".guide-step")).toHaveCount(6);
});

test("the Code tab tells where the agent is with the guide: writing it, leaving its remarks, done", async ({ page, mex }) => {
  const file = path.join(mex.dir, "01", "guide.md");
  const guide = await readFile(file, "utf8");
  await rm(file);
  await page.goto(`${mex.url}code`);
  const progress = page.getByRole("link", { name: /^Code/ }).locator(".guide-progress");
  await expect(progress).toHaveText("guide");
  await expect(progress).toHaveAttribute("title", /writing the reading guide/);
  await expect(guideButton(page).locator(".spinner")).toBeVisible();
  await expect(page).toHaveTitle("[guide] martian explainer");

  await writeFile(file, guide);
  await expect(progress).toHaveText("0 remarks");
  await expect(progress).toHaveAttribute("title", "The guide is ready: 5 steps. The agent is leaving its remarks on the code: 0 so far.");
  cli(mex.dir, ["comment", "core/filter.ts:36-37"], "A remark.");
  await expect(progress).toHaveText("1 remark");
  await expect(page).toHaveTitle("[1 remark] martian explainer");

  // In its `mex wait` loop the agent is done with the guide.
  cli(mex.dir, ["wait", "--timeout", "1"]);
  await expect(progress).toHaveCount(0);
  await expect(guideButton(page).locator(".spinner")).toHaveCount(0);
  await expect(page).toHaveTitle("martian explainer");
});

test("the toolbar steps through the comments in the order of the page: the files', or the guide's", async ({ page, mex }) => {
  // core/filter-query.ts comes before core/filter.ts among the files, after it in the guide (steps 2 and 1).
  cli(mex.dir, ["comment", "core/filter-query.ts:3-7"], "On the query type.");
  cli(mex.dir, ["comment", "core/filter.ts:11-12"], "On the scope.");
  const next = page.getByRole("button", { name: "Next comment" });
  const previous = page.getByRole("button", { name: "Previous comment" });
  const counter = page.locator(".thread-nav .change-pos");
  const card = (text: string) => page.locator(".line-thread", { hasText: text });
  /** The card is where a step takes the reader: right under the toolbar and the file's header. */
  const reached = async (text: string) => {
    const toolbar = (await page.locator(".code-toolbar").boundingBox())!;
    await expect.poll(async () => (await card(text).boundingBox())!.y - toolbar.y - toolbar.height).toBeGreaterThan(20);
    await expect.poll(async () => (await card(text).boundingBox())!.y - toolbar.y - toolbar.height).toBeLessThan(160);
  };

  await page.goto(`${mex.url}code`);
  await expect(counter).toHaveText(/–\s*of 2/);
  await next.click();
  await reached("On the query type.");
  await expect(counter).toHaveText(/1\s*of 2/);
  await next.click();
  await reached("On the scope.");
  await expect(counter).toHaveText(/2\s*of 2/);
  await next.click();
  await expect(page.locator(".toast")).toHaveText("No more comments below");
  await previous.click();
  await reached("On the query type.");

  await guideButton(page).click();
  await expect(page.locator(".guide-step").first()).toBeVisible();
  await next.click();
  await reached("On the scope.");
  await next.click();
  await reached("On the query type.");
  await expect(counter).toHaveText(/2\s*of 2/);

  // Folded to avatars, the threads are still the stops: the card the reader was at is an avatar above them now.
  await page.keyboard.press("h");
  await previous.click();
  await expect(counter).toHaveText(/2\s*of 2/);
  await expect(page.locator('section.diff[data-path="core/filter-query.ts"] tr.line[data-line-key="new:7"] .thread-avatar')).toBeInViewport();
  await previous.click();
  await expect(counter).toHaveText(/1\s*of 2/);
  await expect(page.locator('section.diff[data-path="core/filter.ts"] tr.line[data-line-key="new:12"] .thread-avatar')).toBeInViewport();
});
