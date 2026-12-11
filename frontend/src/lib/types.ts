export type Role = "student" | "admin";

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  notifyEnabled: boolean;
  createdAt: string;
  hasApiKey: boolean;
}

export interface LessonSummary {
  topics: string[];
  keyPoints: string[];
  // dueText: the speaker's own words for the deadline ("next Wednesday"), which the backend turns into dueDate
  assignments: { title: string; dueDate: string | null; dueText?: string | null }[];
  tasks: string[];
  studyTip: string;
  /** Terms the lecture explained (summaries written before Dec 2026 don't have it). */
  keyTerms?: { term: string; definition: string }[];
}

export interface Lesson {
  id: number;
  title: string;
  status: "recording" | "processing" | "done" | "error";
  stage: "transcribing" | "summarizing" | null;
  transcript: string | null;
  segments: { seq: number; start: number; text: string }[];
  summary: LessonSummary | null;
  error: string | null;
  /** The subject (class) it is filed under; null = unsorted. */
  subjectId: number | null;
  /** "live" = recorded here, "upload" = an audio or video file that was added. */
  source: "live" | "upload";
  /** 0–100 while an uploaded file is transcribed or a long summary is written. */
  progress: number | null;
  /** The student's own notes on the session. */
  notes: string;
  /** "markdown" once saved by the notes editor; "text" for older plain-text notes (shown line by line). */
  notesFormat: "markdown" | "text";
  /** Flashcards and a quiz have been made for it. */
  hasStudy: boolean;
  createdAt: string;
}

/** Flashcards and a practice quiz made from a session or a document. */
export interface StudySet {
  flashcards: { front: string; back: string }[];
  quiz: { question: string; options: string[]; answer: number; explanation: string }[];
  createdAt: string;
}

export interface DocumentSummary {
  overview: string;
  topics: string[];
  keyPoints: string[];
  keyTerms: { term: string; definition: string }[];
  questions: string[];
}

/** A course document: slides, a reading, a handout. */
export interface StudyDocument {
  id: number;
  name: string;
  /** "pdf", "docx", "pptx", "txt", "md"… */
  ext: string;
  size: number;
  pages: number | null;
  subjectId: number | null;
  /** The session it belongs to, if any. */
  lessonId: number | null;
  status: "processing" | "done" | "error";
  progress: number | null;
  summary: DocumentSummary | null;
  /** Only the first part of a very long document was summarized. */
  partial: boolean;
  hasStudy: boolean;
  error: string | null;
  words: number;
  /** Only when one document is fetched. */
  text?: string;
  createdAt: string;
}

export interface ResourceItem {
  title: string;
  url: string;
  snippet?: string;
  meta?: string;
  discussion?: string;
}

export interface TopicResourceResults {
  topic: string;
  wikipedia: ResourceItem[];
  hackernews: ResourceItem[];
  arxiv: ResourceItem[];
  fetchedAt: string;
}

/** What "Ask" may search: one session (with its documents), one document, or a whole subject. */
export type AskScope = { lessonId: number } | { documentId: number } | { subjectId: number | null };

export interface AskSource {
  n: number;
  kind: "session" | "document";
  id: number;
  title: string;
  excerpt: string;
}

export interface AppStatus {
  llm: { running: boolean; model: string; installed: boolean };
  /** the whisper.cpp model file and language in use */
  speech?: { model: string; language: string };
  queue: number;
}

export type SubjectColor = "gray" | "blue" | "green" | "amber" | "rose" | "violet" | "teal" | "orange";

/** A subject or class that groups sessions, e.g. "Biology 101". */
export interface Subject {
  id: number;
  name: string;
  color: SubjectColor;
  createdAt: string;
}

/** Reply to an uploaded audio piece: the text heard so far for that piece (null if transcription failed). */
export interface ChunkResult {
  seq: number;
  start: number;
  final: boolean;
  skipped: boolean;
  text: string | null;
}

/** Writing due dates straight into Apple Calendar (backend/src/services/apple-calendar.ts). */
export interface AppleCalendarStatus {
  /** Only on macOS. */
  supported: boolean;
  enabled: boolean;
  syncing: boolean;
  calendarName: string;
  lastSyncAt: string | null;
  lastError: string | null;
  events: number;
}

/** A flashcard due for review (spaced repetition across every study set). */
export interface ReviewCard {
  id: number;
  front: string;
  back: string;
  /** Leitner box: 0 = new or forgotten; higher = known for longer. */
  box: number;
  source: { kind: "lesson" | "document"; id: number; title: string; subjectId: number | null };
}

export interface ReviewStats {
  total: number;
  due: number;
  /** Cards in box 3 or higher (remembered for a week or more). */
  learned: number;
  reviewedToday: number;
}
