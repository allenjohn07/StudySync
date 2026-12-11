"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { usePanelRef } from "react-resizable-panels";
import { AlertCircle, Check, ChevronRight, Download, FileText, Layers, LogOut, Maximize2, MessageCircle, Minimize2, NotebookPen, PanelLeft, Pencil, Plus, RotateCw, Settings, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { AppSidebar, SessionTitle, whenLabel } from "@/components/app-sidebar";
import { BrandMark } from "@/components/brand-mark";
import { AddToCalendar } from "@/components/calendar-actions";
import { AskPanel } from "@/components/ask-panel";
import { CommandPalette, PaletteButton, usePaletteShortcut } from "@/components/command-palette";
import { AskView } from "@/components/ask-view";
import { DOCUMENT_ACCEPT, DocumentsView } from "@/components/documents-view";
import { HomeOverview } from "@/components/home-overview";
import { KeyTerms } from "@/components/key-terms";
import { ReviewView } from "@/components/review-view";
import { NotesPanel } from "@/components/notes-panel";
import { Spark } from "@/components/spark";
import { StudyPanel } from "@/components/study-panel";
import { ViewTabs } from "@/components/view-tabs";
import { NewSessionDialog, type RecordingTarget } from "@/components/new-session-dialog";
import { ScrollFade } from "@/components/scroll-fade";
import { SessionColumns } from "@/components/session-columns";
import { SettingsDialog } from "@/components/settings-dialog";
import { AskDialog } from "@/components/ask-dialog";
import { SummaryEditor } from "@/components/summary-editor";
import { SummaryStream, summaryRevealMs } from "@/components/summary-stream";
import { ThemeToggle } from "@/components/theme-toggle";
import { TopicResources } from "@/components/topic-resources";
import { Words, splitWords } from "@/components/words";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { ShimmeringText } from "@/components/ui/shimmering-text";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { WritingText } from "@/components/ui/writing-text";
import { useAudioRecorder } from "@/hooks/use-audio-recorder";
import {
  useAddChunk,
  useClearLessons,
  useCreateLesson,
  useDeleteLesson,
  useFinishLesson,
  useLesson,
  useLessons,
  useResumeLesson,
  useResummarize,
  useUpdateSummary,
  useUploadLesson,
} from "@/hooks/use-lessons";
import { useDocuments, useUploadDocument } from "@/hooks/use-documents";
import { useLocalAuth } from "@/hooks/use-local-auth";
import { useSubjects } from "@/hooks/use-subjects";
import { ApiError, lessonsApi } from "@/lib/api";
import type { LessonSummary, StudyDocument } from "@/lib/types";
import { subjectDot } from "@/lib/subjects";
import { cn } from "@/lib/utils";

// How long a summary may run before "Try again" is offered (it normally takes well under half a minute).
const SLOW_SUMMARY_MS = 40_000;

// Two Control taps closer together than this count as a double tap.
const HOTKEY_WINDOW_MS = 400;

const SIDEBAR_KEY = "studysync_sidebar_open";
const DIALOG_FORM_ID = "new-recording-form";

function formatTime(seconds: number) {
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

function errorMessage(err: unknown) {
  return err instanceof ApiError ? err.message : "Couldn't reach the backend. Is it running on port 4000?";
}

/** Open on wide screens unless it was closed last time; closed on phones. Read only in the browser. */
function initialSidebarOpen() {
  if (typeof window === "undefined") return true;
  if (!window.matchMedia("(min-width: 1024px)").matches) return false;
  return localStorage.getItem(SIDEBAR_KEY) !== "0";
}

/** Shown while a summary is being written: after a while it offers to start over, in case it is stuck. */
function SlowSummaryNotice({ onRetry, pending }: { onRetry: () => void; pending: boolean }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setSlow(true), SLOW_SUMMARY_MS);
    return () => clearTimeout(id);
  }, []);
  if (!slow) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
      <span>This is taking longer than usual.</span>
      <Button variant="outline" size="sm" className="gap-1.5" onClick={onRetry} disabled={pending}>
        <RotateCw /> Try again
      </Button>
    </div>
  );
}

