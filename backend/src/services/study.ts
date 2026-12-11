import { z } from "zod";
import { chat, chatJson, chatStream, splitText, type ChatMessage } from "./llm.js";

// Study material made by the local model from a lecture or a document: a document summary, flashcards and a
// practice quiz. Everything is grounded in the source text; the prompts forbid outside facts.

// ─── document summaries ──────────────────────────────────────────────────────────────────────────────────────────

export const documentSummarySchema = z.object({
  overview: z.string(),
  topics: z.array(z.string()),
  keyPoints: z.array(z.string()),
  keyTerms: z.array(z.object({ term: z.string(), definition: z.string() })),
  questions: z.array(z.string()),
});
export type DocumentSummary = z.infer<typeof documentSummarySchema>;

const PART_CHARS = 26_000;
// A whole textbook would take an hour; the first ~12 parts (~100 pages of dense text) cover a reading or a deck.
const MAX_PARTS = 12;

const DOC_SYSTEM =
  "You write study notes from a document a student was given for class (slides, a reading, a handout). " +
  "Write: overview, 2 to 4 plain sentences on what the document is about and why it matters; topics, 3 to 8 short names; " +
  "keyPoints, 5 to 12 self-contained notes of the actual content (facts, definitions, steps, formulas, arguments), one idea each, " +
  "under 30 words, keeping specific numbers and names; keyTerms, up to 12 important terms with a one-sentence definition " +
  "taken from the document; questions, 3 to 6 review questions a teacher could ask about it. " +
  "Use only what the document says; never add outside facts. Ignore page numbers, headers, footers and slide numbers. " +
  "When the text marks pages like [Page 4], you may add (p. 4) at the end of a key point.";

export async function summarizeDocument(
  text: string,
  name: string,
  signal?: AbortSignal,
  onProgress?: (done: number, total: number) => void
): Promise<{ summary: DocumentSummary; partial: boolean }> {
  const all = splitText(text, PART_CHARS);
  const parts = all.slice(0, MAX_PARTS);
  const ask = (content: string, extra = "") =>
    chatJson(documentSummarySchema, {
      signal,
      temperature: 0.15,
      maxTokens: 2200,
      messages: [
        { role: "system", content: DOC_SYSTEM + extra },
        { role: "user", content: `Document: ${name}\n\n${content}` },
      ],
    });

  if (parts.length === 1) return { summary: clean(await ask(parts[0])), partial: false };

  const notes: DocumentSummary[] = [];
  for (const [i, part] of parts.entries()) {
    onProgress?.(i, parts.length + 1);
    notes.push(await ask(part, ` This is part ${i + 1} of ${parts.length} of the document.`));
  }
  onProgress?.(parts.length, parts.length + 1);
  // combine the parts' notes into one set
  const combined = await chatJson(documentSummarySchema, {
    signal,
    temperature: 0.1,
    maxTokens: 2500,
    messages: [
      {
        role: "system",
        content:
          "These are study notes written part by part from one document. Combine them into one set with the same fields: " +
          "one overview of the whole document (2 to 4 sentences), 4 to 8 topics, 8 to 14 key points in the document's order, " +
          "up to 14 key terms, 4 to 6 review questions. Merge repeats, keep specific facts and page references. Add nothing new.",
      },
      { role: "user", content: JSON.stringify(notes) },
    ],
  });
  return { summary: clean(combined), partial: all.length > parts.length };
}

