"use client";

import { useState } from "react";
import { Check, FileAudio, Plus, Search, Upload, X } from "lucide-react";
import { whenLabel } from "@/components/app-sidebar";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { useCreateSubject } from "@/hooks/use-subjects";
import { ApiError } from "@/lib/api";
import { subjectDot } from "@/lib/subjects";
import type { Lesson, Subject } from "@/lib/types";
import { cn } from "@/lib/utils";

export type RecordingTarget =
  | { mode: "new"; subjectId: number | null; title: string }
  | { mode: "continue"; id: number }
  | { mode: "upload"; subjectId: number | null; title: string; file: File };

type Mode = RecordingTarget["mode"];

const LAST_SUBJECT_KEY = "studysync_last_subject";

function lastSubject(subjects: Subject[]): number | null {
  if (typeof window === "undefined") return null;
  const id = Number(localStorage.getItem(LAST_SUBJECT_KEY));
  return subjects.some((s) => s.id === id) ? id : null;
}

/**
 * Asked before every recording: file it under a subject (or start one), or keep recording into an
 * earlier session. Mounted fresh each time it opens, so it always starts from the given defaults.
 */
export function NewSessionDialog({
  open,
  onOpenChange,
  subjects,
  sessions,
  initialMode = "new",
  initialSessionId = null,
  hotkeyArmed,
  onStart,
  formId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  subjects: Subject[];
  sessions: Lesson[];
  initialMode?: Mode;
  initialSessionId?: number | null;
  hotkeyArmed: boolean;
  onStart: (target: RecordingTarget) => void;
  /** Lets the page submit the form (the Ctrl Ctrl hotkey). */
  formId?: string;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* After starting, don't send focus back to the button that opened it (it would show a focus ring). */}
      <DialogContent className="gap-5 sm:max-w-[480px]" finalFocus={(type) => (type === "keyboard" ? false : true)}>
        {open && (
          <DialogBody
            subjects={subjects}
            sessions={sessions}
            initialMode={initialMode}
            initialSessionId={initialSessionId}
            hotkeyArmed={hotkeyArmed}
            onCancel={() => onOpenChange(false)}
            onStart={onStart}
            formId={formId}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function DialogBody({
  subjects,
  sessions,
  initialMode,
  initialSessionId,
  hotkeyArmed,
  onCancel,
  onStart,
  formId,
}: {
  subjects: Subject[];
  sessions: Lesson[];
  initialMode: Mode;
  initialSessionId: number | null;
  hotkeyArmed: boolean;
  onCancel: () => void;
  onStart: (target: RecordingTarget) => void;
  formId?: string;
}) {
  const continuable = sessions.filter((s) => s.status === "done");
  const [mode, setMode] = useState<Mode>(initialMode === "continue" && !continuable.length ? "new" : initialMode);
  const [subjectId, setSubjectId] = useState<number | null>(() => lastSubject(subjects));
  const [title, setTitle] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [sessionId, setSessionId] = useState<number | null>(
    initialSessionId ?? continuable[0]?.id ?? null,
  );
  // The "+ New subject" field. A name typed there counts as the chosen subject: starting creates it first,
  // so a session is never filed as Unsorted just because the ✓ wasn't pressed.
  const [draft, setDraft] = useState<{ adding: boolean; name: string }>({ adding: subjects.length === 0, name: "" });
  const [subjectError, setSubjectError] = useState<string | null>(null);
  const createSubject = useCreateSubject();
  const draftName = draft.adding ? draft.name.trim() : "";

  const canStart =
    (mode === "new" || (mode === "upload" && file !== null) || (mode === "continue" && sessionId !== null)) &&
    !createSubject.isPending;

  async function submit(e?: React.FormEvent) {
    e?.preventDefault();
    if (!canStart) return;
    if (mode === "continue") {
      if (sessionId !== null) onStart({ mode: "continue", id: sessionId });
      return;
    }
    let chosen = subjectId;
    if (draftName) {
      setSubjectError(null);
      try {
        chosen = (await createSubject.mutateAsync({ name: draftName })).id;
      } catch (err) {
        setSubjectError(err instanceof ApiError ? err.message : "Couldn't add the subject.");
        return;
      }
    }
    if (chosen === null) localStorage.removeItem(LAST_SUBJECT_KEY);
    else localStorage.setItem(LAST_SUBJECT_KEY, String(chosen));
    if (mode === "upload" && file) onStart({ mode: "upload", subjectId: chosen, title: title.trim(), file });
    else onStart({ mode: "new", subjectId: chosen, title: title.trim() });
  }

  return (
    <form id={formId} onSubmit={submit} className="contents">
      <DialogHeader>
        <DialogTitle className="text-[15px] font-semibold tracking-[-0.01em]">
          {mode === "upload" ? "Add a recording" : "New recording"}
        </DialogTitle>
        <DialogDescription>
          {mode === "upload"
            ? "A voice memo or lecture video from elsewhere, transcribed and summarized on this computer."
            : "File it under a subject, or keep recording into an earlier session."}
        </DialogDescription>
      </DialogHeader>

      <Segmented
        value={mode}
        onChange={setMode}
        options={[
          { value: "new", label: "New session" },
          { value: "continue", label: "Continue", disabled: !continuable.length },
          { value: "upload", label: "Upload a file" },
        ]}
      />

      <div className="min-h-[236px]">
        {mode === "upload" && (
          <FileField
            file={file}
            onChange={(chosen) => {
              // fill the title from the file name, and keep following the file until the title is typed over
              const previous = file ? nameFromFile(file.name) : "";
              setFile(chosen);
              const name = chosen ? nameFromFile(chosen.name) : "";
              if (!title.trim() || title === previous) setTitle(name);
            }}
          />
        )}
        {mode !== "continue" ? (
          <NewSessionFields
            subjects={subjects}
            subjectId={subjectId}
            onSubjectChange={setSubjectId}
            title={title}
            onTitleChange={setTitle}
            draft={draft}
            onDraftChange={setDraft}
            createSubject={createSubject}
            error={subjectError}
            onError={setSubjectError}
          />
        ) : (
          <ContinueFields
            subjects={subjects}
            sessions={continuable}
            sessionId={sessionId}
            onChange={setSessionId}
          />
        )}
      </div>

      <DialogFooter className="sm:justify-between">
        <p className="hidden items-center gap-1 text-xs text-muted-foreground sm:flex">
          <Kbd className={cn("transition-colors", hotkeyArmed && "border-foreground/30 bg-highlight text-highlight-foreground")}>
            Ctrl
          </Kbd>
          <Kbd>Ctrl</Kbd>
          <span className="ml-1">to start</span>
        </p>
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" disabled={!canStart} className="gap-2">
            {mode === "upload" ? <Upload /> : <span className="size-2 rounded-full bg-destructive" />}
            {mode === "new" ? "Start recording" : mode === "upload" ? "Transcribe" : "Continue recording"}
          </Button>
        </div>
      </DialogFooter>
    </form>
  );
}

function Segmented<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: string; disabled?: boolean }[];
}) {
  const index = options.findIndex((o) => o.value === value);
  return (
    <div
      role="tablist"
      className="relative grid rounded-lg bg-muted p-0.5 dark:bg-white/[0.05]"
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      <span
        aria-hidden="true"
        style={{ width: `calc(${100 / options.length}% - ${4 / options.length}px)`, transform: `translateX(${index * 100}%)` }}
        className="absolute inset-y-0.5 left-0.5 rounded-[7px] bg-card shadow-[0_1px_2px_oklch(0_0_0/0.08),0_0_0_1px_var(--border)] transition-transform duration-200 ease-out dark:bg-white/10"
      />
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={o.value === value}
          disabled={o.disabled}
          onClick={() => onChange(o.value)}
          className={cn(
            "relative z-10 h-8 rounded-[7px] text-[13px] font-medium text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-40",
            o.value === value && "text-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** "Lecture 5 - Thermodynamics.m4a" → "Lecture 5 - Thermodynamics"; phone defaults ("New Recording 12") give nothing. */
function nameFromFile(filename: string) {
  const base = filename.replace(/\.[^.]+$/, "").replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();
  if (/^(new recording|recording|audio|voice|memo|img|vid|video|untitled|zoom|screen recording)\b/i.test(base)) return "";
  if ((base.match(/\p{L}/gu) ?? []).length < 4) return "";
  return base.slice(0, 80);
}

const AUDIO_ACCEPT = "audio/*,video/*,.m4a,.mp3,.wav,.aac,.ogg,.opus,.flac,.webm,.mp4,.mov,.mkv,.aiff,.caf";

/** Pick or drop the audio/video file to transcribe. */
function FileField({ file, onChange }: { file: File | null; onChange: (file: File | null) => void }) {
  const [dragging, setDragging] = useState(false);
  const size = file ? (file.size < 1024 * 1024 ? `${Math.round(file.size / 1024)} KB` : `${(file.size / 1024 / 1024).toFixed(1)} MB`) : "";
  if (file) {
    return (
      <div className="mb-5 flex items-center gap-3 rounded-xl border border-border bg-card px-3 py-2.5 shadow-xs dark:bg-white/[0.03]">
        <FileAudio className="size-5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13.5px] font-medium">{file.name}</span>
          <span className="text-xs text-muted-foreground">{size}</span>
        </span>
        <Button type="button" variant="ghost" size="icon-xs" aria-label="Remove file" onClick={() => onChange(null)}>
          <X />
        </Button>
      </div>
    );
  }
  return (
    <label
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        const dropped = e.dataTransfer.files[0];
        if (dropped) onChange(dropped);
      }}
      className={cn(
        "mb-5 flex cursor-pointer flex-col items-center gap-1.5 rounded-xl border border-dashed px-4 py-6 text-center transition-colors hover:border-foreground/25 hover:bg-accent/40",
        dragging ? "border-clay/60 bg-clay/[0.05]" : "border-border",
      )}
    >
      <Upload className="size-5 text-muted-foreground" />
      <span className="text-[13.5px] font-medium">Drop an audio or video file, or click to choose</span>
      <span className="text-xs text-muted-foreground">MP3, M4A, WAV, MP4, MOV… up to 500 MB</span>
      <input
        type="file"
        accept={AUDIO_ACCEPT}
        className="sr-only"
        onChange={(e) => {
          const chosen = e.target.files?.[0];
          if (chosen) onChange(chosen);
        }}
      />
    </label>
  );
}

function FieldLabel({ children, htmlFor, hint }: { children: React.ReactNode; htmlFor?: string; hint?: string }) {
  return (
    <label htmlFor={htmlFor} className="mb-2 flex items-baseline justify-between text-[13px] font-medium">
      {children}
      {hint && <span className="text-xs font-normal text-muted-foreground">{hint}</span>}
    </label>
  );
}

const chip =
  "inline-flex h-8 items-center gap-2 rounded-lg border px-3 text-[13px] font-medium transition-[background-color,border-color,box-shadow,transform] duration-150 ease-out outline-none focus-visible:ring-2 focus-visible:ring-ring/50 active:scale-[0.97]";

function NewSessionFields({
  subjects,
  subjectId,
  onSubjectChange,
  title,
  onTitleChange,
  draft,
  onDraftChange,
  createSubject,
  error,
  onError,
}: {
  subjects: Subject[];
  subjectId: number | null;
  onSubjectChange: (id: number | null) => void;
  title: string;
  onTitleChange: (title: string) => void;
  draft: { adding: boolean; name: string };
  onDraftChange: (draft: { adding: boolean; name: string }) => void;
  createSubject: ReturnType<typeof useCreateSubject>;
  error: string | null;
  onError: (error: string | null) => void;
}) {
  const { adding, name } = draft;
  const setAdding = (value: boolean) => onDraftChange({ adding: value, name: value ? name : "" });
  const setName = (value: string) => onDraftChange({ adding: true, name: value });
  // while a new subject name is typed, it is the selection
  const draftActive = adding && name.trim() !== "";

  function addSubject() {
    const trimmed = name.trim();
    if (!trimmed) return setAdding(false);
    onError(null);
    createSubject.mutate(
      { name: trimmed },
      {
        onSuccess: (subject) => {
          onSubjectChange(subject.id);
          onDraftChange({ adding: false, name: "" });
        },
        onError: (err) => onError(err instanceof ApiError ? err.message : "Couldn't add the subject."),
      },
    );
  }

  const option = (id: number | null, label: React.ReactNode, dot: string) => {
    const selected = !draftActive && subjectId === id;
    return (
      <button
        key={id ?? "unsorted"}
        type="button"
        role="radio"
        aria-checked={selected}
        onClick={() => {
          onSubjectChange(id);
          if (draftActive) onDraftChange({ adding: false, name: "" });
        }}
        className={cn(
          chip,
          selected
            ? "border-foreground/30 bg-accent text-foreground dark:bg-white/10"
            : "border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground dark:bg-white/[0.03]",
        )}
      >
        <span className={cn("size-2 rounded-full", dot)} />
        {label}
        {selected && <Check className="-mr-1 size-3.5" />}
      </button>
    );
  };

  return (
    <div className="flex flex-col gap-5">
      <div>
        <FieldLabel hint="Subject or class">Subject</FieldLabel>
        <div role="radiogroup" aria-label="Subject" className="flex flex-wrap gap-1.5">
          {subjects.map((s) => option(s.id, s.name, subjectDot(s)))}
          {option(null, "Unsorted", subjectDot(null))}
          {adding ? (
            <span className={cn(chip, "border-ring bg-card pr-1 pl-3 shadow-[0_0_0_3px_var(--border)] dark:bg-white/[0.03]")}>
              <input
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addSubject();
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation(); // close the field, not the dialog
                    setAdding(false);
                    setName("");
                  }
                }}
                placeholder="e.g. Physics 101"
                aria-label="New subject name"
                maxLength={60}
                className="w-32 bg-transparent outline-none placeholder:text-muted-foreground"
              />
              <Button type="button" size="icon-xs" onClick={addSubject} disabled={createSubject.isPending} aria-label="Add subject">
                <Check />
              </Button>
            </span>
          ) : (
            <button
              type="button"
              onClick={() => setAdding(true)}
              className={cn(chip, "border-dashed border-border text-muted-foreground hover:border-foreground/30 hover:text-foreground")}
            >
              <Plus className="size-3.5" /> New subject
            </button>
          )}
        </div>
        {error ? (
          <p className="mt-2 text-xs text-destructive">{error}</p>
        ) : (
          draftActive && (
            <p className="mt-2 text-xs text-muted-foreground">
              &ldquo;{name.trim()}&rdquo; is added as a new subject when you start.
            </p>
          )
        )}
      </div>

      <div>
        <FieldLabel htmlFor="session-title" hint="Optional">
          Name
        </FieldLabel>
        <Input
          id="session-title"
          value={title}
          onChange={(e) => onTitleChange(e.target.value)}
          placeholder="e.g. Week 6: Thermodynamics"
          maxLength={80}
          autoComplete="off"
        />
        <p className="mt-2 text-xs text-muted-foreground">Leave it empty and it is named after its topics.</p>
      </div>
    </div>
  );
}