export default function DashboardPage() {
  const router = useRouter();
  const { status, logout } = useLocalAuth();
  const createLesson = useCreateLesson();
  const uploadLesson = useUploadLesson();
  const resumeLesson = useResumeLesson();
  const addChunk = useAddChunk();
  const finishLesson = useFinishLesson();
  const deleteLesson = useDeleteLesson();
  const clearLessons = useClearLessons();
  const resummarize = useResummarize();
  const updateSummary = useUpdateSummary();
  const [retries, setRetries] = useState(0); // restarts the "taking too long" timer after each retry
  // The summary turns into an editable form (wording, or a due date the model missed or got wrong).
  const [editingSummary, setEditingSummary] = useState(false);

  const [lessonId, setLessonId] = useState<number | null>(null);
  // What the main area shows: sessions (recording, transcript, summary) or the documents library.
  const [view, setView] = useState<"sessions" | "library" | "review" | "ask">("sessions");
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Ask in a small window over the notes (`draft` is the text selected in them)
  const [askDialog, setAskDialog] = useState<{ open: boolean; draft?: string }>({ open: false });
  // the recording column can be collapsed so the summary takes the whole width
  const recorderPanel = usePanelRef();
  const [recorderCollapsed, setRecorderCollapsed] = useState(false);
  const [documentId, setDocumentId] = useState<number | null>(null);
  // The right column of a session: its summary, study tools, Ask, or the student's own notes.
  const [panel, setPanelState] = useState<"summary" | "study" | "ask" | "notes">("summary");
  const rightRef = useRef<HTMLElement>(null);
  // switching tabs starts the new one from its top
  const setPanel = (next: "summary" | "study" | "ask" | "notes") => {
    setPanelState(next);
    rightRef.current?.scrollTo({ top: 0 });
  };
  const [requestError, setRequestError] = useState<string | null>(null);
  // The session whose summary was just written here: it streams in; opening an old session shows it at once.
  const [streamingId, setStreamingId] = useState<number | null>(null);
  // When a session is continued: its summary as it was, so the old summary stays on screen while the new part
  // is processed and only what's new writes itself in afterwards.
  const [knownSummary, setKnownSummary] = useState<LessonSummary | null>(null);
  // Resolves to the lesson's id (or null if it couldn't be created/continued); chunks wait on it.
  const lessonPromiseRef = useRef<Promise<number | null>>(Promise.resolve(null));

  const [sidebarOpen, setSidebarOpen] = useState(initialSidebarOpen);
  const [paletteOpen, setPaletteOpen] = useState(false);
  usePaletteShortcut(useCallback(() => setPaletteOpen((o) => !o), []));
  const [dialog, setDialog] = useState<{ open: boolean; mode: RecordingTarget["mode"]; sessionId: number | null }>({
    open: false,
    mode: "new",
    sessionId: null,
  });

  const recorder = useAudioRecorder(async (audio, seq, start, final) => {
    const id = await lessonPromiseRef.current;
    if (id === null) return;
    if (!final) {
      // A preview is best-effort: the finished piece will cover it if this one fails.
      await addChunk.mutateAsync({ id, audio, seq, start, final }).catch(() => {});
      return;
    }
    // The finished piece gets one retry, so a brief hiccup doesn't leave a hole in the transcript.
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await addChunk.mutateAsync({ id, audio, seq, start, final });
        return;
      } catch (err) {
        if (attempt === 1) setRequestError(errorMessage(err));
      }
    }
  });
  const lesson = useLesson(lessonId).data;
  const sessions = useLessons().data ?? [];
  const subjects = useSubjects().data ?? [];
  const documents = useDocuments().data ?? [];

  function toggleSidebar(open = !sidebarOpen) {
    setSidebarOpen(open);
    if (window.matchMedia("(min-width: 1024px)").matches) localStorage.setItem(SIDEBAR_KEY, open ? "1" : "0");
  }

  // Hotkey: tapping Control twice quickly opens the new-recording dialog, starts from it, or stops.
  // The handler is kept in a ref so the keydown listener (registered once) always calls the latest version.
  const [hotkeyArmed, setHotkeyArmed] = useState(false);
  const hotkeyRef = useRef<() => void>(() => {});
  useEffect(() => {
    hotkeyRef.current = () => {
      if (status !== "in") return;
      if (recorder.recording) void handleStop();
      else if (dialog.open) (document.getElementById(DIALOG_FORM_ID) as HTMLFormElement | null)?.requestSubmit();
      else if (!finishLesson.isPending && lesson?.status !== "processing") openDialog("new");
    };
  });
  useEffect(() => {
    let lastTap = 0;
    let disarm: ReturnType<typeof setTimeout> | undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Control") {
        lastTap = 0; // Ctrl+C and friends don't count
        clearTimeout(disarm);
        setHotkeyArmed(false);
        return;
      }
      if (e.repeat) return;
      const now = Date.now();
      if (now - lastTap < HOTKEY_WINDOW_MS) {
        lastTap = 0;
        clearTimeout(disarm);
        setHotkeyArmed(false);
        hotkeyRef.current();
      } else {
        lastTap = now;
        setHotkeyArmed(true); // first tap registered: light up the first keycap until the window closes
        clearTimeout(disarm);
        disarm = setTimeout(() => setHotkeyArmed(false), HOTKEY_WINDOW_MS);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      clearTimeout(disarm);
    };
  }, []);

  useEffect(() => {
    if (status === "out") router.replace("/login");
  }, [status, router]);

  // Once a freshly written summary has finished revealing itself, stop treating it as "streaming": otherwise
  // switching to another tab and back unmounts and remounts it, and it writes itself in all over again.
  useEffect(() => {
    if (lesson?.id !== streamingId || lesson?.status !== "done" || !lesson.summary) return;
    const timer = setTimeout(() => setStreamingId(null), summaryRevealMs(lesson.summary) + 300);
    return () => clearTimeout(timer);
  }, [lesson?.id, lesson?.status, lesson?.summary, streamingId]);

  if (status !== "in") return null;

  const processing = finishLesson.isPending || lesson?.status === "processing";
  const summary = lesson?.summary;
  const segments = lesson?.segments ?? [];
  const subject = lesson?.subjectId != null ? subjects.find((s) => s.id === lesson.subjectId) : null;
  // Words fade in as they are heard; an old session opened from the sidebar is shown as plain text.
  const liveTranscript = !!lesson && (lesson.status === "recording" || lesson.id === streamingId);
  const shownError = recorder.error ?? requestError ?? (lesson?.status === "recording" ? lesson.error : null);
  const busy = processing || createLesson.isPending || resumeLesson.isPending || uploadLesson.isPending;
  // an uploaded file being transcribed: progress instead of a live waveform
  const uploading = lesson?.source === "upload" && lesson.status === "processing" && lesson.stage === "transcribing";

  function openDialog(mode: RecordingTarget["mode"], sessionId: number | null = null) {
    setPaletteOpen(false);
    setDialog({ open: true, mode, sessionId });
  }

  async function handleStart(target: RecordingTarget) {
    // nothing should be left floating over the page once recording starts (the search palette can be opened
    // on top of the new-recording dialog, or be open when Ctrl Ctrl starts one)
    setPaletteOpen(false);
    setDialog((d) => ({ ...d, open: false }));
    discardIfFailed();
    setRequestError(null);
    setStreamingId(null);
    setEditingSummary(false);
    setPanel("summary");
    setView("sessions");
    finishLesson.reset();

    if (target.mode === "upload") {
      setKnownSummary(null);
      setLessonId(null);
      try {
        const { id } = await uploadLesson.mutateAsync({ file: target.file, subjectId: target.subjectId, title: target.title || undefined });
        setLessonId(id);
        setStreamingId(id);
        toast.success("Recording added", { description: "It's being transcribed. You can keep working meanwhile." });
      } catch (err) {
        setRequestError(errorMessage(err));
      }
      return;
    }

    if (target.mode === "continue") {
      setKnownSummary(
        sessions.find((s) => s.id === target.id)?.summary ?? (lesson?.id === target.id ? lesson.summary : null),
      );
      setLessonId(target.id);
      if (!(await recorder.start())) return;
      const resumed = resumeLesson.mutateAsync(target.id).then(() => target.id);
      resumed.catch((err) => setRequestError(errorMessage(err)));
      lessonPromiseRef.current = resumed.then(
        (id) => id,
        () => null,
      );
      return;
    }

    setKnownSummary(null);
    setLessonId(null);
    if (!(await recorder.start())) return;
    const created = createLesson.mutateAsync({ subjectId: target.subjectId, title: target.title || undefined });
    created.then(
      ({ id }) => setLessonId(id),
      (err) => setRequestError(errorMessage(err)),
    );
    lessonPromiseRef.current = created.then(
      ({ id }) => id,
      () => null,
    );
  }

  async function handleStop() {
    await recorder.stop();
    const id = await lessonPromiseRef.current;
    if (id === null) return;
    setStreamingId(id);
    finishLesson.mutate(id, { onError: (err) => setRequestError(errorMessage(err)) });
  }

  function handleClearAll() {
    clearLessons.mutate(undefined, {
      onSuccess: () => openSession(null),
      onError: (err) => setRequestError(errorMessage(err)),
    });
  }

  // Write the summary again from the saved transcript (after a failure, or when it takes too long).
  function handleRetry() {
    if (!lesson) return;
    setRequestError(null);
    setStreamingId(lesson.id);
    setEditingSummary(false);
    setRetries((n) => n + 1);
    resummarize.mutate(lesson.id, { onError: (err) => setRequestError(errorMessage(err)) });
  }

  // A new session that failed with nothing to keep is deleted once the user moves on. (A continued one keeps its
  // earlier summary, and one with a transcript can be summarized again, so those stay.)
  function discardIfFailed() {
    if (lesson?.status === "error" && !lesson.summary && lesson.segments.length === 0) deleteLesson.mutate(lesson.id);
  }

  // Switch what the page shows: a past session, or (null) nothing.
  function openSession(id: number | null) {
    discardIfFailed();
    setLessonId(id);
    setRequestError(null);
    setStreamingId(null);
    setKnownSummary(null);
    setEditingSummary(false);
    setPanel("summary");
    setView("sessions");
    finishLesson.reset();
    if (!window.matchMedia("(min-width: 1024px)").matches) setSidebarOpen(false);
  }

  function openView(next: "review" | "ask") {
    if (recorder.recording) return; // the recording controls live in the sessions view
    setPaletteOpen(false);
    setView(next);
    if (!window.matchMedia("(min-width: 1024px)").matches) setSidebarOpen(false);
  }

  function openLibrary(docId: number | null = documentId) {
    if (recorder.recording) return; // the recording controls live in the sessions view
    setPaletteOpen(false);
    setView("library");
    setDocumentId(docId);
    if (!window.matchMedia("(min-width: 1024px)").matches) setSidebarOpen(false);
  }

  function handleDelete(id: number) {
    deleteLesson.mutate(id, {
      onSuccess: () => id === lessonId && openSession(null),
      onError: (err) => setRequestError(errorMessage(err)),
    });
  }

  const summaryEmpty =
    !!summary &&
    !summary.topics.length &&
    !summary.keyPoints.length &&
    !summary.assignments.length &&
    !summary.tasks.length &&
    !summary.studyTip.trim();

  const statusLabel = recorder.recording ? "Recording" : processing ? "Processing" : "Ready";

  return (
    <div className="flex h-dvh flex-col bg-sidebar">
      <header className="flex h-14 shrink-0 items-center border-b border-sidebar-border">
        <div className="flex items-center gap-1 px-3 lg:w-[272px]">
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={sidebarOpen ? "Close sidebar" : "Open sidebar"}
                  aria-expanded={sidebarOpen}
                  onClick={() => toggleSidebar()}
                />
              }
            >
              <PanelLeft />
            </TooltipTrigger>
            <TooltipContent side="bottom">{sidebarOpen ? "Close sidebar" : "Open sidebar"}</TooltipContent>
          </Tooltip>
          <Link href="/" className="ml-1 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
            <BrandMark />
          </Link>
        </div>

        <div className="flex min-w-0 flex-1 items-center justify-between gap-4 px-3 sm:px-5">
          {/* Breadcrumb: subject / session */}
          <nav aria-label="Current session" className="flex min-w-0 items-center gap-1.5 text-sm max-sm:hidden">
            {view === "review" || view === "ask" ? (
              <span className="font-medium text-muted-foreground">{view === "review" ? "Review" : "Ask your classes"}</span>
            ) : view === "library" ? (
              <span className="flex items-center gap-1.5 font-medium">
                <span className="text-muted-foreground">Library</span>
                {documentId !== null && (
                  <>
                    <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/60" />
                    <span className="truncate">{documents.find((d) => d.id === documentId)?.name}</span>
                  </>
                )}
              </span>
            ) : lesson ? (
              <>
                <span className="flex shrink-0 items-center gap-2 text-muted-foreground">
                  <span className={cn("size-2 rounded-full", subjectDot(subject))} />
                  {subject?.name ?? "Unsorted"}
                </span>
                <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/60" />
                <span className="truncate font-medium">
                  <SessionTitle session={lesson} />
                </span>
              </>
            ) : (
              <span className="text-muted-foreground">
                {recorder.recording ? <ShimmeringText text="Starting…" /> : "No session open"}
              </span>
            )}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <PaletteButton onClick={() => setPaletteOpen(true)} />
            <ThemeToggle className="max-sm:hidden" />
            <Tooltip>
              <TooltipTrigger render={<Button variant="ghost" size="icon" aria-label="Settings" onClick={() => setSettingsOpen(true)} />}>
                <Settings />
              </TooltipTrigger>
              <TooltipContent side="bottom">Settings</TooltipContent>
            </Tooltip>
            <Button variant="ghost" size="sm" className="gap-1.5" onClick={logout}>
              <LogOut className="size-3.5" /> <span className="max-sm:hidden">Log out</span>
            </Button>
          </div>
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1">
        {/* Wide screens: the sidebar slides its width open/closed. Phones: it floats over the page. */}
        <div
          className={cn(
            "z-30 shrink-0 overflow-hidden transition-[width,transform] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]",
            "max-lg:absolute max-lg:inset-y-0 max-lg:left-0 max-lg:w-[272px] max-lg:shadow-xl",
            sidebarOpen ? "lg:w-[272px]" : "max-lg:-translate-x-full lg:w-0",
          )}
          inert={!sidebarOpen}
        >
          <AppSidebar
            subjects={subjects}
            sessions={sessions}
            activeId={view === "sessions" ? lessonId : null}
            locked={recorder.recording}
            onUpload={() => openDialog("upload")}
            onLibrary={() => openLibrary()}
            libraryOpen={view === "library"}
            current={view}
            onReview={() => openView("review")}
            onAsk={() => openView("ask")}
            documentCount={documents.length}
            deleting={deleteLesson.isPending}
            clearing={clearLessons.isPending}
            onNew={() => openDialog("new")}
            onSelect={openSession}
            onDelete={handleDelete}
            onClearAll={handleClearAll}
          />
        </div>
        {sidebarOpen && (
          <button
            type="button"
            aria-label="Close sidebar"
            className="absolute inset-0 z-20 bg-black/20 lg:hidden"
            onClick={() => toggleSidebar(false)}
          />
        )}

        {view === "review" ? (
          <ReviewView
            subjects={subjects}
            onOpenSource={(card) => (card.source.kind === "lesson" ? openSession(card.source.id) : openLibrary(card.source.id))}
          />
        ) : view === "ask" ? (
          <AskView
            subjects={subjects}
            sessions={sessions}
            documents={documents}
            initialSubjectId={lesson?.subjectId ?? subjects[0]?.id ?? null}
          />
        ) : view === "library" ? (
          <DocumentsView
            subjects={subjects}
            sessions={sessions}
            documents={documents}
            selectedId={documentId}
            onSelect={setDocumentId}
            onOpenSession={openSession}
          />
        ) : (
        <SessionColumns
          recording={recorder.recording}
          recorderRef={recorderPanel}
          onRecorderCollapsedChange={setRecorderCollapsed}
          left={
          /* Left: recorder and live transcript */
          <section className="flex min-h-0 min-w-0 flex-col px-5 py-6 sm:px-10 sm:py-8 lg:h-full lg:overflow-hidden">
            <div className="flex h-8 items-center justify-between">
              <span
                className={cn(
                  "inline-flex h-7 items-center gap-2 rounded-full border border-border px-2.5 text-[13px] font-medium transition-colors",
                  recorder.recording && "border-destructive/30 bg-destructive/[0.06] text-destructive",
                )}
              >
                <span className="relative flex size-2">
                  {recorder.recording && (
                    <span className="absolute inset-0 animate-ping rounded-full bg-destructive opacity-60" />
                  )}
                  <span
                    className={cn(
                      "relative size-2 rounded-full",
                      recorder.recording ? "bg-destructive" : processing ? "bg-highlight" : "bg-muted-foreground/40",
                    )}
                  />
                </span>
                {processing && !recorder.recording ? <ShimmeringText text={statusLabel} /> : statusLabel}
              </span>
              <span className="font-mono text-sm text-muted-foreground tabular-nums">
                {formatTime(recorder.elapsed)}
              </span>
            </div>

            {uploading ? (
              <UploadProgress progress={lesson.progress ?? 0} onCancel={() => handleDelete(lesson.id)} />
            ) : (
            <div
              aria-label="Audio waveform"
              className={cn(
                "my-6 flex h-16 items-center gap-[3px] overflow-hidden transition-opacity duration-300",
                !recorder.recording && "opacity-30",
              )}
            >
              {recorder.levels.map((level, i) => (
                <i
                  key={i}
                  className="w-[3px] shrink-0 rounded-full bg-foreground transition-[height] duration-100 ease-out"
                  style={{ height: Math.round(4 + level * 44) }}
                />
              ))}
              <span className="mx-1 h-12 w-[3px] shrink-0 rounded-full bg-destructive" />
              {Array.from({ length: 12 }).map((_, i) => (
                <b key={i} className="size-[3px] shrink-0 rounded-full bg-foreground/20" />
              ))}
            </div>
            )}

            <h2 className="section-rule mb-3">Transcript</h2>
            <ScrollFade className="min-h-48 flex-1 max-lg:max-h-80" follow={liveTranscript} watch={lesson?.segments}>
              {segments.length > 0 ? (
                <div className="grid gap-3 py-1">
                  {segments.map((seg) => (
                    <div key={seg.seq} className="grid grid-cols-[48px_1fr] gap-3 text-[15px] leading-relaxed">
                      <time className="pt-[3px] font-mono text-xs text-muted-foreground tabular-nums">
                        {formatTime(seg.start)}
                      </time>
                      <p>
                        <Words words={splitWords(seg.text)} animate={liveTranscript} />
                      </p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[15px] text-muted-foreground" role={recorder.recording ? "status" : undefined}>
                  {recorder.recording ? (
                    <ShimmeringText text="Listening… the first words appear in a moment." />
                  ) : (
                    "Start a recording and the transcript shows up here as you talk."
                  )}
                </p>
              )}
            </ScrollFade>

            {shownError && (
              <Alert variant="destructive" className="mt-4">
                <AlertCircle />
                <AlertDescription>{shownError}</AlertDescription>
              </Alert>
            )}

            <div className="mt-6 flex flex-wrap items-center gap-2">
              {recorder.recording ? (
                <>
                  <Button variant="outline" size="lg" className="gap-2.5 px-4" onClick={handleStop}>
                    <span className="size-2.5 rounded-[3px] bg-destructive" />
                    Stop
                  </Button>
                  <p role="status" className="ml-2 text-sm font-medium">
                    <ShimmeringText text="Transcribing…" />
                  </p>
                </>
              ) : (
                <>
                  <Button size="lg" className="gap-2 px-4" onClick={() => openDialog("new")} disabled={busy}>
                    <Plus /> New recording
                  </Button>
                  {lesson?.status === "done" && (
                    <Button
                      variant="outline"
                      size="lg"
                      className="gap-2 px-4"
                      disabled={busy}
                      onClick={() => handleStart({ mode: "continue", id: lesson.id })}
                    >
                      <span className="size-2 rounded-full bg-destructive" />
                      Continue this session
                    </Button>
                  )}
                </>
              )}
            </div>
            <p className="mt-4 flex items-center gap-1 text-xs text-muted-foreground">
              <Kbd className={cn("transition-colors duration-100", hotkeyArmed && "border-foreground/30 bg-highlight text-highlight-foreground")}>
                Ctrl
              </Kbd>
              <Kbd>Ctrl</Kbd>
              <span className="ml-1">to {recorder.recording ? "stop" : "start"} recording</span>
            </p>
          </section>
          }
          right={
          /* Right: summary */
          <section
            ref={rightRef}
            className={cn(
              "relative min-w-0 border-t border-border px-5 py-6 sm:px-10 sm:py-8 lg:h-full lg:overflow-y-auto lg:border-t-0",
              // Ask and Notes: the question box / toolbar sit at the bottom of the column
              lesson?.status === "done" && (panel === "ask" || panel === "notes") && "lg:flex lg:flex-col lg:pb-0!",
            )}
          >
            {/* give the summary the whole width (the recording column folds away), and back */}
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="absolute top-3 right-3 text-muted-foreground max-lg:hidden"
                    aria-label={recorderCollapsed ? "Show recording" : "Expand summary"}
                    disabled={recorder.recording && !recorderCollapsed}
                    onClick={() => (recorderCollapsed ? recorderPanel.current?.expand() : recorderPanel.current?.collapse())}
                  />
                }
              >
                {recorderCollapsed ? <Minimize2 /> : <Maximize2 />}
              </TooltipTrigger>
              <TooltipContent side="left">{recorderCollapsed ? "Show recording" : "Expand summary"}</TooltipContent>
            </Tooltip>
            <div className={cn("mb-6 flex flex-col gap-3", !lesson && !recorder.recording && "hidden")}>
              <div className="min-w-0">
                {/* the session's own name; "Summary" until one is open */}
                <h1 className="text-xl leading-tight font-semibold tracking-[-0.02em] break-words">
                  {lesson && lesson.status === "done" ? (
                    <WritingText key={lesson.title} text={lesson.title} />
                  ) : (
                    <WritingText text="Summary" />
                  )}
                </h1>
                {lesson && (
                  <p className="mt-1 text-sm text-muted-foreground">{whenLabel(lesson.createdAt)}</p>
                )}
              </div>
              {summary && !summaryEmpty && !processing && !editingSummary && lesson && (
                <div className="flex h-7 items-center gap-1">
                  <p className="mr-3 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                    <Check className="size-4" /> Saved
                  </p>
                  {panel === "summary" && (
                    <Button variant="ghost" size="xs" className="gap-1.5" onClick={() => setEditingSummary(true)}>
                      <Pencil /> Edit
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="xs"
                    className="gap-1.5"
                    nativeButton={false}
                    render={<a href={lessonsApi.exportUrl(lesson.id)} download />}
                    title="Summary, your notes and the transcript as a Markdown file"
                  >
                    <Download /> Export
                  </Button>
                </div>
              )}
            </div>

            {lesson && lesson.status === "done" && !processing && !editingSummary && (
              <ViewTabs
                className="-mt-2 mb-6"
                value={panel}
                onChange={setPanel}
                tabs={[
                  { value: "summary", label: "Summary", icon: <FileText className="size-3.5" /> },
                  { value: "study", label: "Study", icon: <Layers className="size-3.5" />, disabled: !summary || summaryEmpty },
                  { value: "ask", label: "Ask", icon: <MessageCircle className="size-3.5" />, disabled: !lesson.segments.length },
                  { value: "notes", label: "Notes", icon: <NotebookPen className="size-3.5" /> },
                ]}
              />
            )}

            {lesson && lesson.status === "done" && panel === "study" && (
              <StudyPanel key={lesson.id} source={{ kind: "lesson", id: lesson.id }} ready={!!summary && !summaryEmpty} />
            )}
            {lesson && lesson.status === "done" && panel === "ask" && (
              <AskPanel
                key={lesson.id}
                className="lg:flex-1"
                // level with the bottom of the left column (the Ctrl Ctrl hint under the recording buttons)
                composerClassName="lg:pb-8"
                scope={{ lessonId: lesson.id }}
                scopeLabel="this class"
                suggestions={[
                  ...(summary?.topics.slice(0, 2).map((t) => `Explain \u201c${t}\u201d simply, with an example from class`) ?? []),
                  "What is most likely to be on the exam?",
                  "What should I review before next class?",
                ]}
              />
            )}
            {lesson && lesson.status === "done" && panel === "notes" && (
              <NotesPanel
                key={lesson.id}
                className="lg:flex-1"
                lessonId={lesson.id}
                initial={lesson.notes}
                initialFormat={lesson.notesFormat}
                onAsk={
                  lesson.segments.length
                    ? (selection) => setAskDialog({ open: true, draft: selection && `Explain this from class: \u201c${selection.slice(0, 600)}\u201d` })
                    : undefined
                }
              />
            )}

            {(panel === "summary" || !lesson || lesson.status !== "done") && (
            <>

            {processing && (
              <p role="status" className="mb-6 text-[15px] font-medium">
                <ShimmeringText
                  text={
                    knownSummary
                      ? "Adding what's new…"
                      : lesson?.stage === "summarizing"
                        ? lesson.progress
                          ? `Summarizing a long lecture… ${lesson.progress}%`
                          : "Summarizing…"
                        : uploading
                          ? "Transcribing your recording…"
                          : "Thinking…"
                  }
                />
              </p>
            )}

            {processing && lesson?.stage === "summarizing" && (
              <SlowSummaryNotice key={`${lesson.id}-${retries}`} onRetry={handleRetry} pending={resummarize.isPending} />
            )}

            {lesson?.status === "error" && (
              <div className="mb-6 flex flex-col items-start gap-3">
                <Alert variant="destructive">
                  <AlertCircle />
                  <AlertDescription>Something went wrong: {lesson.error}</AlertDescription>
                </Alert>
                {/* the transcript was saved, so the summary can be written again */}
                {lesson.segments.length > 0 && (
                  <Button variant="outline" className="gap-2" onClick={handleRetry} disabled={resummarize.isPending}>
                    <RotateCw /> Summarize again
                  </Button>
                )}
              </div>
            )}

            {!processing && !summary && lesson?.status !== "error" &&
              (!lesson && !recorder.recording ? (
                <HomeOverview
                  sessions={sessions}
                  subjects={subjects}
                  documents={documents}
                  onOpenSession={openSession}
                  onNew={() => openDialog("new")}
                  onUpload={() => openDialog("upload")}
                  onLibrary={() => openLibrary()}
                  onReview={() => openView("review")}
                  onAsk={() => openView("ask")}
                />
              ) : (
                <EmptySummary recording={recorder.recording} />
              ))}

            {summaryEmpty && (
              <p className="text-[15px] text-muted-foreground">
                There wasn&apos;t enough said to put together a summary.
              </p>
            )}

            {summary && !summaryEmpty && lesson && !processing && editingSummary && (
              <SummaryEditor
                summary={summary}
                saving={updateSummary.isPending}
                onCancel={() => setEditingSummary(false)}
                onSave={(next) =>
                  updateSummary.mutate(
                    { id: lesson.id, summary: next },
                    {
                      onSuccess: () => {
                        setEditingSummary(false);
                        toast.success("Summary updated", { description: "Due dates in your calendar were updated too." });
                      },
                      onError: (err) => toast.error("Couldn't save your changes", { description: errorMessage(err) }),
                    },
                  )
                }
              />
            )}

            {/* a continued session keeps its summary on screen while the new part is added */}
            {summary && !summaryEmpty && lesson && (!processing || knownSummary) && !editingSummary && (
              <div className={cn("transition-opacity duration-300", processing && "opacity-60")}>
                <SummaryStream
                  key={`${lesson.id}-${retries}`}
                  summary={summary}
                  animate={lesson.id === streamingId}
                  known={knownSummary ?? undefined}
                  size="lg"
                  assignmentActions={(index) => {
                    const a = summary.assignments[index];
                    if (!a?.dueDate || !/^\d{4}-\d{2}-\d{2}$/.test(a.dueDate)) return null;
                    return (
                      <AddToCalendar
                        index={index}
                        item={{ title: a.title, dueDate: a.dueDate, sessionId: lesson.id, sessionTitle: lesson.title, subject: subject ?? null }}
                      />
                    );
                  }}
                />
                <KeyTerms
                  terms={summary.keyTerms ?? []}
                  className={cn("mt-8", lesson.id === streamingId && !knownSummary && "animate-in fade-in-0 fill-mode-both delay-700 duration-700")}
                />
                <TopicResources
                  key={`resources-${lesson.id}`}
                  topics={summary.topics}
                  className={cn(
                    "mt-8",
                    lesson.id === streamingId && !knownSummary && "animate-in fade-in-0 fill-mode-both delay-1000 duration-700",
                  )}
                />
                {!recorder.recording && (
                  <SessionDocuments lessonId={lesson.id} subjectId={lesson.subjectId} documents={documents} onOpen={(id) => openLibrary(id)} />
                )}
              </div>
            )}
            </>
            )}
          </section>
          }
        />
        )}
      </div>

      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
      {lesson && (
        <AskDialog
          key={`${lesson.id}-${askDialog.draft ?? ""}`}
          open={askDialog.open}
          onOpenChange={(open) => setAskDialog((d) => ({ ...d, open }))}
          scope={{ lessonId: lesson.id }}
          scopeLabel="this class"
          initialDraft={askDialog.draft}
          suggestions={[
            ...(summary?.topics.slice(0, 2).map((t) => `Explain \u201c${t}\u201d simply, with an example from class`) ?? []),
            "What is most likely to be on the exam?",
          ]}
        />
      )}

      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        sessions={sessions}
        subjects={subjects}
        activeSession={lesson ?? null}
        locked={recorder.recording}
        onOpenSession={openSession}
        onNewRecording={() => openDialog("new")}
        onUpload={() => openDialog("upload")}
        onLibrary={() => openLibrary()}
        onReview={() => openView("review")}
        onAsk={() => openView("ask")}
        documents={documents}
        onOpenDocument={(id) => openLibrary(id)}
        onContinue={(id) => void handleStart({ mode: "continue", id })}
        onToggleSidebar={() => toggleSidebar()}
        onLogout={logout}
      />

      <NewSessionDialog
        open={dialog.open}
        onOpenChange={(open) => setDialog((d) => ({ ...d, open }))}
        subjects={subjects}
        sessions={sessions}
        initialMode={dialog.mode}
        initialSessionId={dialog.sessionId}
        hotkeyArmed={hotkeyArmed}
        onStart={handleStart}
        formId={DIALOG_FORM_ID}
      />
    </div>
  );
}

function EmptySummary({ recording }: { recording: boolean }) {
  return (
    <div className="dot-grid flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-border px-6 py-16 text-center">
      <p className="text-sm font-medium">{recording ? "Listening…" : "Nothing summarized yet"}</p>
      <p className="max-w-xs text-sm text-muted-foreground">
        {recording
          ? "The summary is written when you stop recording."
          : "Pick a session from the sidebar, or start a new recording. Topics, key points and due dates show up here."}
      </p>
    </div>
  );
}

/** An uploaded recording being transcribed, in place of the live waveform. */
function UploadProgress({ progress, onCancel }: { progress: number; onCancel: () => void }) {
  return (
    <div className="my-6 flex h-16 items-center gap-4 rounded-2xl border border-border px-4">
      <Spark active className="size-5" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between text-[13px]">
          <span className="font-medium">Transcribing the file</span>
          <span className="font-mono text-xs text-muted-foreground tabular-nums">{progress}%</span>
        </div>
        <div className="mt-2 h-1 overflow-hidden rounded-full bg-muted">
          <div className="h-full rounded-full bg-clay transition-[width] duration-500" style={{ width: `${Math.max(3, progress)}%` }} />
        </div>
      </div>
      <Button variant="ghost" size="icon-sm" aria-label="Cancel upload" title="Cancel" onClick={onCancel}>
        <X />
      </Button>
    </div>
  );
}

/** Documents attached to this session (slides for this lecture…), linking to the library; more can be attached. */
function SessionDocuments({
  lessonId,
  subjectId,
  documents,
  onOpen,
}: {
  lessonId: number;
  subjectId: number | null;
  documents: StudyDocument[];
  onOpen: (id: number) => void;
}) {
  const attached = documents.filter((d) => d.lessonId === lessonId);
  const upload = useUploadDocument();
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <section className="mt-8 flex flex-col gap-2.5">
      <h2 className="label-mono">Slides and readings</h2>
      <div className="flex flex-wrap gap-1.5">
        {attached.map((d) => (
          <button
            key={d.id}
            type="button"
            onClick={() => onOpen(d.id)}
            className="inline-flex h-8 max-w-full items-center gap-2 rounded-lg border border-border px-3 text-[13px] font-medium transition-colors hover:bg-accent"
          >
            {d.status === "processing" ? <Spark active className="size-3.5" /> : <FileText className="size-3.5 text-muted-foreground" />}
            <span className="truncate">{d.name}</span>
          </button>
        ))}
        <button
          type="button"
          disabled={upload.isPending}
          onClick={() => inputRef.current?.click()}
          className="inline-flex h-8 items-center gap-2 rounded-lg border border-dashed border-border px-3 text-[13px] font-medium text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground disabled:opacity-50"
        >
          <Upload className="size-3.5" /> {upload.isPending ? "Adding…" : attached.length ? "Add another" : "Attach slides or a reading"}
        </button>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept={DOCUMENT_ACCEPT}
          className="hidden"
          onChange={async (e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            for (const file of files) {
              try {
                await upload.mutateAsync({ file, subjectId, lessonId });
              } catch (err) {
                toast.error(`Couldn't add ${file.name}`, { description: errorMessage(err) });
              }
            }
          }}
        />
      </div>
    </section>
  );
}
