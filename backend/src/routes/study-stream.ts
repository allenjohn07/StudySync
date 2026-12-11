import type { Context } from "hono";
import { stream } from "hono/streaming";
import type { StudyProgress, StudySet } from "../services/study.js";

export type StudyEvent = StudyProgress | { type: "done"; set: StudySet } | { type: "error"; error: string };

/**
 * Streams a study set as it is written, as newline-delimited JSON: each flashcard as soon as the model has written it,
 * "quiz" when it moves on to the questions, then the finished (saved) set. Closing the page doesn't stop the work:
 * the set is still saved and shows up next time. `make` returns null when the session or document was deleted meanwhile.
 */
export function streamStudySet(c: Context, make: (onProgress: (event: StudyProgress) => void) => Promise<StudySet | null>) {
  c.header("Content-Type", "application/x-ndjson; charset=utf-8");
  c.header("Cache-Control", "no-store");
  return stream(c, async (out) => {
    let open = true;
    out.onAbort(() => {
      open = false;
    });
    const send = (event: StudyEvent) => (open ? out.write(`${JSON.stringify(event)}\n`).catch(() => {}) : undefined);
    try {
      const set = await make((event) => void send(event));
      await send(set ? { type: "done", set } : { type: "error", error: "It was deleted while the flashcards were being written" });
    } catch (err) {
      await send({ type: "error", error: err instanceof Error ? err.message : String(err) });
    }
  });
}
