import type {
  AppStatus,
  AppleCalendarStatus,
  AskScope,
  AskSource,
  ChunkResult,
  Lesson,
  ReviewCard,
  ReviewStats,
  LessonSummary,
  StudyDocument,
  StudySet,
  Subject,
  SubjectColor,
  TopicResourceResults,
  User,
} from "./types";

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/api";

export class ApiError extends Error {
  status: number;
  details?: unknown;
  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    credentials: "include",
    headers: {
      ...(init?.body && !(init.body instanceof FormData) ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });

  if (res.status === 204) {
    return undefined as T;
  }

  const isJson = res.headers.get("content-type")?.includes("application/json");
  const body = isJson ? await res.json().catch(() => null) : null;

  if (!res.ok) {
    const message = (body && typeof body === "object" && "error" in body && String(body.error)) || res.statusText;
    throw new ApiError(res.status, message, body);
  }

  return body as T;
}

const post = <T>(path: string, data?: unknown) =>
  request<T>(path, { method: "POST", body: data !== undefined ? JSON.stringify(data) : undefined });

export const authApi = {
  login: (data: { email: string; password: string }) => post<{ user: User }>("/auth/login", data),
};

export const lessonsApi = {
  // Without a title, the session is named after its topics once it is summarized.
  create: (data: { subjectId: number | null; title?: string }) => post<{ id: number }>("/lessons", data),
  // Keep recording into a finished session: the new part is added after its transcript.
  resume: (id: number) => post<{ id: number }>(`/lessons/${id}/resume`),
  update: (id: number, data: { subjectId?: number | null; title?: string }) =>
    request<Lesson>(`/lessons/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  // `final` false = a growing preview of the piece still being recorded; true = the finished piece.
  addChunk: (id: number, audio: Blob, seq: number, start: number, final: boolean) => {
    const form = new FormData();
    form.append("audio", audio, "chunk");
    form.append("seq", String(seq));
    form.append("start", String(start));
    form.append("final", final ? "1" : "0");
    return request<ChunkResult>(`/lessons/${id}/chunks`, { method: "POST", body: form });
  },
  finish: (id: number) => post<{ ok: true }>(`/lessons/${id}/finish`),
  // Write the summary again from the saved transcript (after a failure, or when it seems stuck).
  resummarize: (id: number) => post<{ ok: true }>(`/lessons/${id}/resummarize`),
  // Hand-edit the summary (wording, or a due date the model missed or got wrong). Due dates flow straight
  // into the calendar feed and Apple Calendar sync.
  updateSummary: (id: number, summary: LessonSummary) =>
    request<Lesson>(`/lessons/${id}/summary`, { method: "PATCH", body: JSON.stringify(summary) }),
  get: (id: number) => request<Lesson>(`/lessons/${id}`),
  // Add a recording made elsewhere; it is transcribed and summarized in the background.
  upload: (data: { file: File; subjectId: number | null; title?: string }) => {
    const form = new FormData();
    form.append("file", data.file);
    if (data.subjectId !== null) form.append("subjectId", String(data.subjectId));
    if (data.title) form.append("title", data.title);
    return request<{ id: number }>("/lessons/upload", { method: "POST", body: form });
  },
  saveNotes: (id: number, notes: string) =>
    request<{ ok: true }>(`/lessons/${id}/notes`, { method: "PUT", body: JSON.stringify({ notes, format: "markdown" }) }),
  study: (id: number) => request<StudySet | null>(`/lessons/${id}/study`),
  makeStudy: (id: number, onEvent: (event: StudyEvent) => void) => makeStudySet(`/lessons/${id}/study`, onEvent),
  exportUrl: (id: number) => `${API_URL}/lessons/${id}/export.md`,
  flashcardsUrl: (id: number) => `${API_URL}/lessons/${id}/flashcards.txt`,
  list: () => request<Lesson[]>("/lessons"),
  clear: () => request<{ deleted: number }>("/lessons", { method: "DELETE" }),
  remove: (id: number) => request<void>(`/lessons/${id}`, { method: "DELETE" }),
};

export const subjectsApi = {
  list: () => request<Subject[]>("/subjects"),
  create: (data: { name: string; color?: SubjectColor }) => post<Subject>("/subjects", data),
  remove: (id: number) => request<void>(`/subjects/${id}`, { method: "DELETE" }),
};

export const appleCalendarApi = {
  status: () => request<AppleCalendarStatus>("/calendar/apple"),
  // Turning it on writes every due date into the "StudySync" calendar before answering.
  setEnabled: (enabled: boolean) =>
    request<AppleCalendarStatus>("/calendar/apple", { method: "PUT", body: JSON.stringify({ enabled }) }),
  sync: () => post<AppleCalendarStatus>("/calendar/apple/sync"),
};

export const documentsApi = {
  list: () => request<StudyDocument[]>("/documents"),
  get: (id: number) => request<StudyDocument>(`/documents/${id}`),
  upload: (data: { file: File; subjectId: number | null; lessonId?: number | null }) => {
    const form = new FormData();
    form.append("file", data.file);
    if (data.subjectId !== null) form.append("subjectId", String(data.subjectId));
    if (data.lessonId != null) form.append("lessonId", String(data.lessonId));
    return request<StudyDocument>("/documents", { method: "POST", body: form });
  },
  update: (id: number, data: { name?: string; subjectId?: number | null; lessonId?: number | null }) =>
    request<StudyDocument>(`/documents/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  resummarize: (id: number) => post<{ ok: true }>(`/documents/${id}/resummarize`),
  remove: (id: number) => request<void>(`/documents/${id}`, { method: "DELETE" }),
  study: (id: number) => request<StudySet | null>(`/documents/${id}/study`),
  makeStudy: (id: number, onEvent: (event: StudyEvent) => void) => makeStudySet(`/documents/${id}/study`, onEvent),
  fileUrl: (id: number, download = false) => `${API_URL}/documents/${id}/file${download ? "?download=1" : ""}`,
  flashcardsUrl: (id: number) => `${API_URL}/documents/${id}/flashcards.txt`,
};

export const resourcesApi = {
  find: (topic: string) => request<TopicResourceResults>(`/resources?topic=${encodeURIComponent(topic)}`),
};

export const reviewApi = {
  stats: () => request<ReviewStats>("/review/stats"),
  due: (subjectId?: number | null) =>
    request<ReviewCard[]>(`/review/due${subjectId === undefined ? "" : `?subjectId=${subjectId ?? "null"}`}`),
  grade: (id: number, grade: "again" | "good" | "easy") =>
    post<{ id: number; box: number; dueOn: string }>(`/review/${id}`, { grade }),
};

export const statusApi = {
  get: () => request<AppStatus>("/status"),
};

export type AskEvent =
  | { type: "sources"; sources: AskSource[] }
  | { type: "text"; text: string }
  | { type: "done" }
  | { type: "error"; error: string };

/** Asks a question about the student's material; calls `onEvent` as the answer streams in. */
export async function ask(
  scope: AskScope,
  question: string,
  history: { role: "user" | "assistant"; content: string }[],
  onEvent: (event: AskEvent) => void,
  signal?: AbortSignal,
) {
  await streamEvents(`/ask`, { ...scope, question, history }, onEvent, signal);
}

/** POSTs and reads the newline-delimited JSON events the backend streams back. */
async function streamEvents<E>(path: string, body: unknown, onEvent: (event: E) => void, signal?: AbortSignal) {
  const res = await fetch(`${API_URL}${path}`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok || !res.body) {
    const body = await res.json().catch(() => null);
    throw new ApiError(res.status, (body && body.error) || res.statusText, body);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newline: number;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line) onEvent(JSON.parse(line) as E);
    }
  }
}

