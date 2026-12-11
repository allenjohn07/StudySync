import { Hono } from "hono";
import { z } from "zod";
import db, { type LessonRow, type SegmentRow } from "../db.js";
import { scheduleAppleSync } from "../services/apple-calendar.js";
import { mergeSummaries } from "../services/merge.js";
import { summarize, type Summary } from "../services/summarize.js";
import { DEFAULT_TITLE, titleFromSummary } from "../services/titles.js";
import { createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { bodyLimit } from "hono/body-limit";
import { PIECE_SECONDS, joinSegments, splitAudio, transcribe, transcribePiece, warmUpWhisper, type TimedText } from "../services/transcribe.js";
import { streamStudySet } from "./study-stream.js";
import { enqueue, enqueueLive, liveIdle } from "../services/queue.js";
import { lessonMarkdown } from "../services/export.js";
import { ankiTsv, makeStudySet } from "../services/study.js";
import { deleteCards, syncCards } from "../services/review.js";

const lessons = new Hono();

function findLesson(id: number) {
  return db.prepare("SELECT * FROM lessons WHERE id = ?").get(id) as unknown as LessonRow | undefined;
}

function findSegments(id: number) {
  return db
    .prepare("SELECT seq, start_sec, text FROM segments WHERE lesson_id = ? ORDER BY seq")
    .all(id) as unknown as SegmentRow[];
}


function serialize(row: LessonRow, withSegments = true) {
  const summary = row.summary ? JSON.parse(row.summary) : null;
  return {
    id: row.id,
    title: row.title === DEFAULT_TITLE ? titleFromSummary(summary?.topics) : row.title,
    status: row.status,
    stage: row.stage,
    transcript: row.transcript,
    segments: withSegments ? findSegments(row.id).map((s) => ({ seq: s.seq, start: s.start_sec, text: s.text })) : [],
    summary,
    error: row.error,
    subjectId: row.subject_id,
    source: row.source ?? "live",
    progress: row.progress,
    notes: row.notes ?? "",
    notesFormat: row.notes_format === "markdown" ? "markdown" : "text",
    hasStudy: !!row.study,
    // SQLite stores UTC without a zone marker; make it explicit for the browser.
    createdAt: `${row.created_at.replace(" ", "T")}Z`,
  };
}

function subjectName(id: number | null) {
  if (id === null) return null;
  return (db.prepare("SELECT name FROM subjects WHERE id = ?").get(id) as { name: string } | undefined)?.name ?? null;
}

/**
 * What Whisper is told came just before a piece: the class name and the end of the previous line. It spells course
 * terms consistently and carries a sentence across the cut between two pieces.
 */
function whisperPrompt(lessonId: number, seq: number) {
  const lesson = findLesson(lessonId);
  const subject = subjectName(lesson?.subject_id ?? null);
  const previous = db
    .prepare("SELECT text FROM segments WHERE lesson_id = ? AND seq < ? ORDER BY seq DESC LIMIT 1")
    .get(lessonId, seq) as { text: string } | undefined;
  const tail = previous?.text.split(" ").slice(-30).join(" ") ?? "";
  return [subject ? `${subject} lecture.` : "", tail].filter(Boolean).join(" ") || undefined;
}

// Whisper marks silence/noise with tags like [BLANK_AUDIO] or (music); drop those.
// It also tends to invent short phrases like "you" or "Thank you." over silence; drop those too.
const SILENCE_HALLUCINATIONS = /^(you|thank you|thanks|thanks for watching|bye|okay)[.!\s]*$/i;

function cleanText(text: string) {
  const cleaned = text.replace(/\[[^\]]*\]/g, " ").replace(/\s+/g, " ").trim();
  if (/^\(.*\)$/.test(cleaned) || SILENCE_HALLUCINATIONS.test(cleaned)) return "";
  return cleaned;
}

// While recording, the browser sends a growing preview of the current piece every second ("interim"),
// then the finished piece ("final"). Only the newest request for a piece is worth transcribing.
const latestRequest = new Map<string, number>();
const finalized = new Set<string>();

