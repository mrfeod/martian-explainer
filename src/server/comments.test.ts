import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Comments } from "./comments.ts";

const anchor = { kind: "line", file: "a.txt", side: "new", line: 1 } as const;

test("a comment made after an abandoned wait reaches the next wait", async () => {
  const comments = new Comments(await mkdtemp(path.join(tmpdir(), "mex-")));
  const gone = new AbortController();
  const abandoned = comments.wait(10_000, gone.signal);
  gone.abort();
  comments.comment("why?", { anchor });
  const next = await comments.wait(1_000);
  assert.deepEqual(await abandoned, { type: "timeout" });
  assert.equal(next.type, "comment");
  assert.equal((next as { text: string }).text, "why?");
});

test("an event that could not be delivered is handed out again", async () => {
  const comments = new Comments(await mkdtemp(path.join(tmpdir(), "mex-")));
  comments.comment("why?", { anchor });
  const lost = await comments.wait(1_000);
  comments.undeliver(lost);
  assert.deepEqual(await comments.wait(1_000), lost);
});

test("finishing hands the final note to the agent and saves it", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "mex-"));
  const comments = new Comments(dir);
  comments.finish("  Looks good, ship it after the rename.  ");
  assert.deepEqual(await comments.wait(1_000), { type: "finished", note: "Looks good, ship it after the rename." });
  assert.equal(new Comments(dir).state().note, "Looks good, ship it after the rename.");
});

test("finishing without a note sends a plain finished event", async () => {
  const comments = new Comments(await mkdtemp(path.join(tmpdir(), "mex-")));
  comments.finish("   ");
  assert.deepEqual(await comments.wait(1_000), { type: "finished" });
});

test("with an answerer, comments go to it and the agent still gets the finish", async () => {
  const comments = new Comments(await mkdtemp(path.join(tmpdir(), "mex-")));
  comments.comment("asked before", { anchor });
  const taken: string[] = [];
  comments.answerWith((e) => taken.push(e.text));
  comments.comment("asked after", { anchor });
  comments.finish();
  assert.deepEqual(taken, ["asked before", "asked after"]);
  assert.equal(comments.agentConnected(), true);
  assert.deepEqual([comments.agentWaiting(), comments.waitedAt()], [false, 0], "the answerer answers, but the agent is still writing the aspects");
  assert.deepEqual(await comments.wait(1_000), { type: "finished" });
  assert.equal(comments.agentWaiting(), true);
});

test("a comment the answerer hands back reaches the agent, and the page is told why until it is answered", async () => {
  const comments = new Comments(await mkdtemp(path.join(tmpdir(), "mex-")));
  const taken: string[] = [];
  comments.answerWith((e) => (e.text === "first" ? comments.handBack(e, "no login") : taken.push(e.text)));
  const thread = comments.comment("first", { anchor });
  comments.comment("second", { anchor });
  assert.deepEqual(taken, ["second"]);
  assert.deepEqual(comments.state().unstreamed, { [thread.id]: "no login" });
  assert.equal(((await comments.wait(1_000)) as { text: string }).text, "first");
  comments.answer(thread.id, "answer");
  assert.equal(comments.state().unstreamed, undefined);
});

test("once the answerer has stopped answering, comments reach the agent and the page is told why", async () => {
  const comments = new Comments(await mkdtemp(path.join(tmpdir(), "mex-")));
  comments.answerWith(() => assert.fail("not for the answerer"));
  comments.stopAnswering("no login");
  comments.comment("first", { anchor });
  assert.equal(comments.agentConnected(), false);
  assert.equal(comments.state().streamingOff, "no login");
  assert.equal(((await comments.wait(1_000)) as { text: string }).text, "first");
});

test("a draft reaches the UI rendered, with the comment it answers, and not after the answer", async () => {
  const comments = new Comments(await mkdtemp(path.join(tmpdir(), "mex-")));
  comments.answerWith(() => {});
  const thread = comments.comment("why?", { anchor });
  const drafts: unknown[] = [];
  comments.onDraft((d) => drafts.push(d));
  comments.draft(thread.id, "Be");
  comments.draft(thread.id, "Because of `x`");
  await new Promise((r) => setTimeout(r, 150));
  assert.deepEqual(drafts, [{ thread: thread.id, question: thread.messages[0].id, html: "<p>Because of <code>x</code></p>\n" }]);
  comments.draft(thread.id, "Because of `x`.");
  comments.answer(thread.id, "Because of `x`.");
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(drafts.length, 1);
});

test("until the answer has words, the UI is told what the answerer is doing", async () => {
  const comments = new Comments(await mkdtemp(path.join(tmpdir(), "mex-")));
  comments.answerWith(() => {});
  const thread = comments.comment("why?", { anchor });
  const drafts: Array<{ html: string; activity?: string }> = [];
  comments.onDraft(({ html, activity }) => drafts.push({ html, ...(activity ? { activity } : {}) }));
  const told = () => new Promise((r) => setTimeout(r, 150));
  comments.activity(thread.id, "Reading a.txt");
  await told();
  comments.draft(thread.id, ""); // a new response after the tool call
  await told();
  comments.draft(thread.id, "Because");
  await told();
  assert.deepEqual(drafts, [{ html: "", activity: "Reading a.txt" }, { html: "", activity: "Reading a.txt" }, { html: "<p>Because</p>\n" }]);
});

