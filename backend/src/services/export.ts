// A session as a Markdown file the student can keep anywhere (Obsidian, Notion, a USB stick).

interface ExportLesson {
  title: string;
  createdAt: string;
  subject: string | null;
  summary: {
    topics: string[];
    keyPoints: string[];
    assignments: { title: string; dueDate: string | null }[];
    tasks: string[];
    studyTip: string;
    keyTerms?: { term: string; definition: string }[];
  } | null;
  notes: string;
  segments: { start: number; text: string }[];
}

const time = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
const list = (items: string[]) => items.map((i) => `- ${i}`).join("\n");

export function lessonMarkdown(lesson: ExportLesson): string {
  const date = new Date(lesson.createdAt).toLocaleDateString("en-US", { weekday: "long", year: "numeric", month: "long", day: "numeric" });
  const out: string[] = [`# ${lesson.title}`, "", `${lesson.subject ?? "Unsorted"} · ${date}`, ""];
  const s = lesson.summary;
  if (s) {
    if (s.topics.length) out.push("## Topics", "", list(s.topics), "");
    if (s.keyPoints.length) out.push("## Key points", "", list(s.keyPoints), "");
    if (s.assignments.length) {
      out.push("## Assignments", "", list(s.assignments.map((a) => (a.dueDate ? `${a.title} (due ${a.dueDate})` : a.title))), "");
    }
    if (s.tasks.length) out.push("## To do", "", s.tasks.map((t) => `- [ ] ${t}`).join("\n"), "");
    if (s.keyTerms?.length) out.push("## Key terms", "", ...s.keyTerms.map((k) => `- **${k.term}**: ${k.definition}`), "");
    if (s.studyTip.trim()) out.push("## Study tip", "", s.studyTip.trim(), "");
  }
  if (lesson.notes.trim()) out.push("## My notes", "", lesson.notes.trim(), "");
  if (lesson.segments.length) {
    out.push("## Transcript", "", ...lesson.segments.map((seg) => `**${time(seg.start)}** ${seg.text}  `), "");
  }
  return out.join("\n");
}