function ContinueFields({
  subjects,
  sessions,
  sessionId,
  onChange,
}: {
  subjects: Subject[];
  sessions: Lesson[];
  sessionId: number | null;
  onChange: (id: number) => void;
}) {
  const [query, setQuery] = useState("");
  const byId = new Map(subjects.map((s) => [s.id, s]));
  const needle = query.trim().toLowerCase();
  const shown = needle
    ? sessions.filter(
        (s) =>
          s.title.toLowerCase().includes(needle) ||
          (s.subjectId !== null && byId.get(s.subjectId)?.name.toLowerCase().includes(needle)),
      )
    : sessions;

  return (
    <div className="flex flex-col gap-2">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Find a session"
          aria-label="Find a session"
          className="pl-9"
          autoComplete="off"
        />
      </div>
      <div
        role="radiogroup"
        aria-label="Session to continue"
        className="-mx-1 flex max-h-[188px] flex-col gap-px overflow-y-auto px-1 py-1"
      >
        {shown.length === 0 && <p className="px-2 py-3 text-sm text-muted-foreground">No sessions match.</p>}
        {shown.map((s) => {
          const subject = s.subjectId !== null ? byId.get(s.subjectId) : null;
          const selected = s.id === sessionId;
          return (
            <button
              key={s.id}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onChange(s.id)}
              className={cn(
                "flex items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50",
                selected && "bg-accent dark:bg-white/10",
              )}
            >
              <span className={cn("size-2 shrink-0 rounded-full", subjectDot(subject))} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium">{s.title}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {subject?.name ?? "Unsorted"} · {whenLabel(s.createdAt)}
                </span>
              </span>
              <span
                className={cn(
                  "flex size-4 shrink-0 items-center justify-center rounded-full border border-input transition-colors",
                  selected && "border-foreground bg-foreground text-background",
                )}
              >
                {selected && <Check className="size-2.5" strokeWidth={3} />}
              </span>
            </button>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground">
        The new part is added after its transcript and the summary is rewritten.
      </p>
    </div>
  );
}
