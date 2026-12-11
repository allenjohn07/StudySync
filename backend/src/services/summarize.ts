import { z } from "zod";
import { resolveDueDate } from "./dates.js";
import { addMissedDeadlines } from "./deadlines.js";
import { chatJson, LlmTimeoutError, splitText, type ChatMessage } from "./llm.js";
import { mergeSummaries } from "./merge.js";

export const summarySchema = z.object({
  topics: z.array(z.string()),
  keyPoints: z.array(z.string()),
  // dueText: the speaker's own words for the deadline ("next Wednesday"); dueDate is worked out from it in code
  // (see services/dates.ts), falling back to the model's own guess only when the words can't be read as a date.
  assignments: z.array(z.object({ title: z.string(), dueText: z.string().nullable(), dueDate: z.string().nullable() })),
  tasks: z.array(z.string()),
  studyTip: z.string(),
  // terms the lecture defined or explained, with the definition as given: a glossary for revision
  keyTerms: z.array(z.object({ term: z.string(), definition: z.string() })),
});

export type Summary = z.infer<typeof summarySchema>;

/**
 * The same shape with a floor on how many topics and key points come back, scaled to the transcript's length.
 * Ollama turns the schema into a grammar, so the model can't stop after three notes on a half-hour lecture (an 8B
 * model otherwise copies the brevity of the short worked examples).
 */
function answerSchema(words: number) {
  const [minTopics, minPoints] = words < 25 ? [0, 0] : words < 120 ? [1, 1] : words < 600 ? [2, Math.ceil(targetPoints(words) * 0.75)] : [3, 8];
  return summarySchema.extend({
    topics: z.array(z.string()).min(minTopics),
    keyPoints: z.array(z.string()).min(minPoints),
  });
}

// One part of a long lecture: ~7.5k tokens, which leaves room in the context window for the instructions, the worked
// examples and the answer. Longer lectures are summarized part by part and the notes combined (see summarize()).
const MAX_PART_CHARS = 27_000;

// Small models are unreliable at date math, so hand them a weekday-labelled list to copy from.
function upcomingDays() {
  const weekday = new Intl.DateTimeFormat("en-US", { weekday: "long" });
  return Array.from({ length: 15 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() + i);
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    return `${weekday.format(d)} ${iso}`;
  });
}

const wordCount = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;

/** About one note per ~35 words said, between 2 and 12: a one-liner isn't padded, a long lecture isn't cut short. */
const targetPoints = (words: number) => Math.max(2, Math.min(12, Math.round(words / 35)));

/** How much to write, scaled to how much was said, so a one-liner is not padded into a lecture summary. */
function sizeGuidance(words: number) {
  if (words < 25) return "It is very short: keep topics and key points to 1 or 2 each, only restating what was said (this limit does not apply to assignments and tasks, which you must still list if they are stated).";
  if (words < 120) return `It is short: return 1 to 3 topics and about ${targetPoints(words)} key points.`;
  if (words < 600) return `Return 2 to 5 topics and about ${targetPoints(words)} key points.`;
  return `It is long: cover all of it, start to end, with 3 to 7 topics and about ${targetPoints(words)} key points.`;
}

/** Worked examples: a small model copies the style of these far more reliably than it follows rules. */
function exampleMessages(friday: string) {
  const ex = (transcript: string, summary: Summary) => [
    { role: "user", content: transcript },
    { role: "assistant", content: JSON.stringify(summary) },
  ];
  return [
    ...ex("Hello, can everyone hear me? Okay. So Paris has been the capital of France since the year 987.", {
      topics: ["Capital of France"],
      keyPoints: ["Paris has been the capital of France since 987."],
      assignments: [],
      tasks: [],
      studyTip: "",
      keyTerms: [],
    }),
    ...ex("Your essay is due this Friday, and please read chapter 8 before the quiz.", {
      topics: ["Essay deadline", "Chapter 8"],
      keyPoints: ["Essay due this Friday.", "Read chapter 8 before the quiz."],
      assignments: [{ title: "Essay", dueText: "this Friday", dueDate: friday }],
      tasks: ["Read chapter 8 before the quiz"],
      studyTip: "",
      keyTerms: [],
    }),
    ...ex("Problem set three is due next Wednesday.", {
      topics: ["Problem set 3"],
      keyPoints: ["Problem set 3 due next Wednesday."],
      assignments: [{ title: "Problem set 3", dueText: "next Wednesday", dueDate: resolveDueDate("next Wednesday") }],
      tasks: [],
      studyTip: "",
      keyTerms: [],
    }),
    ...ex(
      "So the light reactions happen in the thylakoid membrane, that's where water gets split and oxygen comes out. " +
        "Then the Calvin cycle uses the ATP and NADPH from that to build sugar, and that part happens in the stroma.",
      {
        topics: ["Light reactions", "Calvin cycle"],
        keyPoints: [
          "Light reactions take place in the thylakoid membrane: water is split and oxygen is released.",
          "The Calvin cycle uses the ATP and NADPH from the light reactions to build sugar.",
          "The Calvin cycle takes place in the stroma.",
        ],
        assignments: [],
        tasks: [],
        studyTip: "",
      keyTerms: [],
      },
    ),
    ...ex("The mitochondria is the powerhouse of the cell. A good way to study this is to draw the cell and label it.", {
      topics: ["Mitochondria"],
      keyPoints: ["The mitochondria is the powerhouse of the cell."],
      assignments: [],
      tasks: [],
      studyTip: "Draw the cell and label each part.",
      keyTerms: [{ term: "Mitochondria", definition: "The powerhouse of the cell." }],
    }),
  ];
}

