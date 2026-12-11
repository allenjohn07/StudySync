import { Hono } from "hono";
import { z } from "zod";
import { dueCards, grade, reviewStats } from "../services/review.js";

// Daily review of every flashcard, across all sessions and documents.
const review = new Hono();

review.get("/stats", (c) => c.json(reviewStats()));

review.get("/due", (c) => {
  const raw = c.req.query("subjectId");
  const subjectId = raw === undefined ? undefined : raw === "" || raw === "null" ? null : Number(raw);
  if (subjectId !== undefined && subjectId !== null && !Number.isInteger(subjectId)) return c.json({ error: "Invalid subject" }, 400);
  return c.json(dueCards(subjectId));
});

review.post("/:id", async (c) => {
  const parsed = z.object({ grade: z.enum(["again", "good", "easy"]) }).safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: "Grade with again, good or easy" }, 400);
  const result = grade(Number(c.req.param("id")), parsed.data.grade);
  if (!result) return c.json({ error: "Card not found" }, 404);
  return c.json(result);
});

export default review;
