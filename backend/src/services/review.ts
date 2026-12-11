import db from "../db.js";

// Spaced repetition: each flashcard sits in a Leitner box. Answering it right moves it up a box and pushes the next
// review further out (1, 3, 7, 14, 30, 60 days); getting it wrong sends it back to box 0 to be seen again today.
// Simple, predictable, and good enough to beat cramming.

export type SourceKind = "lesson" | "document";
export type Grade = "again" | "good" | "easy";

const INTERVAL_DAYS = [0, 1, 3, 7, 14, 30, 60];
const MAX_BOX = INTERVAL_DAYS.length - 1;

export interface CardRow {
  id: number;
  source_kind: SourceKind;
  source_id: number;
  front: string;
  back: string;
  box: number;
  due_on: string;
  reviews: number;
  lapses: number;
}

/** A study set was (re)made: its cards replace the earlier ones of the same source (progress on cards that are kept word for word is preserved). */
export function syncCards(kind: SourceKind, id: number, cards: { front: string; back: string }[]) {
  const existing = db.prepare("SELECT * FROM cards WHERE source_kind = ? AND source_id = ?").all(kind, id) as unknown as CardRow[];
  const key = (c: { front: string; back: string }) => `${c.front.trim().toLowerCase()}\u0000${c.back.trim().toLowerCase()}`;
  const keep = new Map(existing.map((c) => [key(c), c]));
  db.exec("BEGIN");
  try {
    const kept = new Set<number>();
    for (const card of cards) {
      const old = keep.get(key(card));
      if (old) kept.add(old.id);
      else db.prepare("INSERT INTO cards (source_kind, source_id, front, back) VALUES (?, ?, ?, ?)").run(kind, id, card.front, card.back);
    }
    for (const old of existing) if (!kept.has(old.id)) db.prepare("DELETE FROM cards WHERE id = ?").run(old.id);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function deleteCards(kind: SourceKind, id: number) {
  db.prepare("DELETE FROM cards WHERE source_kind = ? AND source_id = ?").run(kind, id);
}

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const addDays = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

function titleOf(kind: SourceKind, id: number): { title: string; subjectId: number | null } {
  if (kind === "document") {
    const row = db.prepare("SELECT name, subject_id FROM documents WHERE id = ?").get(id) as { name: string; subject_id: number | null } | undefined;
    return { title: row?.name ?? "Document", subjectId: row?.subject_id ?? null };
  }
  const row = db.prepare("SELECT title, summary, subject_id FROM lessons WHERE id = ?").get(id) as
    | { title: string; summary: string | null; subject_id: number | null }
    | undefined;
  let title = row?.title ?? "Session";
  if (title === "Untitled lecture" && row?.summary) {
    try {
      title = ((JSON.parse(row.summary).topics ?? []) as string[]).slice(0, 2).join(" · ") || title;
    } catch {}
  }
  return { title, subjectId: row?.subject_id ?? null };
}

/** Cards due today or earlier (oldest first), optionally for one subject. */
export function dueCards(subjectId?: number | null, limit = 60) {
  const rows = db
    .prepare("SELECT * FROM cards WHERE due_on <= ? ORDER BY due_on, box, id LIMIT ?")
    .all(today(), 500) as unknown as CardRow[];
  return rows
    .map((c) => ({ c, src: titleOf(c.source_kind, c.source_id) }))
    .filter(({ src }) => subjectId === undefined || src.subjectId === subjectId)
    .slice(0, limit)
    .map(({ c, src }) => ({
      id: c.id,
      front: c.front,
      back: c.back,
      box: c.box,
      source: { kind: c.source_kind, id: c.source_id, title: src.title, subjectId: src.subjectId },
    }));
}

export function reviewStats() {
  const t = today();
  const row = db
    .prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN due_on <= ? THEN 1 ELSE 0 END) AS due,
              SUM(CASE WHEN box >= 3 THEN 1 ELSE 0 END) AS learned,
              SUM(CASE WHEN last_reviewed_at >= datetime('now', 'start of day') THEN 1 ELSE 0 END) AS reviewedToday
       FROM cards`
    )
    .get(t) as { total: number; due: number | null; learned: number | null; reviewedToday: number | null };
  return { total: row.total, due: row.due ?? 0, learned: row.learned ?? 0, reviewedToday: row.reviewedToday ?? 0 };
}

export function grade(cardId: number, g: Grade) {
  const card = db.prepare("SELECT * FROM cards WHERE id = ?").get(cardId) as unknown as CardRow | undefined;
  if (!card) return null;
  const box = g === "again" ? 0 : Math.min(MAX_BOX, card.box + (g === "easy" ? 2 : 1));
  const due = g === "again" ? today() : addDays(INTERVAL_DAYS[box]);
  db.prepare(
    "UPDATE cards SET box = ?, due_on = ?, reviews = reviews + 1, lapses = lapses + ?, last_reviewed_at = CURRENT_TIMESTAMP WHERE id = ?"
  ).run(box, due, g === "again" ? 1 : 0, cardId);
  return { id: cardId, box, dueOn: due };
}

/** Study sets made before review existed (or before an upgrade) get their cards once, at startup. */
export function backfillCards() {
  for (const kind of ["lesson", "document"] as const) {
    const table = kind === "lesson" ? "lessons" : "documents";
    const rows = db
      .prepare(`SELECT id, study FROM ${table} WHERE study IS NOT NULL AND id NOT IN (SELECT source_id FROM cards WHERE source_kind = ?)`)
      .all(kind) as { id: number; study: string }[];
    for (const row of rows) {
      try {
        syncCards(kind, row.id, JSON.parse(row.study).flashcards ?? []);
      } catch {
        // a study set that can't be read is skipped
      }
    }
  }
}