async function callOllama(transcript: string, signal?: AbortSignal, context?: string): Promise<Summary> {
  const calendar = upcomingDays();
  const friday = calendar.slice(1).find((d) => d.startsWith("Friday"))?.split(" ")[1] ?? null;
  return chatJson(answerSchema(wordCount(transcript)), {
    signal,
    temperature: 0.1,
    maxTokens: 1800,
    messages: [
      {
        role: "system",
        content:
          `You turn a spoken lecture transcript into thorough, clear study notes, the way the best student in the class writes them. Today is ${calendar[0]}. ` +
          `Dates for the next two weeks: ${calendar.join(", ")}. ` +
          (context ? `${context} ` : "") +
          "Write each key point as a short, self-contained note of the content itself: the fact, idea, definition, step, " +
          "formula, date or instruction, in plain words and the present tense, one idea per point, ideally under 25 words. " +
          "Prefer the specific over the general: keep numbers, names, definitions and cause and effect. " +
          "Never describe the talking: do not write \"the speaker\", \"the lecturer\", \"they mention\", \"is discussed\" or similar. " +
          "Skip small talk such as greetings, sound checks and questions to the room, and never answer a question yourself. " +
          "Each note says something different: never repeat a note or write two notes about the same thing. " +
          "Cover the whole transcript, start to end: every topic you list needs at least one key point, and every definition, " +
          "rule, formula or example the lecture explains deserves its own key point. " +
          `The transcript is ${wordCount(transcript)} words long. ${sizeGuidance(wordCount(transcript))} ` +
          "Every note must come from the transcript: never add facts, explanations, examples or background of your own, " +
          "and never address the reader. A topic is a short name (a few words). " +
          "Stay consistent: if a note says something is due, it must also be listed in assignments; if a note tells the listeners " +
          "to do something, it must also be listed in tasks. " +
          "Return assignments that were mentioned: title as it was named; dueText as the exact words used " +
          "for the deadline (e.g. \"next Wednesday\", \"tomorrow\", \"December 3rd\"), or null if no deadline was given; " +
          "dueDate as YYYY-MM-DD from the date list above, or null if unclear. Also return tasks: things the listeners were explicitly told to do, " +
          "written as short instructions, only if the transcript actually says them; otherwise an empty array. " +
          "Give a studyTip only if advice on how to study or prepare was actually given, written as a short instruction " +
          "(never repeat a task or assignment as a tip); otherwise an empty string. " +
          "Return keyTerms: the technical terms the lecture defined or explained (up to 8), each with a one-sentence " +
          "definition in the lecture's own sense; an empty array if no terms were explained.",
      },
      ...(exampleMessages(friday ?? calendar[1].split(" ")[1]) as ChatMessage[]),
      { role: "user", content: transcript },
    ],
  });
}

// "The speaker explains that X" → "X", in case the model slips back into narrating the talk.
const NARRATION =
  /^(?:the |our )?(?:speaker|lecturer|teacher|professor|instructor)\s+(?:also\s+)?(?:says|said|states|explains|mentions|notes|describes|points out|discusses|talks about|reminds (?:the )?(?:listeners|students|class|everyone)|asks (?:the )?(?:listeners|students|class|everyone)(?: to)?|suggests|adds)(?:\s+that)?[\s:,]*/i;

function asNote(text: string) {
  const stripped = text.replace(NARRATION, "").trim();
  if (!stripped || stripped === text) return text;
  return stripped.charAt(0).toUpperCase() + stripped.slice(1);
}