test("an answer's `@change` lines are kept out of the thread and noted as the changes it asks for", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "mex-"));
  const comments = new Comments(dir);
  const { id } = comments.comment("rename it to bar", { anchor });
  await comments.wait(1_000);
  let thread = comments.answer(id, "It would be `bar` everywhere; noted.\n\n@change: Rename `foo` to `bar` in a.txt.");
  assert.equal(thread.messages.at(-1)!.text, "It would be `bar` everywhere; noted.");
  assert.deepEqual(thread.changes, [{ id: 1, text: "Rename `foo` to `bar` in a.txt." }]);
  assert.deepEqual(new Comments(dir).state().threads[0].changes, thread.changes);

  // The next comment tells what is noted, and an answer without the lines leaves it.
  comments.comment("and why was it foo?", { threadId: id });
  assert.deepEqual(((await comments.wait(1_000)) as { changes?: unknown }).changes, thread.changes);
  assert.deepEqual(comments.answer(id, "A leftover.").changes, [{ id: 1, text: "Rename `foo` to `bar` in a.txt." }]);

  // More is asked for in the same thread: each change is its own, reworded or taken back by its number.
  comments.comment("make it baz, add a test, and drop the comment above", { threadId: id });
  thread = comments.answer(id, "All three noted.\n\n@change 1: Rename `foo` to `baz` in a.txt.\n@change: Add a test for `baz`.\n\n@change: Drop the comment above `baz`.");
  assert.equal(thread.messages.at(-1)!.text, "All three noted.");
  assert.deepEqual(thread.changes, [
    { id: 1, text: "Rename `foo` to `baz` in a.txt." },
    { id: 2, text: "Add a test for `baz`." },
    { id: 3, text: "Drop the comment above `baz`." },
  ]);
  comments.comment("no test after all", { threadId: id });
  thread = comments.answer(id, "Taken back.\n@change 2: none");
  assert.deepEqual(thread.changes?.map((c) => c.id), [1, 3]);
  comments.comment("and forget the rest", { threadId: id });
  assert.equal(comments.answer(id, "Done.\n@change 1: none\n@change 3: none").changes, undefined);
});

test("an answer being written is shown without its `@change` lines", async () => {
  const comments = new Comments(await mkdtemp(path.join(tmpdir(), "mex-")));
  comments.answerWith(() => {});
  const { id } = comments.comment("rename it", { anchor });
  const drafts: string[] = [];
  comments.onDraft((d) => drafts.push(d.html.trim()));
  for (const soFar of ["Noted.\n\n@ch", "Noted.\n\n@change: Rename it.\n@change 2: no"]) {
    comments.draft(id, soFar);
    await new Promise((r) => setTimeout(r, 120));
  }
  assert.deepEqual(drafts, ["<p>Noted.</p>", "<p>Noted.</p>"]);
});

test("finishing tells the agent what the threads asked for, to compare with the note", async () => {
  const comments = new Comments(await mkdtemp(path.join(tmpdir(), "mex-")));
  const { id } = comments.comment("rename it and add a test", { anchor });
  await comments.wait(1_000);
  comments.answer(id, "Noted.\n@change: Rename it.\n@change: Add a test.");
  comments.finish("Rename it.");
  assert.deepEqual(await comments.wait(1_000), { type: "finished", note: "Rename it.", changes: [{ thread: id, text: "Rename it." }, { thread: id, text: "Add a test." }] });
});

test("the agent opens a thread with a remark; the reviewer's reply reaches it with the remark in the history", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "mex-"));
  const comments = new Comments(dir);
  const thread = comments.open(anchor, "The order of these two calls matters.");
  assert.deepEqual(thread.messages.map((m) => [m.author, m.text]), [["agent", "The order of these two calls matters."]]);
  assert.deepEqual(await comments.wait(50), { type: "timeout" }, "a remark asks nothing");
  comments.comment("Why?", { threadId: thread.id });
  assert.deepEqual(await comments.wait(1_000), {
    type: "comment",
    id: thread.id,
    anchor,
    text: "Why?",
    history: [{ author: "agent", text: "The order of these two calls matters." }],
  });
  comments.answer(thread.id, "Because the second one reads what the first one writes.");
  const saved = new Comments(dir).state().threads[0];
  assert.deepEqual(saved.messages.map((m) => m.author), ["agent", "user", "agent"]);
});

test("threads are numbered 1, 2, 3 apart from their messages, also after a file where they shared one count", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "mex-"));
  const comments = new Comments(dir);
  const first = comments.comment("One?", { anchor });
  comments.answer(first.id, "One.");
  const second = comments.open(anchor, "A remark.");
  assert.deepEqual([first.id, second.id], [1, 2]);
  assert.deepEqual([...first.messages, ...second.messages].map((m) => m.id), [1, 2, 3]);

  const old = await mkdtemp(path.join(tmpdir(), "mex-"));
  const message = (id: number) => ({ id, author: "user", text: "?", html: "", createdAt: "" });
  await writeFile(path.join(old, "threads.json"), JSON.stringify({ nextId: 6, threads: [{ id: 1, anchor, messages: [message(2)] }, { id: 3, anchor, messages: [message(4), message(5)] }] }));
  const third = new Comments(old).open(anchor, "A remark.");
  assert.deepEqual([third.id, third.messages[0].id], [4, 6]);
});
