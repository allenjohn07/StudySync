import { Hono } from "hono";
import { stream } from "hono/streaming";
import { z } from "zod";
import db from "../db.js";
import { answer, hasSources, retrieve } from "../services/ask.js";
import { speechSettings } from "../services/transcribe.js";
import { guideKey, saveGuide, savedGuide, subjectNotes, writeGuide } from "../services/guide.js";
import { llmStatus } from "../services/llm.js";
import { enqueue, queueLength } from "../services/queue.js";
import { findResources } from "../services/resources.js";

// Ask questions about your material, find reading for a topic, and the app's own health.
const assistant = new Hono();

const askSchema = z.object({
  question: z.string().trim().min(1).max(2000),
  lessonId: z.number().int().optional(),
  documentId: z.number().int().optional(),
  subjectId: z.number().int().nullable().optional(),
  history: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(8000) }))
    .max(12)
    .default([]),
});

// Streams newline-delimited JSON: first {"type":"sources", ...}, then {"type":"text"} pieces, then {"type":"done"}
// (or {"type":"error"}).
assistant.post("/ask", async (c) => {
  const parsed = askSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: "Ask a question" }, 400);
  const { question, history, ...scope } = parsed.data;
  if (scope.lessonId === undefined && scope.documentId === undefined && scope.subjectId === undefined) {
    return c.json({ error: "Choose a session, a document or a subject to ask about" }, 400);
  }
  if (!hasSources(scope)) return c.json({ error: "There's nothing to search here yet: no transcript or document text" }, 409);

  const passages = retrieve(scope, question);
  c.header("Content-Type", "application/x-ndjson; charset=utf-8");
  c.header("Cache-Control", "no-store");
  return stream(c, async (out) => {
    const controller = new AbortController();
    out.onAbort(() => controller.abort());
    const send = (data: unknown) => out.write(`${JSON.stringify(data)}\n`);
    await send({
      type: "sources",
      sources: passages.map((p) => ({ n: p.n, kind: p.kind, id: p.id, title: p.title, excerpt: p.text.slice(0, 280) })),
    });
    try {
      // through the queue like every other model call, so it never competes with Whisper or a summary for memory,
      // and a summary's timeout never runs while it waits behind an answer
      await enqueue(async () => {
        if (controller.signal.aborted) return;
        for await (const piece of answer(question, passages, history, controller.signal)) await send({ type: "text", text: piece });
      });
      await send({ type: "done" });
    } catch (err) {
      if (!controller.signal.aborted) await send({ type: "error", error: err instanceof Error ? err.message : String(err) });
    }
  });
});

// ─── study guides ────────────────────────────────────────────────────────────────────────────────────────────────

/** "unsorted" or a subject id from the URL; undefined if it doesn't exist. */
function subjectParam(raw: string): { id: number | null; name: string } | undefined {
  if (raw === "unsorted") return { id: null, name: "Unsorted sessions" };
  const id = Number(raw);
  const row = Number.isInteger(id) ? (db.prepare("SELECT name FROM subjects WHERE id = ?").get(id) as { name: string } | undefined) : undefined;
  return row ? { id, name: row.name } : undefined;
}

/**
 * Guides being written, by subject. Writing one takes a minute or two, so it runs on its own: closing the page or
 * switching subject only detaches the browser (coming back reattaches it), and only an explicit stop cancels it.
 */
type GuideEvent = { type: "text"; text: string } | { type: "done" } | { type: "error"; error: string };
interface GuideJob {
  text: string;
  controller: AbortController;
  listeners: Set<(event: GuideEvent) => void>;
}
const guideJobs = new Map<string, GuideJob>();

function startGuide(key: string, subject: { id: number | null; name: string }, notes: string) {
  const job: GuideJob = { text: "", controller: new AbortController(), listeners: new Set() };
  guideJobs.set(key, job);
  const emit = (event: GuideEvent) => job.listeners.forEach((f) => f(event));
  void (async () => {
    try {
      await enqueue(async () => {
        if (job.controller.signal.aborted) return;
        for await (const piece of writeGuide(subject.name, notes, job.controller.signal)) {
          job.text += piece;
          emit({ type: "text", text: piece });
        }
      });
      if (job.controller.signal.aborted) emit({ type: "error", error: "Stopped" });
      else if (!job.text.trim()) emit({ type: "error", error: "The model returned an empty guide. Try again." });
      else {
        saveGuide(subject.id, job.text.trim());
        emit({ type: "done" });
      }
    } catch (err) {
      emit({ type: "error", error: job.controller.signal.aborted ? "Stopped" : err instanceof Error ? err.message : String(err) });
    } finally {
      guideJobs.delete(key);
    }
  })();
  return job;
}

assistant.get("/guides/:subject", (c) => {
  const subject = subjectParam(c.req.param("subject"));
  if (!subject) return c.json({ error: "Subject not found" }, 404);
  const saved = savedGuide(subject.id);
  const writing = guideJobs.has(guideKey(subject.id));
  if (!saved && !writing) return c.json(null);
  return c.json({ markdown: saved?.markdown ?? "", createdAt: saved ? `${saved.created_at.replace(" ", "T")}Z` : null, writing });
});

// Writes the guide again (or joins the one being written) and streams it as NDJSON like /ask; the finished guide is saved.
assistant.post("/guides/:subject", (c) => {
  const subject = subjectParam(c.req.param("subject"));
  if (!subject) return c.json({ error: "Subject not found" }, 404);
  const key = guideKey(subject.id);
  let job = guideJobs.get(key);
  if (!job) {
    const notes = subjectNotes(subject.id);
    if (!notes.trim()) return c.json({ error: "There are no summaries in this subject yet" }, 409);
    job = startGuide(key, subject, notes);
  }
  const current = job;
  c.header("Content-Type", "application/x-ndjson; charset=utf-8");
  c.header("Cache-Control", "no-store");
  return stream(c, async (out) => {
    const send = (data: unknown) => out.write(`${JSON.stringify(data)}\n`).catch(() => {});
    let finish!: () => void;
    const finished = new Promise<void>((resolve) => (finish = resolve));
    const listener = (event: GuideEvent) => {
      void send(event);
      if (event.type !== "text") finish();
    };
    if (current.text) await send({ type: "text", text: current.text });
    current.listeners.add(listener);
    out.onAbort(() => finish());
    await finished;
    current.listeners.delete(listener);
  });
});

assistant.delete("/guides/:subject/writing", (c) => {
  const subject = subjectParam(c.req.param("subject"));
  if (!subject) return c.json({ error: "Subject not found" }, 404);
  guideJobs.get(guideKey(subject.id))?.controller.abort();
  return c.body(null, 204);
});

assistant.get("/resources", async (c) => {
  const topic = (c.req.query("topic") ?? "").trim().slice(0, 120);
  if (!topic) return c.json({ error: "Which topic?" }, 400);
  return c.json(await findResources(topic));
});

assistant.get("/status", async (c) => {
  return c.json({ llm: await llmStatus(), speech: speechSettings(), queue: queueLength() });
});

export default assistant;