/** Drops exact repeats (a small model can loop on one phrasing) and keeps the list to a readable length. */
function distinct(items: string[], max: number) {
  const seen = new Set<string>();
  return items
    .filter((item) => {
      const key = item.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, max);
}

function asNotes(summary: Summary): Summary {
  return {
    ...summary,
    topics: distinct(summary.topics, 6),
    keyPoints: distinct(summary.keyPoints.map(asNote), 12),
    tasks: distinct(summary.tasks.map(asNote), 8),
    studyTip: summary.studyTip ? asNote(summary.studyTip) : summary.studyTip,
    keyTerms: summary.keyTerms
      .filter((k, i, all) => k.term.trim() && k.definition.trim() && all.findIndex((x) => x.term.toLowerCase() === k.term.toLowerCase()) === i)
      .slice(0, 10),
  };
}

/** Replaces each due date with the one computed from the speaker's words, when they can be read as a date. */
function withResolvedDates(summary: Summary): Summary {
  return {
    ...summary,
    assignments: summary.assignments.map((a) => ({ ...a, dueDate: resolveDueDate(a.dueText) ?? a.dueDate })),
  };
}

/** Summarizes one stretch of transcript that fits the model's context, retrying once on an empty answer. */
async function summarizePart(transcript: string, signal?: AbortSignal, context?: string): Promise<Summary> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const summary = addMissedDeadlines(asNotes(withResolvedDates(await callOllama(transcript, signal, context))), transcript);
      // A real sentence should always yield something; an all-empty answer is the model giving up, so retry.
      if (wordCount(transcript) >= 3 && !summary.topics.length && !summary.keyPoints.length) {
        throw new Error("The model returned no topics or key points");
      }
      return summary;
    } catch (err) {
      if (signal?.aborted) throw err; // cancelled on purpose: do not retry
      lastError = err;
      // A timeout means Ollama is stuck or overloaded; asking again straight away rarely helps.
      if (err instanceof LlmTimeoutError) throw err;
    }
  }
  throw new Error(`Could not get a valid summary from Ollama: ${lastError instanceof Error ? lastError.message : lastError}`);
}

const consolidateSchema = z.object({ topics: z.array(z.string()), keyPoints: z.array(z.string()) });

/**
 * A long lecture is summarized in parts; the parts' notes are then tidied into one set: overlapping points combined,
 * the most important kept. Assignments, tasks and the tip come from the merge as they were (dates stay exact).
 */
async function consolidate(merged: Summary, signal?: AbortSignal): Promise<Summary> {
  try {
    const tidy = await chatJson(consolidateSchema, {
      signal,
      temperature: 0.1,
      maxTokens: 1500,
      messages: [
        {
          role: "system",
          content:
            "These are study notes taken in parts from one long lecture. Combine them into one set: 4 to 8 topics (short names) " +
            "and 8 to 14 key points, in the order the lecture covered them. Merge notes that say the same thing, keep specific facts, " +
            "numbers and definitions, and drop nothing important. Use only what the notes say; add nothing of your own.",
        },
        { role: "user", content: JSON.stringify({ topics: merged.topics, keyPoints: merged.keyPoints }) },
      ],
    });
    if (!tidy.keyPoints.length) return merged;
    return { ...merged, topics: distinct(tidy.topics, 8), keyPoints: distinct(tidy.keyPoints.map(asNote), 14), keyTerms: merged.keyTerms.slice(0, 14) };
  } catch (err) {
    if (signal?.aborted) throw err;
    return { ...merged, topics: merged.topics.slice(0, 8), keyPoints: merged.keyPoints.slice(0, 14) };
  }
}

/**
 * `signal` lets the caller cancel a summary that is no longer wanted (e.g. the user pressed "Try again").
 * `context` is a line about the class (its subject), which helps the model name topics the way the course does.
 * `onProgress` reports parts done for long lectures.
 */
export async function summarize(
  transcript: string,
  signal?: AbortSignal,
  context?: string,
  onProgress?: (done: number, total: number) => void
): Promise<Summary> {
  const parts = splitText(transcript, MAX_PART_CHARS);
  if (parts.length <= 1) return summarizePart(transcript, signal, context);

  let merged: Summary | null = null;
  for (const [i, part] of parts.entries()) {
    onProgress?.(i, parts.length + 1);
    const partSummary = await summarizePart(part, signal, context);
    merged = merged ? mergeSummaries(merged, partSummary, part) : partSummary;
  }
  onProgress?.(parts.length, parts.length + 1);
  return consolidate(merged!, signal);
}