function saveSegment(lessonId: number, seq: number, start: number, text: string) {
  const existing = db.prepare("SELECT id FROM segments WHERE lesson_id = ? AND seq = ?").get(lessonId, seq) as
    | { id: number }
    | undefined;
  if (!text) {
    if (existing) db.prepare("DELETE FROM segments WHERE id = ?").run(existing.id);
  } else if (existing) {
    db.prepare("UPDATE segments SET text = ?, start_sec = ? WHERE id = ?").run(text, start, existing.id);
  } else {
    db.prepare("INSERT INTO segments (lesson_id, seq, start_sec, text) VALUES (?, ?, ?, ?)").run(
      lessonId,
      seq,
      start,
      text
    );
  }
}

async function transcribeChunk(
  lessonId: number,
  seq: number,
  start: number,
  audio: Buffer,
  isFinal: boolean,
  version: number
) {
  const key = `${lessonId}:${seq}`;
  // Superseded by a newer preview, or the piece is already final: skip the work.
  if (!isFinal && (finalized.has(key) || latestRequest.get(key) !== version)) return { skipped: true, text: "" };

  try {
    const text = cleanText(await transcribe(audio, { prompt: whisperPrompt(lessonId, seq), accurate: isFinal }));
    saveSegment(lessonId, seq, start, text);
    return { skipped: false, text };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`Lesson ${lessonId} chunk ${seq} (${isFinal ? "final" : "preview"}) failed:`, message);
    // A failed preview is harmless (the final piece covers it); only real failures are shown to the user.
    if (isFinal) db.prepare("UPDATE lessons SET error = ? WHERE id = ?").run(message, lessonId);
    return { skipped: false, text: null };
  } finally {
    if (isFinal) {
      finalized.add(key);
      latestRequest.delete(key);
    }
  }
}

// The current summary job of each lesson. A newer job (a retry) cancels the older one, and only the newest
// is allowed to write its result, so a cancelled job can never overwrite a retry.
interface Run {
  controller: AbortController;
}
const runs = new Map<number, Run>();

function startRun(id: number): Run {
  runs.get(id)?.controller.abort();
  const run = { controller: new AbortController() };
  runs.set(id, run);
  return run;
}

/** A summary saved earlier, read leniently (summaries from before `dueText` existed don't have it). */
function storedSummary(json: string | null): Summary | null {
  if (!json) return null;
  try {
    const raw = JSON.parse(json);
    return {
      topics: raw.topics ?? [],
      keyPoints: raw.keyPoints ?? [],
      assignments: (raw.assignments ?? []).map((a: { title: string; dueDate?: string | null; dueText?: string | null }) => ({
        title: a.title,
        dueText: a.dueText ?? null,
        dueDate: a.dueDate ?? null,
      })),
      tasks: raw.tasks ?? [],
      studyTip: raw.studyTip ?? "",
      keyTerms: raw.keyTerms ?? [],
    };
  } catch {
    return null;
  }
}

