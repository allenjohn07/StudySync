import { DatabaseSync } from "node:sqlite";

export type LessonStatus = "recording" | "processing" | "done" | "error";
export type LessonStage = "transcribing" | "summarizing" | null;

export interface LessonRow {
  id: number;
  title: string;
  status: LessonStatus;
  stage: LessonStage;
  transcript: string | null;
  summary: string | null; // JSON, see services/summarize.ts
  error: string | null;
  created_at: string;
  subject_id: number | null;
  // Added to the browser's piece numbers and timestamps after "continue this session", so the new
  // recording lands after the existing transcript instead of overwriting it.
  seq_offset: number;
  start_offset: number;
  /** "live" = recorded in the browser, "upload" = an audio file the student added. */
  source: string;
  /** 0–100 while a long job (an uploaded file, a long summary) is running; null otherwise. */
  progress: number | null;
  /** Generated flashcards and quiz (JSON, see services/study.ts); null until asked for. */
  study: string | null;
  /** Student's own notes on the session (plain text / Markdown). */
  notes: string | null;
  /** "markdown" once the notes were saved by the editor; null for older plain-text notes. */
  notes_format: string | null;
}

export interface SubjectRow {
  id: number;
  name: string;
  color: string;
  created_at: string;
}

export interface SegmentRow {
  seq: number;
  start_sec: number;
  text: string;
}

const db = new DatabaseSync(process.env.DB_PATH ?? "./studysync.db");

db.exec(`
  CREATE TABLE IF NOT EXISTS lessons (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'processing',
    stage TEXT,
    transcript TEXT,
    summary TEXT,
    error TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS segments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lesson_id INTEGER NOT NULL REFERENCES lessons(id),
    seq INTEGER NOT NULL,
    start_sec INTEGER NOT NULL,
    text TEXT NOT NULL
  )
`);

// A subject (or class) groups sessions, e.g. "Biology 101".
db.exec(`
  CREATE TABLE IF NOT EXISTS subjects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT 'gray',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )
`);

// Small app settings (e.g. whether due dates are written into Apple Calendar).
db.exec(`
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )
`);

// Course documents: slides, readings and handouts, filed under a subject (and optionally a session).
db.exec(`
  CREATE TABLE IF NOT EXISTS documents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    ext TEXT NOT NULL,
    size INTEGER NOT NULL,
    pages INTEGER,
    subject_id INTEGER REFERENCES subjects(id),
    lesson_id INTEGER REFERENCES lessons(id),
    status TEXT NOT NULL DEFAULT 'processing',
    progress INTEGER,
    text TEXT,
    summary TEXT,
    partial INTEGER NOT NULL DEFAULT 0,
    study TEXT,
    error TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )
`);

// Online lookups for "Learn more" (Wikipedia, Hacker News, arXiv), kept for a week so each topic is fetched once.
db.exec(`
  CREATE TABLE IF NOT EXISTS resource_cache (
    query TEXT PRIMARY KEY,
    json TEXT NOT NULL,
    fetched_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )
`);

// Flashcards for spaced repetition (Leitner boxes): every card of every study set, with when it is next due.
db.exec(`
  CREATE TABLE IF NOT EXISTS cards (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_kind TEXT NOT NULL,
    source_id INTEGER NOT NULL,
    front TEXT NOT NULL,
    back TEXT NOT NULL,
    box INTEGER NOT NULL DEFAULT 0,
    due_on TEXT NOT NULL DEFAULT (date('now', 'localtime')),
    reviews INTEGER NOT NULL DEFAULT 0,
    lapses INTEGER NOT NULL DEFAULT 0,
    last_reviewed_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )
`);
db.exec("CREATE INDEX IF NOT EXISTS cards_source ON cards (source_kind, source_id)");
db.exec("CREATE INDEX IF NOT EXISTS cards_due ON cards (due_on)");

// The latest study guide written for each subject ("unsorted" for sessions without one).
db.exec(`
  CREATE TABLE IF NOT EXISTS guides (
    subject_key TEXT PRIMARY KEY,
    markdown TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )
`);

export interface DocumentRow {
  id: number;
  name: string;
  ext: string;
  size: number;
  pages: number | null;
  subject_id: number | null;
  lesson_id: number | null;
  status: "processing" | "done" | "error";
  progress: number | null;
  text: string | null;
  summary: string | null;
  partial: number;
  study: string | null;
  error: string | null;
  created_at: string;
}

export function getSetting(key: string): string | null {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined;
  return row?.value ?? null;
}

export function setSetting(key: string, value: string | null) {
  if (value === null) db.prepare("DELETE FROM settings WHERE key = ?").run(key);
  else db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}

// Columns added after the first release: add them to databases created before they existed.
const lessonColumns = new Set(
  (db.prepare("PRAGMA table_info(lessons)").all() as unknown as { name: string }[]).map((c) => c.name)
);
const addColumn = (name: string, definition: string) => {
  if (!lessonColumns.has(name)) db.exec(`ALTER TABLE lessons ADD COLUMN ${name} ${definition}`);
};
addColumn("subject_id", "INTEGER REFERENCES subjects(id)");
addColumn("seq_offset", "INTEGER NOT NULL DEFAULT 0");
addColumn("start_offset", "INTEGER NOT NULL DEFAULT 0");
addColumn("source", "TEXT NOT NULL DEFAULT 'live'");
addColumn("progress", "INTEGER");
addColumn("study", "TEXT");
addColumn("notes", "TEXT");
addColumn("notes_format", "TEXT");

// A restart in the middle of a recording or processing would leave a lesson stuck forever. The cleanup below runs in
// one transaction; documents attached to a session that is removed stay, unattached (foreign keys are enforced).
db.exec("BEGIN");
try {
// A restart in the middle of a recording or processing would leave a lesson stuck forever.
// A session that already had a summary (it was being continued) goes back to how it was: the
// unfinished new part is dropped, the earlier transcript and summary are kept.
db.exec(`
  DELETE FROM segments WHERE id IN (
    SELECT s.id FROM segments s JOIN lessons l ON l.id = s.lesson_id
    WHERE l.summary IS NOT NULL AND l.status != 'done' AND s.seq >= l.seq_offset
  );
  UPDATE lessons SET status = 'done', stage = NULL, error = NULL WHERE summary IS NOT NULL AND status != 'done';
`);

// Failed sessions, and new ones a restart left stuck, are kept only if they have a transcript (an hour-long upload
// whose summary failed must not be lost): those become failed sessions that can be summarized again. Empty ones go.
db.exec(`
  UPDATE lessons SET status = 'error', stage = NULL,
    error = COALESCE(error, 'StudySync was closed before this session was finished. The transcript was saved.')
  WHERE status IN ('recording', 'processing') AND EXISTS (SELECT 1 FROM segments WHERE lesson_id = lessons.id);
  UPDATE documents SET lesson_id = NULL WHERE lesson_id IN (SELECT id FROM lessons WHERE status IN ('error', 'recording', 'processing'));
  DELETE FROM lessons WHERE status IN ('error', 'recording', 'processing')
    AND NOT EXISTS (SELECT 1 FROM segments WHERE lesson_id = lessons.id);
`);
db.exec("COMMIT");
} catch (err) {
  db.exec("ROLLBACK");
  throw err;
}

// A document whose summary was interrupted by a restart: it keeps its text, so it is marked failed and can be retried.
db.exec(`UPDATE documents SET status = 'error', progress = NULL, error = 'Interrupted by a restart' WHERE status = 'processing'`);

export default db;
