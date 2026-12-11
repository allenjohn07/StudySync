import { Hono } from "hono";
import { stream } from "hono/streaming";
import { z } from "zod";
import { answer, hasSources, retrieve } from "../services/ask.js";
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

assistant.get("/resources", async (c) => {
  const topic = (c.req.query("topic") ?? "").trim().slice(0, 120);
  if (!topic) return c.json({ error: "Which topic?" }, 400);
  return c.json(await findResources(topic));
});

assistant.get("/status", async (c) => {
  return c.json({ llm: await llmStatus(), queue: queueLength() });
});

export default assistant;
