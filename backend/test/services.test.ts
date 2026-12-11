// Run with `npm test` (an in-memory database; no Whisper or Ollama needed).
import assert from "node:assert/strict";
import { test } from "node:test";
import db from "../src/db.js";
import { retrieve } from "../src/services/ask.js";
import { lessonMarkdown } from "../src/services/export.js";
import { extract } from "../src/services/extract.js";
import { splitText } from "../src/services/llm.js";
import { mergeSummaries } from "../src/services/merge.js";
import { deleteCards, dueCards, grade, reviewStats, syncCards } from "../src/services/review.js";
import { ankiTsv } from "../src/services/study.js";
import { joinSegments } from "../src/services/transcribe.js";

test("splitText keeps every character and cuts at sentence ends", () => {
  const text = Array.from({ length: 200 }, (_, i) => `Sentence number ${i} is here.`).join(" ");
  const parts = splitText(text, 500);
  assert.ok(parts.length > 1);
  assert.ok(parts.every((p) => p.length <= 500));
  assert.ok(parts.slice(0, -1).every((p) => p.endsWith(".")));
  assert.equal(parts.join(" ").replace(/\s+/g, " "), text);
});

test("splitText returns short text as one part", () => {
  assert.deepEqual(splitText("Short.", 100), ["Short."]);
});

test("joinSegments rejoins a word Whisper split across segments", () => {
  assert.equal(
    joinSegments([
      { start: 0, end: 1, text: " in the str" },
      { start: 1, end: 2, text: "oma." },
    ]),
    "in the stroma."
  );
});

test("mergeSummaries adds new points and moves a deadline that changed", () => {
  const prev = {
    topics: ["Cells"],
    keyPoints: ["Mitochondria make ATP."],
    assignments: [{ title: "Lab report", dueText: "Friday", dueDate: "2026-01-09" }],
    tasks: [],
    studyTip: "",
  };
  const next = {
    topics: ["Cells", "Ribosomes"],
    keyPoints: ["Mitochondria make ATP.", "Ribosomes build proteins."],
    assignments: [{ title: "Lab report", dueText: "Monday", dueDate: "2026-01-12" }],
    tasks: ["Read chapter 3"],
    studyTip: "Draw the cell.",
  };
  const merged = mergeSummaries(prev, next, "The lab report is moved to Monday.");
  assert.deepEqual(merged.topics, ["Cells", "Ribosomes"]);
  assert.equal(merged.keyPoints.length, 2);
  assert.equal(merged.assignments.length, 1);
  assert.equal(merged.assignments[0].dueDate, "2026-01-12");
  assert.equal(merged.studyTip, "Draw the cell.");
});

test("extract reads plain text and HTML without scripts", async () => {
  const txt = await extract(Buffer.from("Hello   world\n\n\n\nBye"), ".txt");
  assert.equal(txt.text, "Hello world\n\nBye");
  const html = await extract(Buffer.from("<p>One &amp; two</p><script>alert(1)</script><p>Three</p>"), ".html");
  assert.match(html.text, /One & two/);
  assert.doesNotMatch(html.text, /alert/);
});

test("ankiTsv writes one card per line with tabs and newlines flattened", () => {
  const out = ankiTsv([{ front: "Term\twith tab", back: "Line one\nline two" }]);
  assert.equal(out.split("\n")[2], "Term with tab\tLine one line two");
});

test("lessonMarkdown includes summary, notes and timestamps", () => {
  const md = lessonMarkdown({
    title: "Photosynthesis",
    createdAt: "2026-12-01T10:00:00Z",
    subject: "Biology",
    summary: { topics: ["Light"], keyPoints: ["Water is split."], assignments: [{ title: "Lab", dueDate: "2026-12-05" }], tasks: ["Read ch. 8"], studyTip: "" },
    notes: "Ask about C4 plants",
    segments: [{ start: 65, text: "Water is split." }],
  });
  assert.match(md, /^# Photosynthesis/);
  assert.match(md, /- Lab \(due 2026-12-05\)/);
  assert.match(md, /- \[ \] Read ch\. 8/);
  assert.match(md, /## My notes\n\nAsk about C4 plants/);
  assert.match(md, /\*\*01:05\*\* Water is split\./);
});

function addLesson(title: string, lines: string[]) {
  const { lastInsertRowid } = db.prepare("INSERT INTO lessons (title, status) VALUES (?, 'done')").run(title);
  const id = Number(lastInsertRowid);
  lines.forEach((text, seq) => db.prepare("INSERT INTO segments (lesson_id, seq, start_sec, text) VALUES (?, ?, ?, ?)").run(id, seq, seq * 10, text));
  return id;
}

test("retrieve picks the passages about the question when the material is long", () => {
  const filler = Array.from({ length: 120 }, (_, i) => `Unrelated remark ${i} about the weather and the football results.`);
  const id = addLesson("Long lecture", [...filler, "The Krebs cycle takes place in the mitochondrial matrix and releases carbon dioxide.", ...filler]);
  const passages = retrieve({ lessonId: id }, "Where does the Krebs cycle happen?");
  assert.ok(passages.length > 0);
  assert.ok(passages.some((p) => p.text.includes("Krebs cycle")));
  assert.deepEqual(
    passages.map((p) => p.n),
    passages.map((_, i) => i + 1)
  );
});

test("review: cards are synced, graded through the boxes, and deleted with their source", () => {
  const id = addLesson("Cards", ["x"]);
  syncCards("lesson", id, [
    { front: "A", back: "1" },
    { front: "B", back: "2" },
  ]);
  const before = reviewStats().due;
  const due = dueCards().filter((c) => c.source.id === id);
  assert.equal(due.length, 2);

  const good = grade(due[0].id, "good")!;
  assert.equal(good.box, 1);
  assert.ok(good.dueOn > new Date().toISOString().slice(0, 10) || good.dueOn.length === 10);
  const again = grade(due[1].id, "again")!;
  assert.equal(again.box, 0);
  assert.equal(reviewStats().due, before - 1);

  // re-syncing keeps a card that is unchanged (with its progress) and replaces the rest
  syncCards("lesson", id, [
    { front: "A", back: "1" },
    { front: "C", back: "3" },
  ]);
  const cards = db.prepare("SELECT front, box FROM cards WHERE source_kind = 'lesson' AND source_id = ? ORDER BY front").all(id) as { front: string; box: number }[];
  assert.deepEqual(cards.map((c) => ({ ...c })), [
    { front: "A", box: 1 },
    { front: "C", box: 0 },
  ]);

  deleteCards("lesson", id);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM cards WHERE source_id = ?").get(id) as { n: number }).n, 0);
});

test("plainNotes undoes Markdown escapes and entities for prompts", async () => {
  const { plainNotes } = await import("../src/services/notes.js");
  assert.equal(plainNotes("my\\_var\\_name is 2 \\* 3, List&lt;String&gt; &amp; more<br>next"), "my_var_name is 2 * 3, List<String> & more next");
});