async function summarizeLesson(id: number, run: Run) {
  const isCurrent = () => runs.get(id) === run;
  try {
    const lesson = findLesson(id);
    const segments = findSegments(id);
    const transcript = segments.map((s) => s.text).join(" ");
    if (!transcript) throw new Error(lesson?.error ?? "No speech was detected in the recording");

    // A continued session already has a summary for everything before `seq_offset`: summarize only the new
    // part and fold it in, rather than writing the whole summary again.
    const previous = lesson && lesson.seq_offset > 0 ? storedSummary(lesson.summary) : null;
    const newPart = previous
      ? segments
          .filter((s) => s.seq >= lesson!.seq_offset)
          .map((s) => s.text)
          .join(" ")
      : transcript;

    db.prepare("UPDATE lessons SET transcript = ?, stage = 'summarizing' WHERE id = ?").run(transcript, id);

    const subject = subjectName(lesson?.subject_id ?? null);
    const context = subject ? `This lecture is from the class "${subject}".` : undefined;
    const onProgress = (done: number, total: number) => {
      if (isCurrent()) db.prepare("UPDATE lessons SET progress = ? WHERE id = ?").run(Math.round((done / total) * 100), id);
    };

    let summary: Summary;
    if (previous && !newPart) {
      summary = previous; // nothing new was said: keep the summary as it was
    } else {
      const fresh = await summarize(newPart, run.controller.signal, context, onProgress);
      summary = previous ? mergeSummaries(previous, fresh, newPart) : fresh;
    }
    if (!isCurrent()) return;

    // The title is left alone: a name the student gave is kept, and an unnamed session is named after
    // its topics when it is sent out (see serialize), so a continued session gets a fresh name too.
    // the flashcards and quiz were made from the old summary: they're written again when next asked for
    db.prepare("UPDATE lessons SET summary = ?, status = 'done', stage = NULL, error = NULL, progress = NULL, study = NULL WHERE id = ?").run(
      JSON.stringify(summary),
      id
    );
    scheduleAppleSync(); // new or changed due dates
  } catch (err) {
    if (!isCurrent()) return;
    const message = err instanceof Error ? err.message : String(err);
    console.error(`Lesson ${id} failed:`, message);
    db.prepare("UPDATE lessons SET status = 'error', stage = NULL, progress = NULL, error = ? WHERE id = ?").run(message, id);
  } finally {
    if (isCurrent()) runs.delete(id);
  }
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

// What the student can edit once a summary exists: wording of anything the model got wrong, and due dates
// (including filling one in that was never caught, or clearing one that was wrong).
const editSummarySchema = z.object({
  topics: z.array(z.string().trim().min(1).max(200)).max(50),
  keyPoints: z.array(z.string().trim().min(1).max(500)).max(50),
  assignments: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(200),
        dueDate: z.string().regex(ISO_DATE).nullable(),
        dueText: z.string().nullable().optional(),
      })
    )
    .max(50),
  tasks: z.array(z.string().trim().min(1).max(300)).max(50),
  studyTip: z.string().trim().max(2000),
  // optional: the editor doesn't show the glossary, so an edit without it keeps the one there was
  keyTerms: z
    .array(z.object({ term: z.string().trim().min(1).max(200), definition: z.string().trim().min(1).max(1000) }))
    .max(50)
    .optional(),
});

// Edit the summary by hand: the model can get wording or a due date wrong, so the student can fix it directly.
// Due dates flow straight into the calendar feed and Apple Calendar sync, both read live from this column.
lessons.patch("/:id/summary", async (c) => {
  const id = Number(c.req.param("id"));
  const lesson = findLesson(id);
  if (!lesson) return c.json({ error: "Lesson not found" }, 404);
  if (!lesson.summary) return c.json({ error: "This session has no summary yet" }, 409);

  const parsed = editSummarySchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: "Invalid summary" }, 400);

  const keyTerms = parsed.data.keyTerms ?? storedSummary(lesson.summary)?.keyTerms ?? [];
  db.prepare("UPDATE lessons SET summary = ? WHERE id = ?").run(JSON.stringify({ ...parsed.data, keyTerms }), id);
  scheduleAppleSync(); // a due date may have been added, changed, or removed
  return c.json(serialize(findLesson(id)!));
});

const subjectExists = (id: number) => !!db.prepare("SELECT 1 FROM subjects WHERE id = ?").get(id);

const createSchema = z.object({
  subjectId: z.number().int().nullable().optional(),
  title: z.string().trim().max(80).optional(),
});

// Start a lesson, optionally filed under a subject and with a name; the browser then sends short audio
// chunks while recording. Without a name, the session is named after its topics once summarized.
lessons.post("/", async (c) => {
  const parsed = createSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: "Invalid session details" }, 400);
  const subjectId = parsed.data.subjectId ?? null;
  if (subjectId !== null && !subjectExists(subjectId)) return c.json({ error: "Subject not found" }, 404);

  const { lastInsertRowid } = db
    .prepare("INSERT INTO lessons (title, status, subject_id) VALUES (?, 'recording', ?)")
    .run(parsed.data.title || DEFAULT_TITLE, subjectId);
  warmUpWhisper(); // load the speech model now, so the first words aren't slow
  return c.json({ id: Number(lastInsertRowid) }, 201);
});

