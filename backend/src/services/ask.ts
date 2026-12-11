import db, { type DocumentRow, type LessonRow } from "../db.js";
import { chatStream, type ChatMessage } from "./llm.js";
import { plainNotes } from "./notes.js";

// "Ask": questions about a session, a document, or a whole subject, answered by the local model from the student's
// own transcripts and documents, with numbered references to where the answer came from.
//
// Retrieval is plain keyword scoring (BM25) over short passages. It needs no extra model, runs in a millisecond, and
// for questions about a course's own material ("what did she say about the Calvin cycle?") it finds the right
// passages as well as embeddings do.

export interface AskScope {
  lessonId?: number;
  documentId?: number;
  subjectId?: number | null;
}

interface Source {
  kind: "session" | "document";
  id: number;
  title: string;
  text: string;
}

export interface Passage {
  n: number;
  kind: "session" | "document";
  id: number;
  title: string;
  text: string;
}

const PASSAGE_CHARS = 1100;
// What fits in the context with the instructions, a few turns of chat and the answer.
const CONTEXT_CHARS = 22_000;

function lessonText(row: LessonRow) {
  const segments = db.prepare("SELECT text FROM segments WHERE lesson_id = ? ORDER BY seq").all(row.id) as { text: string }[];
  const transcript = segments.map((s) => s.text).join(" ");
  const notes = row.notes?.trim() ? `\n\nStudent's notes: ${plainNotes(row.notes)}` : "";
  return transcript + notes;
}

function titleOf(row: LessonRow) {
  if (row.title !== "Untitled lecture") return row.title;
  try {
    const topics = (JSON.parse(row.summary ?? "{}").topics ?? []) as string[];
    return topics.slice(0, 2).join(" · ") || row.title;
  } catch {
    return row.title;
  }
}

function sourcesFor(scope: AskScope): Source[] {
  const lessons: LessonRow[] = [];
  const docs: DocumentRow[] = [];
  if (scope.lessonId !== undefined) {
    const row = db.prepare("SELECT * FROM lessons WHERE id = ?").get(scope.lessonId) as unknown as LessonRow | undefined;
    if (row) lessons.push(row);
    docs.push(...(db.prepare("SELECT * FROM documents WHERE lesson_id = ? AND text IS NOT NULL").all(scope.lessonId) as unknown as DocumentRow[]));
  } else if (scope.documentId !== undefined) {
    const row = db.prepare("SELECT * FROM documents WHERE id = ? AND text IS NOT NULL").get(scope.documentId) as unknown as DocumentRow | undefined;
    if (row) docs.push(row);
  } else if (scope.subjectId !== undefined) {
    const where = scope.subjectId === null ? "subject_id IS NULL" : "subject_id = ?";
    const args = scope.subjectId === null ? [] : [scope.subjectId];
    lessons.push(...(db.prepare(`SELECT * FROM lessons WHERE ${where} AND status = 'done' ORDER BY created_at`).all(...args) as unknown as LessonRow[]));
    docs.push(...(db.prepare(`SELECT * FROM documents WHERE ${where} AND text IS NOT NULL ORDER BY created_at`).all(...args) as unknown as DocumentRow[]));
  }
  return [
    ...lessons.map((l) => ({ kind: "session" as const, id: l.id, title: titleOf(l), text: lessonText(l) })),
    ...docs.map((d) => ({ kind: "document" as const, id: d.id, title: d.name, text: d.text ?? "" })),
  ].filter((s) => s.text.trim());
}

