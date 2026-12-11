import db from "../db.js";
import { chatStream } from "./llm.js";
import { plainNotes } from "./notes.js";

// A study guide for a whole subject: written by the local model from the summaries of every session and document
// in it (not the raw transcripts, so a whole term fits the context), in the order they happened.

const MAX_NOTES_CHARS = 30_000;

export const guideKey = (subjectId: number | null) => (subjectId === null ? "unsorted" : String(subjectId));

interface NoteBlock {
  date: string;
  text: string;
}

/** A stored summary as an object, or null when it can't be read (one bad row shouldn't break the whole guide). */
function parse(json: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(json);
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

const list = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);

function lessonNotes(subjectId: number | null): NoteBlock[] {
  const where = subjectId === null ? "subject_id IS NULL" : "subject_id = ?";
  const rows = db
    .prepare(`SELECT title, summary, notes, created_at FROM lessons WHERE ${where} AND status = 'done' AND summary IS NOT NULL ORDER BY created_at`)
    .all(...(subjectId === null ? [] : [subjectId])) as { title: string; summary: string; notes: string | null; created_at: string }[];
  return rows.flatMap((r) => {
    const s = parse(r.summary);
    if (!s) return [];
    const title = r.title === "Untitled lecture" ? list<string>(s.topics).slice(0, 2).join(" · ") || r.title : r.title;
    return {
      date: r.created_at,
      text: [
        `Lecture: ${title} (${r.created_at.slice(0, 10)})`,
        ...list<string>(s.keyPoints).map((p) => `- ${p}`),
        ...list<{ term: string; definition: string }>(s.keyTerms).map((k) => `- Term: ${k.term}: ${k.definition}`),
        ...list<{ title: string; dueDate: string | null }>(s.assignments).map((a) => `- Assignment: ${a.title}${a.dueDate ? ` (due ${a.dueDate})` : ""}`),
        ...list<string>(s.tasks).map((t) => `- To do: ${t}`),
        ...(r.notes?.trim() ? [`- Student's notes: ${plainNotes(r.notes).slice(0, 1500)}`] : []),
      ].join("\n"),
    };
  });
}

function documentNotes(subjectId: number | null): NoteBlock[] {
  const where = subjectId === null ? "subject_id IS NULL" : "subject_id = ?";
  const rows = db
    .prepare(`SELECT name, summary, created_at FROM documents WHERE ${where} AND summary IS NOT NULL ORDER BY created_at`)
    .all(...(subjectId === null ? [] : [subjectId])) as { name: string; summary: string; created_at: string }[];
  return rows.flatMap((r) => {
    const s = parse(r.summary);
    if (!s) return [];
    return {
      date: r.created_at,
      text: [
        `Document: ${r.name}`,
        typeof s.overview === "string" ? s.overview : "",
        ...list<string>(s.keyPoints).map((p) => `- ${p}`),
        ...list<{ term: string; definition: string }>(s.keyTerms).map((k) => `- Term: ${k.term}: ${k.definition}`),
      ].join("\n"),
    };
  });
}

/** All the notes of a subject, oldest first, trimmed evenly if a term's worth doesn't fit. */
export function subjectNotes(subjectId: number | null) {
  const blocks = [...lessonNotes(subjectId), ...documentNotes(subjectId)].sort((a, b) => a.date.localeCompare(b.date));
  const total = blocks.reduce((n, b) => n + b.text.length, 0);
  if (total <= MAX_NOTES_CHARS) return blocks.map((b) => b.text).join("\n\n");
  const share = Math.floor(MAX_NOTES_CHARS / blocks.length);
  return blocks.map((b) => b.text.slice(0, share)).join("\n\n");
}

export function writeGuide(subjectName: string, notes: string, signal?: AbortSignal) {
  return chatStream({
    signal,
    temperature: 0.25,
    maxTokens: 2800,
    // ~8k tokens of notes plus the guide itself don't fit the default context
    numCtx: 16384,
    messages: [
      {
        role: "system",
        content:
          `You write a study guide for the class "${subjectName}" from a student's own notes (lecture summaries and course documents). ` +
          "Write it in Markdown, structured for revising before an exam:\n" +
          "## Big picture — 2 to 4 sentences on what the course has covered so far and how it fits together.\n" +
          "## Topics — one ### heading per major theme, in the order taught, each with the essential facts, definitions, " +
          "formulas and cause-and-effect as short bullet points (bold the key term in each bullet).\n" +
          "## Key terms — a bullet list of the most important terms with one-line definitions.\n" +
          "## Practice questions — 6 to 10 exam-style questions that test understanding, not recall of trivia (no answers).\n" +
          "## Deadlines and to-dos — only if the notes mention any.\n" +
          "Use only what the notes say; never add outside facts. Be concise: no filler, no introductions, no closing remarks.",
      },
      { role: "user", content: notes },
    ],
  });
}

export function savedGuide(subjectId: number | null) {
  return (
    (db.prepare("SELECT markdown, created_at FROM guides WHERE subject_key = ?").get(guideKey(subjectId)) as
      | { markdown: string; created_at: string }
      | undefined) ?? null
  );
}

export function saveGuide(subjectId: number | null, markdown: string) {
  db.prepare(
    "INSERT INTO guides (subject_key, markdown, created_at) VALUES (?, ?, CURRENT_TIMESTAMP) ON CONFLICT(subject_key) DO UPDATE SET markdown = excluded.markdown, created_at = excluded.created_at"
  ).run(guideKey(subjectId), markdown);
}