const unique = <T>(items: T[], key: (t: T) => string, max: number) => {
  const seen = new Set<string>();
  return items
    .filter((item) => {
      const k = key(item).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, max);
};

function clean(s: DocumentSummary): DocumentSummary {
  return {
    overview: s.overview.trim(),
    topics: unique(s.topics, (t) => t, 8),
    keyPoints: unique(s.keyPoints, (t) => t, 14),
    keyTerms: unique(
      s.keyTerms.filter((k) => k.term.trim() && k.definition.trim()),
      (k) => k.term,
      14
    ),
    questions: unique(s.questions, (t) => t, 6),
  };
}

// ─── flashcards and quiz ─────────────────────────────────────────────────────────────────────────────────────────

const studyAnswerSchema = z.object({
  flashcards: z.array(z.object({ front: z.string(), back: z.string() })),
  quiz: z.array(
    z.object({
      question: z.string(),
      options: z.array(z.string()),
      answer: z.number().int(),
      explanation: z.string(),
    })
  ),
});

export interface StudySet {
  flashcards: { front: string; back: string }[];
  quiz: { question: string; options: string[]; answer: number; explanation: string }[];
  createdAt: string;
}

// Enough of the source to ground the questions while leaving the model room to answer.
const STUDY_SOURCE_CHARS = 24_000;

/** What a study set reports while it is being written, so the cards can be shown as they arrive. */
export type StudyProgress = { type: "card"; card: { front: string; back: string } } | { type: "quiz" };

// A finished {"front": "...", "back": "..."} object in the streamed JSON (the schema keeps the keys in this order).
const CARD = /\{\s*"front"\s*:\s*("(?:[^"\\]|\\.)*")\s*,\s*"back"\s*:\s*("(?:[^"\\]|\\.)*")\s*\}/g;

/**
 * Flashcards and a multiple-choice quiz. `notes` is the summary (what matters), `source` the transcript or document
 * text (the details the answers come from).
 *
 * The answer is streamed: the model writes ~20 words a second on an M1 Pro, so a whole set takes most of a minute,
 * but each card is shown (through `onProgress`) as soon as it is written. The finished set replaces them.
 */
export async function makeStudySet(
  kind: "lecture" | "document",
  notes: string,
  source: string,
  signal?: AbortSignal,
  onProgress?: (event: StudyProgress) => void
): Promise<StudySet> {
  const messages: ChatMessage[] = [
    {
      role: "system",
      content:
        `You make study material from a ${kind} for a student revising for an exam. ` +
        "Return flashcards: 8 to 12 cards, each with a short question or term on the front and a precise answer of at most " +
        "two sentences on the back; cover definitions, causes and effects, steps, numbers and comparisons, not trivia. " +
        "Return quiz: 5 to 6 multiple-choice questions, each with exactly 4 short options, `answer` as the 0-based index of the one " +
        "correct option, and a one-sentence explanation of why it is right. Wrong options must be plausible but clearly wrong " +
        "according to the source. Vary the position of the correct option. " +
        "Use only facts from the source below; skip small talk, logistics and deadlines. Never invent facts.",
    },
    { role: "user", content: `Notes:\n${notes}\n\nSource:\n${source.slice(0, STUDY_SOURCE_CHARS)}` },
  ];
  const options = { signal, temperature: 0.3, maxTokens: 3000, messages };

  let out: z.infer<typeof studyAnswerSchema>;
  try {
    let text = "";
    let shown = 0;
    let quizStarted = false;
    for await (const piece of chatStream({ ...options, format: z.toJSONSchema(studyAnswerSchema) })) {
      text += piece;
      if (!onProgress) continue;
      const cards = [...text.matchAll(CARD)];
      for (const match of cards.slice(shown)) {
        try {
          onProgress({ type: "card", card: { front: JSON.parse(match[1]), back: JSON.parse(match[2]) } });
        } catch {
          // a card that isn't valid JSON is left for the final parse to drop
        }
      }
      shown = cards.length;
      if (!quizStarted && text.includes('"quiz"')) {
        quizStarted = true;
        onProgress({ type: "quiz" });
      }
    }
    out = studyAnswerSchema.parse(JSON.parse(text));
  } catch (err) {
    // only an answer that didn't parse (rare with a schema; usually cut off at the length limit) is asked for again,
    // once, without streaming and with more room
    if (signal?.aborted || !(err instanceof SyntaxError || err instanceof z.ZodError)) throw err;
    const text = await chat({ ...options, format: z.toJSONSchema(studyAnswerSchema), temperature: 0.4, maxTokens: 4500 });
    out = studyAnswerSchema.parse(JSON.parse(text));
  }
  const flashcards = unique(
    out.flashcards.filter((c) => c.front.trim() && c.back.trim()),
    (c) => c.front,
    16
  );
  const quiz = out.quiz
    .filter((q) => q.question.trim() && q.options.length >= 2 && q.answer >= 0 && q.answer < q.options.length)
    .filter((q) => q.answer < 5)
    .map((q) => shuffleOptions({ ...q, options: q.options.slice(0, 5) }));
  if (!flashcards.length && !quiz.length) throw new Error("The model didn't return any flashcards or questions");
  return { flashcards, quiz: unique(quiz, (q) => q.question, 10), createdAt: new Date().toISOString() };
}

/** Models tend to put the right answer in the same slot every time; shuffle so the position gives nothing away. */
function shuffleOptions<T extends { options: string[]; answer: number }>(q: T): T {
  const order = q.options.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return { ...q, options: order.map((i) => q.options[i]), answer: order.indexOf(q.answer) };
}

/** Flashcards as a tab-separated file Anki (and Quizlet) can import: front, tab, back, one card per line. */
export function ankiTsv(cards: { front: string; back: string }[]) {
  const field = (s: string) => s.replace(/[\t\r\n]+/g, " ").trim();
  return ["#separator:tab", "#html:false", ...cards.map((c) => `${field(c.front)}\t${field(c.back)}`)].join("\n") + "\n";
}