/** Cuts a source into passages at sentence ends. */
function passagesOf(source: Source) {
  const out: string[] = [];
  const sentences = source.text.split(/(?<=[.!?])\s+|\n{2,}/);
  let current = "";
  for (const sentence of sentences) {
    if (current && current.length + sentence.length > PASSAGE_CHARS) {
      out.push(current.trim());
      current = "";
    }
    current += (current ? " " : "") + sentence;
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

const STOP = new Set(
  "a an the and or but of to in on at for with from by is are was were be been it this that these those what which who whom how why when where do does did can could should would will about into than then there their they them you your we our i me my he she his her its as if not no so also just".split(
    " "
  )
);
const tokens = (text: string) =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length > 1 && !STOP.has(t))
    .map((t) => t.replace(/(ies|es|s)$/, (m) => (m === "ies" ? "y" : "")));

/** The passages most relevant to the question, in the order they appear in their sources. */
export function retrieve(scope: AskScope, question: string): Passage[] {
  const sources = sourcesFor(scope);
  const all = sources.flatMap((s) => passagesOf(s).map((text, order) => ({ source: s, text, order })));
  let chosen = all;
  if (all.reduce((n, p) => n + p.text.length, 0) > CONTEXT_CHARS) {
    // BM25
    const docs = all.map((p) => tokens(p.text));
    const avg = docs.reduce((n, d) => n + d.length, 0) / Math.max(1, docs.length);
    const df = new Map<string, number>();
    for (const d of docs) for (const t of new Set(d)) df.set(t, (df.get(t) ?? 0) + 1);
    const q = [...new Set(tokens(question))];
    const scored = all.map((p, i) => {
      const counts = new Map<string, number>();
      for (const t of docs[i]) counts.set(t, (counts.get(t) ?? 0) + 1);
      let score = 0;
      for (const t of q) {
        const f = counts.get(t) ?? 0;
        if (!f) continue;
        const idf = Math.log(1 + (all.length - (df.get(t) ?? 0) + 0.5) / ((df.get(t) ?? 0) + 0.5));
        score += (idf * f * 2.2) / (f + 1.2 * (0.25 + 0.75 * (docs[i].length / avg)));
      }
      return { p, i, score };
    });
    scored.sort((a, b) => b.score - a.score);
    const picked: typeof scored = [];
    let size = 0;
    for (const s of scored) {
      if (size + s.p.text.length > CONTEXT_CHARS) break;
      picked.push(s);
      size += s.p.text.length;
    }
    chosen = picked.sort((a, b) => a.i - b.i).map((s) => s.p);
  }
  return chosen.map((p, i) => ({ n: i + 1, kind: p.source.kind, id: p.source.id, title: p.source.title, text: p.text }));
}

export function hasSources(scope: AskScope) {
  return sourcesFor(scope).length > 0;
}

// Earlier turns are kept to a budget so they never push the passages out of the context window.
const HISTORY_CHARS = 5000;
function recent(history: { role: "user" | "assistant"; content: string }[]) {
  const out: typeof history = [];
  let size = 0;
  for (const turn of history.slice(-6).reverse()) {
    const content = turn.content.slice(0, 2500);
    if (size + content.length > HISTORY_CHARS) break;
    out.unshift({ ...turn, content });
    size += content.length;
  }
  return out;
}

/** Streams the answer. `history` is the earlier turns of this conversation (question, answer, …). */
export function answer(question: string, passages: Passage[], history: { role: "user" | "assistant"; content: string }[], signal?: AbortSignal) {
  const context = passages.map((p) => `[${p.n}] (${p.kind}: ${p.title})\n${p.text}`).join("\n\n");
  const messages: ChatMessage[] = [
    {
      role: "system",
      content:
        "You are a patient study assistant helping a student with their own class material. Answer the student's question " +
        "using only the numbered passages below (lecture transcripts, their notes and course documents). Cite the passages " +
        "you used with their numbers in square brackets, like [2] or [1][4], right after the sentence they support. " +
        "If the passages don't contain the answer, say so plainly in one sentence and suggest what to look up; don't guess. " +
        "Be clear and concise: a short direct answer first, then detail only if useful. You may use **bold**, short bullet lists " +
        "and simple formulas. Transcripts come from speech recognition and may have misheard words; read past obvious errors.\n\n" +
        `Passages:\n${context}`,
    },
    ...recent(history),
    { role: "user", content: question },
  ];
  return chatStream({ messages, signal, temperature: 0.2, maxTokens: 900 });
}
