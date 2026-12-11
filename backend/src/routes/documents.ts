import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { existsSync, mkdirSync } from "node:fs";
import { createWriteStream } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { extname, join, resolve } from "node:path";
import { z } from "zod";
import db, { type DocumentRow } from "../db.js";
import { DOCUMENT_TYPES, extract } from "../services/extract.js";
import { enqueue } from "../services/queue.js";
import { deleteCards, syncCards } from "../services/review.js";
import { ankiTsv, makeStudySet, summarizeDocument, type DocumentSummary } from "../services/study.js";

// Course documents (slides, readings, handouts): uploaded, their text extracted, and a study summary written by
// the local model. The original file is kept on disk so it can be opened again.

const documents = new Hono();

const UPLOADS_DIR = resolve(process.env.UPLOADS_DIR ?? "./uploads", "documents");
mkdirSync(UPLOADS_DIR, { recursive: true });
const MAX_BYTES = 100 * 1024 * 1024;

// Files are stored by id and a known extension only, never under a name that came from the browser.
const filePath = (row: Pick<DocumentRow, "id" | "ext">) => join(UPLOADS_DIR, `${row.id}${row.ext}`);

const find = (id: number) => db.prepare("SELECT * FROM documents WHERE id = ?").get(id) as unknown as DocumentRow | undefined;

function serialize(row: DocumentRow, full = false) {
  return {
    id: row.id,
    name: row.name,
    ext: row.ext.replace(".", ""),
    size: row.size,
    pages: row.pages,
    subjectId: row.subject_id,
    lessonId: row.lesson_id,
    status: row.status,
    progress: row.progress,
    summary: row.summary ? (JSON.parse(row.summary) as DocumentSummary) : null,
    partial: !!row.partial,
    hasStudy: !!row.study,
    error: row.error,
    words: row.text ? row.text.split(/\s+/).length : 0,
    // the full text only when one document is opened (it can be long)
    ...(full ? { text: row.text ?? "" } : {}),
    createdAt: `${row.created_at.replace(" ", "T")}Z`,
  };
}

// The newest summary job per document; a retry cancels the one before it.
const runs = new Map<number, AbortController>();

async function readDocument(id: number) {
  runs.get(id)?.abort();
  const controller = new AbortController();
  runs.set(id, controller);
  const isCurrent = () => runs.get(id) === controller;
  try {
    const row = find(id);
    if (!row) return;
    let text = row.text;
    if (!text) {
      const extracted = await extract(await readFile(filePath(row)), row.ext);
      text = extracted.text;
      if (!find(id)) return;
      db.prepare("UPDATE documents SET text = ?, pages = ? WHERE id = ?").run(text, extracted.pages, id);
    }
    if (text.replace(/\[Page \d+\]|Slide \d+/g, "").trim().length < 40) {
      throw new Error(
        row.ext === ".pdf"
          ? "No text was found in this PDF. It may be a scan (pictures of pages), which can't be read yet."
          : "No text was found in this file."
      );
    }
    const { summary, partial } = await enqueue(() =>
      summarizeDocument(text, row.name, controller.signal, (done, total) => {
        if (isCurrent()) db.prepare("UPDATE documents SET progress = ? WHERE id = ?").run(Math.round((done / total) * 100), id);
      })
    );
    if (!isCurrent() || !find(id)) return;
    db.prepare("UPDATE documents SET summary = ?, partial = ?, status = 'done', progress = NULL, error = NULL, study = NULL WHERE id = ?").run(
      JSON.stringify(summary),
      partial ? 1 : 0,
      id
    );
  } catch (err) {
    if (!isCurrent()) return;
    const message = err instanceof Error ? err.message : String(err);
    console.error(`Document ${id} failed:`, message);
    db.prepare("UPDATE documents SET status = 'error', progress = NULL, error = ? WHERE id = ?").run(message, id);
  } finally {
    if (isCurrent()) runs.delete(id);
  }
}

documents.get("/", (c) => {
  const rows = db
    .prepare("SELECT * FROM documents ORDER BY created_at DESC, id DESC")
    .all() as unknown as DocumentRow[];
  return c.json(rows.map((r) => serialize(r)));
});

documents.get("/:id", (c) => {
  const row = find(Number(c.req.param("id")));
  if (!row) return c.json({ error: "Document not found" }, 404);
  return c.json(serialize(row, true));
});

const idOrNull = (value: unknown) => {
  if (typeof value !== "string" || value === "") return null;
  const n = Number(value);
  return Number.isInteger(n) ? n : NaN;
};

documents.post(
  "/",
  bodyLimit({ maxSize: MAX_BYTES, onError: (c) => c.json({ error: "That file is too large (the limit is 100 MB)" }, 413) }),
  async (c) => {
    const form = await c.req.parseBody();
    const file = form["file"];
    if (!(file instanceof File) || file.size === 0) return c.json({ error: "Choose a file" }, 400);
    const ext = extname(file.name).toLowerCase();
    if (!DOCUMENT_TYPES[ext]) {
      return c.json({ error: "StudySync can read PDF, Word (.docx), PowerPoint (.pptx), text and Markdown files" }, 400);
    }
    const subjectId = idOrNull(form["subjectId"]);
    const lessonId = idOrNull(form["lessonId"]);
    if (Number.isNaN(subjectId) || (subjectId !== null && !db.prepare("SELECT 1 FROM subjects WHERE id = ?").get(subjectId))) {
      return c.json({ error: "Subject not found" }, 404);
    }
    if (Number.isNaN(lessonId) || (lessonId !== null && !db.prepare("SELECT 1 FROM lessons WHERE id = ?").get(lessonId))) {
      return c.json({ error: "Session not found" }, 404);
    }
    const name = file.name.replace(/\.[^.]+$/, "").trim().slice(0, 120) || "Document";
    const { lastInsertRowid } = db
      .prepare("INSERT INTO documents (name, ext, size, subject_id, lesson_id, status, progress) VALUES (?, ?, ?, ?, ?, 'processing', 0)")
      .run(name, ext, file.size, subjectId, lessonId);
    const id = Number(lastInsertRowid);
    try {
      await pipeline(Readable.fromWeb(file.stream() as import("node:stream/web").ReadableStream), createWriteStream(filePath({ id, ext })));
    } catch (err) {
      db.prepare("DELETE FROM documents WHERE id = ?").run(id);
      await rm(filePath({ id, ext }), { force: true });
      throw err;
    }
    // deleted while it was being saved
    if (!find(id)) {
      await rm(filePath({ id, ext }), { force: true });
      return c.json({ error: "Document not found" }, 404);
    }
    void readDocument(id);
    return c.json(serialize(find(id)!), 201);
  }
);

const updateSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  subjectId: z.number().int().nullable().optional(),
  lessonId: z.number().int().nullable().optional(),
});

documents.patch("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!find(id)) return c.json({ error: "Document not found" }, 404);
  const parsed = updateSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: "Invalid document details" }, 400);
  const { name, subjectId, lessonId } = parsed.data;
  if (subjectId != null && !db.prepare("SELECT 1 FROM subjects WHERE id = ?").get(subjectId)) return c.json({ error: "Subject not found" }, 404);
  if (lessonId != null && !db.prepare("SELECT 1 FROM lessons WHERE id = ?").get(lessonId)) return c.json({ error: "Session not found" }, 404);
  if (name !== undefined) db.prepare("UPDATE documents SET name = ? WHERE id = ?").run(name, id);
  if (subjectId !== undefined) db.prepare("UPDATE documents SET subject_id = ? WHERE id = ?").run(subjectId, id);
  if (lessonId !== undefined) db.prepare("UPDATE documents SET lesson_id = ? WHERE id = ?").run(lessonId, id);
  return c.json(serialize(find(id)!));
});

documents.post("/:id/resummarize", (c) => {
  const id = Number(c.req.param("id"));
  const row = find(id);
  if (!row) return c.json({ error: "Document not found" }, 404);
  if (row.status === "processing" && runs.has(id)) return c.json({ error: "This document is already being read" }, 409);
  db.prepare("UPDATE documents SET status = 'processing', progress = 0, error = NULL WHERE id = ?").run(id);
  void readDocument(id);
  return c.json({ ok: true });
});

documents.delete("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const row = find(id);
  if (!row) return c.json({ error: "Document not found" }, 404);
  runs.get(id)?.abort();
  runs.delete(id);
  db.prepare("DELETE FROM documents WHERE id = ?").run(id);
  deleteCards("document", id);
  await rm(filePath(row), { force: true });
  return c.body(null, 204);
});

// The original file, shown in the browser (PDFs open in its built-in viewer) or downloaded.
documents.get("/:id/file", async (c) => {
  const row = find(Number(c.req.param("id")));
  if (!row || !existsSync(filePath(row))) return c.json({ error: "Document not found" }, 404);
  const download = c.req.query("download") === "1";
  const filename = encodeURIComponent(`${row.name}${row.ext}`);
  return c.body(new Uint8Array(await readFile(filePath(row))), 200, {
    "Content-Type": DOCUMENT_TYPES[row.ext] ?? "application/octet-stream",
    "Content-Disposition": `${download ? "attachment" : "inline"}; filename*=UTF-8''${filename}`,
    // An HTML handout can't run scripts or fetch anything (no tracking pixels). PDFs get no sandbox: the browser's
    // PDF viewer doesn't work inside one.
    ...(row.ext === ".pdf"
      ? {}
      : { "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:" }),
    "X-Content-Type-Options": "nosniff",
  });
});

// ─── study tools ─────────────────────────────────────────────────────────────────────────────────────────────────

documents.get("/:id/study", (c) => {
  const row = find(Number(c.req.param("id")));
  if (!row) return c.json({ error: "Document not found" }, 404);
  return c.json(row.study ? JSON.parse(row.study) : null);
});

documents.post("/:id/study", async (c) => {
  const id = Number(c.req.param("id"));
  const row = find(id);
  if (!row) return c.json({ error: "Document not found" }, 404);
  if (!row.summary || !row.text) return c.json({ error: "Wait until the document has been read" }, 409);
  const summary = JSON.parse(row.summary) as DocumentSummary;
  const notes = [summary.overview, ...summary.keyPoints, ...summary.keyTerms.map((k) => `${k.term}: ${k.definition}`)].join("\n");
  try {
    const set = await enqueue(() => makeStudySet("document", notes, row.text!));
    if (!find(id)) return c.json({ error: "Document not found" }, 404);
    db.prepare("UPDATE documents SET study = ? WHERE id = ?").run(JSON.stringify(set), id);
    syncCards("document", id, set.flashcards);
    return c.json(set);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 502);
  }
});

documents.get("/:id/flashcards.txt", (c) => {
  const row = find(Number(c.req.param("id")));
  if (!row?.study) return c.json({ error: "No flashcards yet" }, 404);
  const filename = encodeURIComponent(`${row.name} flashcards.txt`);
  return c.body(ankiTsv(JSON.parse(row.study).flashcards), 200, {
    "Content-Type": "text/plain; charset=utf-8",
    "Content-Disposition": `attachment; filename*=UTF-8''${filename}`,
  });
});

export default documents;