// ─── uploaded recordings ─────────────────────────────────────────────────────────────────────────────────────────

const AUDIO_EXTENSIONS = new Set([".mp3", ".m4a", ".wav", ".aac", ".ogg", ".oga", ".opus", ".flac", ".webm", ".mp4", ".mov", ".mkv", ".aiff", ".aif", ".caf", ".wma", ".amr", ".3gp"]);
const MAX_UPLOAD_BYTES = 500 * 1024 * 1024; // 500 MB: hours of audio, or a lecture video

/**
 * Whisper's segments are a few seconds each; the transcript reads better in lines of a sentence or two. Joins them
 * into lines that end at a sentence end after at least ~12 s (or at 40 s regardless).
 */
function toLines(segments: TimedText[]): TimedText[] {
  const lines: TimedText[] = [];
  let current: TimedText | null = null;
  for (const seg of segments) {
    if (!current) current = { ...seg };
    else {
      current.text += seg.text;
      current.end = seg.end;
    }
    const length = current.end - current.start;
    if ((length >= 12 && /[.!?]["')\]]?\s*$/.test(current.text)) || length >= 40) {
      lines.push(current);
      current = null;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/**
 * Transcribes an uploaded file piece by piece (each piece is its own job in the queue, so a live recording is never
 * stuck behind a long upload), then writes the summary.
 */
async function processUpload(id: number, file: string, dir: string, run: Run) {
  const isCurrent = () => runs.get(id) === run;
  try {
    const pieces = await enqueue(() => (isCurrent() ? splitAudio(file, dir, run.controller.signal) : Promise.resolve([])));
    if (!isCurrent()) return;
    await rm(file, { force: true });
    if (!pieces.length) throw new Error("No audio was found in this file");

    let seq = 0;
    for (const [i, piece] of pieces.entries()) {
      if (!isCurrent() || !findLesson(id)) return;
      const offset = i * PIECE_SECONDS;
      const segments = await enqueue(() =>
        isCurrent() ? transcribePiece(piece, { prompt: whisperPrompt(id, seq), signal: run.controller.signal }) : Promise.resolve([])
      );
      await rm(piece, { force: true });
      if (!isCurrent() || !findLesson(id)) return; // cancelled while this piece was being transcribed
      for (const line of toLines(segments)) {
        const text = cleanText(joinSegments([line]));
        if (text) saveSegment(id, seq++, Math.floor(offset + line.start), text);
      }
      db.prepare("UPDATE lessons SET progress = ? WHERE id = ?").run(Math.round(((i + 1) / pieces.length) * 100), id);
    }
    if (!isCurrent() || !findLesson(id)) return;
    db.prepare("UPDATE lessons SET progress = NULL WHERE id = ?").run(id);
    await enqueue(() => summarizeLesson(id, run));
  } catch (err) {
    if (!isCurrent()) return;
    const message = err instanceof Error ? err.message : String(err);
    console.error(`Upload ${id} failed:`, message);
    db.prepare("UPDATE lessons SET status = 'error', stage = NULL, progress = NULL, error = ? WHERE id = ?").run(message, id);
    if (isCurrent()) runs.delete(id);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// Add a recording made elsewhere (a phone voice memo, a lecture video): it is transcribed and summarized like a
// live one. Answers at once with the new session's id; its status and progress are then polled.
lessons.post(
  "/upload",
  bodyLimit({ maxSize: MAX_UPLOAD_BYTES, onError: (c) => c.json({ error: "That file is too large (the limit is 500 MB)" }, 413) }),
  async (c) => {
    const form = await c.req.parseBody();
    const file = form["file"];
    if (!(file instanceof File) || file.size === 0) return c.json({ error: "Choose an audio or video file" }, 400);
    const ext = extname(file.name).toLowerCase();
    if (!AUDIO_EXTENSIONS.has(ext) && !file.type.startsWith("audio/") && !file.type.startsWith("video/")) {
      return c.json({ error: "That doesn't look like an audio or video file" }, 400);
    }
    const rawSubject = form["subjectId"];
    const subjectId = typeof rawSubject === "string" && rawSubject !== "" ? Number(rawSubject) : null;
    if (subjectId !== null && (!Number.isInteger(subjectId) || !subjectExists(subjectId))) {
      return c.json({ error: "Subject not found" }, 404);
    }
    const title = typeof form["title"] === "string" ? form["title"].trim().slice(0, 80) : "";

    // the extension is only kept if it's a known one (never a path from the client)
    const dir = await mkdtemp(join(tmpdir(), "studysync-upload-"));
    const path = join(dir, `upload${AUDIO_EXTENSIONS.has(ext) ? ext : ""}`);
    // streamed to disk rather than copied into another buffer: the file can be hundreds of megabytes
    await pipeline(Readable.fromWeb(file.stream() as import("node:stream/web").ReadableStream), createWriteStream(path));

    const { lastInsertRowid } = db
      .prepare(
        "INSERT INTO lessons (title, status, stage, subject_id, source, progress) VALUES (?, 'processing', 'transcribing', ?, 'upload', 0)"
      )
      .run(title || DEFAULT_TITLE, subjectId);
    const id = Number(lastInsertRowid);
    const run = startRun(id);
    void processUpload(id, path, dir, run);
    return c.json({ id }, 201);
  }
);

// ─── study tools ─────────────────────────────────────────────────────────────────────────────────────────────────

lessons.get("/:id/study", (c) => {
  const row = findLesson(Number(c.req.param("id")));
  if (!row) return c.json({ error: "Lesson not found" }, 404);
  return c.json(row.study ? JSON.parse(row.study) : null);
});

// Flashcards and a practice quiz from the session's summary and transcript (written again on each request), streamed.
lessons.post("/:id/study", (c) => {
  const id = Number(c.req.param("id"));
  const row = findLesson(id);
  if (!row) return c.json({ error: "Lesson not found" }, 404);
  const summary = storedSummary(row.summary);
  if (row.status !== "done" || !summary) return c.json({ error: "Wait until the summary is written" }, 409);
  const transcript = findSegments(id).map((s) => s.text).join(" ");
  const notes = [
    ...summary.topics.map((t) => `Topic: ${t}`),
    ...summary.keyPoints,
    ...summary.keyTerms.map((k) => `${k.term}: ${k.definition}`),
  ].join("\n");
  return streamStudySet(c, async (onProgress) => {
    const set = await enqueue(() => makeStudySet("lecture", notes, transcript, undefined, onProgress));
    if (!findLesson(id)) return null;
    db.prepare("UPDATE lessons SET study = ? WHERE id = ?").run(JSON.stringify(set), id);
    syncCards("lesson", id, set.flashcards);
    return set;
  });
});

// Flashcards as a file Anki or Quizlet can import.
lessons.get("/:id/flashcards.txt", (c) => {
  const row = findLesson(Number(c.req.param("id")));
  if (!row?.study) return c.json({ error: "No flashcards yet" }, 404);
  const title = serialize(row, false).title.replace(/[^\p{L}\p{N} _-]+/gu, "").trim().slice(0, 60) || "session";
  return c.body(ankiTsv(JSON.parse(row.study).flashcards), 200, {
    "Content-Type": "text/plain; charset=utf-8",
    "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(title)}%20flashcards.txt`,
  });
});

// The student's own notes on a session, kept next to the generated summary.
lessons.put("/:id/notes", async (c) => {
  const id = Number(c.req.param("id"));
  if (!findLesson(id)) return c.json({ error: "Lesson not found" }, 404);
  const parsed = z
    .object({ notes: z.string().max(100_000), format: z.enum(["markdown", "text"]).optional() })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: "Invalid notes" }, 400);
  db.prepare("UPDATE lessons SET notes = ?, notes_format = ? WHERE id = ?").run(
    parsed.data.notes,
    parsed.data.format === "markdown" ? "markdown" : null,
    id
  );
  return c.json({ ok: true });
});

// Everything about a session as one Markdown file: summary, the student's notes, and the transcript.
lessons.get("/:id/export.md", (c) => {
  const id = Number(c.req.param("id"));
  const row = findLesson(id);
  if (!row) return c.json({ error: "Lesson not found" }, 404);
  const data = serialize(row);
  const markdown = lessonMarkdown({ ...data, subject: subjectName(row.subject_id) });
  const name = (data.title || "session").replace(/[^\p{L}\p{N} _-]+/gu, "").trim().slice(0, 60) || "session";
  return c.body(markdown, 200, {
    "Content-Type": "text/markdown; charset=utf-8",
    "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}.md`,
  });
});

// Continue a finished session: the new recording is added after its transcript, and the summary is
// written again from the whole thing when it stops.
lessons.post("/:id/resume", (c) => {
  const id = Number(c.req.param("id"));
  const lesson = findLesson(id);
  if (!lesson) return c.json({ error: "Lesson not found" }, 404);
  if (lesson.status !== "done") return c.json({ error: "Only a finished session can be continued" }, 409);

  const last = db
    .prepare("SELECT MAX(seq) AS seq, MAX(start_sec) AS start FROM segments WHERE lesson_id = ?")
    .get(id) as unknown as { seq: number | null; start: number | null };
  const seqOffset = (last.seq ?? -1) + 1;
  // The last piece started at `start` and lasted up to a few seconds; leave room for it.
  const startOffset = last.start === null ? 0 : last.start + 5;
  db.prepare(
    "UPDATE lessons SET status = 'recording', stage = NULL, error = NULL, seq_offset = ?, start_offset = ? WHERE id = ?"
  ).run(seqOffset, startOffset, id);
  return c.json({ id });
});

const updateSchema = z.object({
  subjectId: z.number().int().nullable().optional(),
  title: z.string().trim().max(80).optional(),
});

// Rename a session or move it to another subject (null = unsorted).
lessons.patch("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!findLesson(id)) return c.json({ error: "Lesson not found" }, 404);
  const parsed = updateSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: "Invalid session details" }, 400);
  const { subjectId, title } = parsed.data;
  if (subjectId !== undefined) {
    if (subjectId !== null && !subjectExists(subjectId)) return c.json({ error: "Subject not found" }, 404);
    db.prepare("UPDATE lessons SET subject_id = ? WHERE id = ?").run(subjectId, id);
  }
  if (title !== undefined) db.prepare("UPDATE lessons SET title = ? WHERE id = ?").run(title || DEFAULT_TITLE, id);
  scheduleAppleSync(); // calendar events name the session and its subject
  return c.json(serialize(findLesson(id)!, false));
});

lessons.post("/:id/chunks", async (c) => {
  const id = Number(c.req.param("id"));
  const lesson = findLesson(id);
  if (!lesson) return c.json({ error: "Lesson not found" }, 404);
  if (lesson.status !== "recording") return c.json({ error: "Lesson is no longer recording" }, 409);

  const form = await c.req.parseBody();
  const audio = form["audio"];
  const rawSeq = Number(form["seq"]);
  const rawStart = Number(form["start"]);
  if (!(audio instanceof File) || audio.size === 0 || !Number.isInteger(rawSeq) || !Number.isFinite(rawStart)) {
    return c.json({ error: "Send multipart fields 'audio', 'seq' and 'start'" }, 400);
  }

  const isFinal = form["final"] !== "0";
  // A continued session numbers its new pieces after the ones it already has.
  const seq = rawSeq + lesson.seq_offset;
  const start = Math.max(0, Math.floor(rawStart)) + lesson.start_offset;
  const key = `${id}:${seq}`;
  const version = (latestRequest.get(key) ?? 0) + 1;
  latestRequest.set(key, version);

  const buffer = Buffer.from(await audio.arrayBuffer());
  const result = await enqueueLive(() => transcribeChunk(id, seq, start, buffer, isFinal, version));
  return c.json({ seq, start, final: isFinal, ...result });
});

// Queued after the pending chunks, so it always sees the full transcript.
lessons.post("/:id/finish", (c) => {
  const id = Number(c.req.param("id"));
  const lesson = findLesson(id);
  if (!lesson) return c.json({ error: "Lesson not found" }, 404);
  if (lesson.status !== "recording") return c.json({ error: "Lesson already finished" }, 409);

  db.prepare("UPDATE lessons SET status = 'processing', stage = 'transcribing' WHERE id = ?").run(id);
  const run = startRun(id);
  // after the last live pieces, which have their own line (see enqueueLive)
  enqueue(async () => {
    await liveIdle();
    return summarizeLesson(id, run);
  });
  return c.json({ ok: true });
});

// Write the summary again from the saved transcript: for a failed summary, or one that is stuck.
lessons.post("/:id/resummarize", (c) => {
  const id = Number(c.req.param("id"));
  const lesson = findLesson(id);
  if (!lesson) return c.json({ error: "Lesson not found" }, 404);
  const stuck = lesson.status === "processing" && lesson.stage === "summarizing";
  if (lesson.status !== "error" && !stuck) return c.json({ error: "Nothing to retry for this session" }, 409);
  if (findSegments(id).length === 0) return c.json({ error: "Nothing was transcribed in this session" }, 409);

  db.prepare("UPDATE lessons SET status = 'processing', stage = 'summarizing', error = NULL WHERE id = ?").run(id);
  const run = startRun(id); // cancels a stuck attempt so it stops blocking the queue
  enqueue(() => summarizeLesson(id, run));
  return c.json({ ok: true });
});

lessons.get("/", (c) => {
  // A failed session is listed only if there is something to keep: an earlier summary (a continued session) or a
  // transcript, which can be summarized again. One with neither stays reachable by id just long enough to show its error.
  const rows = db
    .prepare(
      "SELECT * FROM lessons WHERE status != 'error' OR summary IS NOT NULL OR EXISTS (SELECT 1 FROM segments WHERE lesson_id = lessons.id) ORDER BY created_at DESC, id DESC"
    )
    .all() as unknown as LessonRow[];
  return c.json(rows.map((row) => serialize(row, false)));
});

lessons.get("/:id", (c) => {
  const row = findLesson(Number(c.req.param("id")));
  if (!row) return c.json({ error: "Lesson not found" }, 404);
  return c.json(serialize(row));
});

// Clear everything: removes every session and its transcript lines. Refuses while one is still being
// recorded or processed, since those still have work queued.
lessons.delete("/", (c) => {
  const busy = db.prepare("SELECT COUNT(*) AS n FROM lessons WHERE status IN ('recording', 'processing')").get() as unknown as {
    n: number;
  };
  if (busy.n > 0) return c.json({ error: "Wait for the current session to finish before clearing" }, 409);

  const total = db.prepare("SELECT COUNT(*) AS n FROM lessons").get() as unknown as { n: number };
  db.exec("UPDATE documents SET lesson_id = NULL; DELETE FROM cards WHERE source_kind = 'lesson'; DELETE FROM segments; DELETE FROM lessons;");
  scheduleAppleSync();
  return c.json({ deleted: total.n });
});

lessons.delete("/:id", (c) => {
  const id = Number(c.req.param("id"));
  const lesson = findLesson(id);
  if (!lesson) return c.json({ error: "Lesson not found" }, 404);
  // An upload that is still being transcribed can be cancelled: its remaining pieces are skipped.
  const cancellable = lesson.status === "processing" && lesson.source === "upload" && lesson.stage === "transcribing";
  if (cancellable) {
    runs.get(id)?.controller.abort();
    runs.delete(id);
  }
  // Summarizing may still be queued for it; wait until it settles. (A "recording" one can be removed,
  // e.g. after a page refresh left it stuck.)
  if (lesson.status === "processing" && !cancellable) {
    return c.json({ error: "Wait for this session to finish before deleting it" }, 409);
  }

  db.prepare("UPDATE documents SET lesson_id = NULL WHERE lesson_id = ?").run(id);
  deleteCards("lesson", id);
  db.prepare("DELETE FROM segments WHERE lesson_id = ?").run(id);
  db.prepare("DELETE FROM lessons WHERE id = ?").run(id);
  scheduleAppleSync();
  return c.body(null, 204);
});

export default lessons;
