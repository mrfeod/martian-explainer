import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { RequestedChange, Thread } from "./types.ts";
import { anchorQuote, describeAnchor, openedByAgent } from "./anchor.ts";

export { describeAnchor, openedByAgent };

/** `threads.json` in a round directory: the comment threads of that round. */
export const THREADS_FILE = "threads.json";

export interface ThreadsFile {
  /** The id of the next message. A new thread takes the next number after its round's threads (see `Comments`). */
  nextId: number;
  threads: Thread[];
  /** The reviewer's final note, left when finishing the review. */
  note?: string;
}

export function readThreadsFile(roundDir: string): ThreadsFile {
  const file = path.join(roundDir, THREADS_FILE);
  if (!existsSync(file)) return { nextId: 1, threads: [] };
  return JSON.parse(readFileSync(file, "utf8"));
}

/** A line that notes a change at the end of an answer: `@change: …`, or `@change 2: …` about the noted change 2. */
const CHANGE_LINE = /^@change(?:\s+(\d+))?\s*:(.*)$/i;

/** What an answer does to the changes its thread has noted: adds one (no `id`), rewords one, or takes one back (`text` is null). */
export interface ChangeEdit {
  id?: number;
  text: string | null;
}

/**
 * An answer as its author wrote it -> the answer the reviewer reads and what
 * it notes for the final review note. The author ends the answer with a line
 * for each change to the code the reviewer has asked for in it:
 * `@change: <what to change>` notes a new one, `@change 2: <what to change>`
 * rewords the thread's change 2 and `@change 2: none` takes it back.
 */
export function splitChanges(answer: string): { text: string; edits: ChangeEdit[] } {
  const lines = answer.trimEnd().split("\n");
  const edits: ChangeEdit[] = [];
  let end = lines.length;
  for (; end > 0; end--) {
    const line = lines[end - 1].trim();
    const m = line.match(CHANGE_LINE);
    if (!m && line) break;
    if (!m) continue;
    const text = m[2].trim();
    const none = !text || /^none\.?$/i.test(text);
    if (m[1]) edits.unshift({ id: Number(m[1]), text: none ? null : text });
    else if (!none) edits.unshift({ text });
  }
  const text = lines.slice(0, end).join("\n").trimEnd();
  // An answer that is nothing but such lines is shown as it is: there is nothing else to show.
  return text ? { text, edits } : { text: answer, edits: [] };
}

/** The changes of a thread after `edits`. A new one gets the next number; an edit of a change that is not there adds it. */
export function applyChangeEdits(changes: RequestedChange[], edits: ChangeEdit[]): RequestedChange[] {
  let next = [...changes];
  for (const { id, text } of edits) {
    const known = id !== undefined && next.some((c) => c.id === id);
    if (text === null) next = next.filter((c) => c.id !== id);
    else if (known) next = next.map((c) => (c.id === id ? { id, text } : c));
    else next.push({ id: Math.max(0, ...next.map((c) => c.id)) + 1, text });
  }
  return next;
}

/** An answer being written, without the `@change` lines it may be ending with, however much of the last one is there. */
export function hideChanges(soFar: string): string {
  const lines = soFar.split("\n");
  const last = lines.at(-1)!.trim().toLowerCase();
  if (last && !last.startsWith("@change") && !"@change".startsWith(last)) return soFar;
  let end = lines.length - 1;
  while (end > 0 && (!lines[end - 1].trim() || CHANGE_LINE.test(lines[end - 1].trim()))) end--;
  const text = lines.slice(0, end).join("\n");
  return text.trim() ? text : soFar;
}

/** `01/3` or `1/3` -> round `01`, thread 3. */
export function parseThreadRef(text: string): { round: string; id: number } | null {
  const m = text.trim().match(/^(\d+)\/(\d+)$/);
  return m ? { round: m[1].padStart(2, "0"), id: Number(m[2]) } : null;
}

/**
 * The threads of a round, and its final note, as markdown for the agent:
 * `previous.md` and `mex threads`. The note is the list of changes to make,
 * so the reader is told what a thread's requested change is worth without it.
 */
export function formatThreads(round: string, threads: Thread[], note?: string): string {
  const ask = "tell the reviewer which ones those are and make none of them unless they confirm";
  const rule = !threads.some((t) => t.changes?.length)
    ? ""
    : note
      ? `\n_The final review note is the list of changes to make. A **requested change** of a thread below that the note does not cover, in whatever words, was taken out of the note by the reviewer: ${ask}._\n`
      : `_No final review note is saved for this round, so the reviewer has not confirmed the **requested changes** of the threads below: ${ask}._\n\n`;
  const final = note ? `### Final review note\n\n${note}\n${rule}` : rule;
  if (threads.length === 0) return final ? `${final}\nNo comments were left on the code or the text.\n` : "No comments were left.\n";
  const list = threads
    .map((t) => {
      const head = `### Thread ${round}/${t.id} · ${describeAnchor(t.anchor)}${openedByAgent(t) ? " · opened by the agent" : ""}`;
      const quoted = anchorQuote(t.anchor);
      const quote = quoted ? `\n> ${quoted.replace(/\n/g, "\n> ")}\n` : "";
      const messages = t.messages.map((m) => `**${m.author === "user" ? "reviewer" : "agent"}:** ${m.text}`).join("\n\n");
      const open = t.messages.at(-1)?.author === "user" ? "\n\n_(not answered)_" : "";
      const changes = (t.changes ?? []).map((c) => `\n\n**requested change:** ${c.text}`).join("");
      return `${head}\n${quote}\n${messages}${open}${changes}\n`;
    })
    .join("\n");
  return note ? `${final}\n${list}` : `${final}${list}`;
}