/** What the backend streams while a study set is written: each card as it's ready, then the saved set. */
export type StudyEvent =
  | { type: "card"; card: StudySet["flashcards"][number] }
  | { type: "quiz" }
  | { type: "done"; set: StudySet }
  | { type: "error"; error: string };

/** Streams a study set being written and resolves to the finished one. */
async function makeStudySet(path: string, onEvent: (event: StudyEvent) => void): Promise<StudySet> {
  let set: StudySet | null = null;
  let error = "The connection closed before the flashcards were finished";
  await streamEvents<StudyEvent>(path, {}, (event) => {
    if (event.type === "done") set = event.set;
    else if (event.type === "error") error = event.error;
    onEvent(event);
  });
  if (!set) throw new ApiError(502, error);
  return set;
}

export interface StudyGuide {
  /** "" while the first guide for a subject is still being written */
  markdown: string;
  createdAt: string | null;
  /** a guide is being written right now (POST again to follow it) */
  writing: boolean;
}

export type GuideEvent = { type: "text"; text: string } | { type: "done" } | { type: "error"; error: string };

const guidePath = (subjectId: number | null) => `/guides/${subjectId ?? "unsorted"}`;

export const guidesApi = {
  /** The last guide written for a subject, or null. */
  get: (subjectId: number | null) => request<StudyGuide | null>(guidePath(subjectId)),
  /** Writes the guide again from every summary in the subject (or follows the one being written), streaming it in. */
  write: (subjectId: number | null, onEvent: (event: GuideEvent) => void, signal?: AbortSignal) =>
    streamEvents(guidePath(subjectId), {}, onEvent, signal),
  /** Cancels the guide being written; leaving the page doesn't. */
  stop: (subjectId: number | null) => request<void>(`${guidePath(subjectId)}/writing`, { method: "DELETE" }),
};
