"use client";

import { useRef, useState } from "react";
import { AlertCircle, ArrowUpRight, BookOpen, Download, FileText, Layers, MessageCircle, RotateCw, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { AskPanel } from "@/components/ask-panel";
import { Spark } from "@/components/spark";
import { StudyPanel } from "@/components/study-panel";
import { TopicResources } from "@/components/topic-resources";
import { ViewTabs } from "@/components/view-tabs";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverDescription, PopoverHeader, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { ShimmeringText } from "@/components/ui/shimmering-text";
import { useDeleteDocument, useDocument, useResummarizeDocument, useUpdateDocument, useUploadDocument } from "@/hooks/use-documents";
import { ApiError, documentsApi } from "@/lib/api";
import { subjectDot } from "@/lib/subjects";
import type { Lesson, StudyDocument, Subject } from "@/lib/types";
import { cn } from "@/lib/utils";

export const DOCUMENT_ACCEPT = ".pdf,.docx,.pptx,.txt,.md,.markdown,.csv,.rtf,.html,.htm";

const formatSize = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/** A small file-type label, e.g. PDF / PPTX, tinted by kind. */
function TypeBadge({ ext, className }: { ext: string; className?: string }) {
  const tone: Record<string, string> = {
    pdf: "text-rose-600 dark:text-rose-400",
    pptx: "text-orange-600 dark:text-orange-400",
    docx: "text-sky-600 dark:text-sky-400",
  };
  return (
    <span
      className={cn(
        "inline-flex h-9 w-8 shrink-0 flex-col items-center justify-end rounded-md border border-border bg-card pb-1 font-mono text-[8.5px] font-semibold tracking-wide uppercase shadow-xs dark:bg-white/[0.03]",
        tone[ext] ?? "text-muted-foreground",
        className,
      )}
    >
      {ext.slice(0, 4)}
    </span>
  );
}

function docMeta(doc: StudyDocument) {
  const parts = [doc.pages ? `${doc.pages} ${doc.ext === "pptx" ? "slides" : doc.pages === 1 ? "page" : "pages"}` : null, formatSize(doc.size)];
  return parts.filter(Boolean).join(" · ");
}

/**
 * The library: course documents (slides, readings, handouts) filed by subject. Each gets a study summary, key terms
 * and review questions written locally, plus flashcards, a quiz and Ask.
 */
export function DocumentsView({
  subjects,
  sessions,
  documents,
  selectedId,
  onSelect,
  onOpenSession,
}: {
  subjects: Subject[];
  sessions: Lesson[];
  documents: StudyDocument[];
  selectedId: number | null;
  onSelect: (id: number | null) => void;
  onOpenSession: (id: number) => void;
}) {
  const [filter, setFilter] = useState<number | "all" | "unsorted">("all");
  const shown = documents.filter((d) =>
    filter === "all" ? true : filter === "unsorted" ? d.subjectId === null : d.subjectId === filter,
  );

  return (
    <main className="grid min-w-0 flex-1 grid-cols-1 overflow-y-auto bg-card lg:grid-cols-[minmax(320px,2fr)_3fr] lg:grid-rows-[minmax(0,1fr)] lg:overflow-hidden dark:bg-background">
      <section className="flex min-h-0 min-w-0 flex-col px-5 py-6 sm:px-8 sm:py-8 lg:overflow-y-auto lg:border-r lg:border-border">
        <h1 className="font-serif text-[28px] leading-tight tracking-[-0.015em]">Library</h1>
        <p className="mt-1 text-sm text-muted-foreground">Slides, readings and handouts, read and summarized on this computer.</p>

        <UploadZone subjects={subjects} defaultSubject={typeof filter === "number" ? filter : null} onUploaded={(doc) => onSelect(doc.id)} />

        {documents.length > 0 && (
          <div className="mt-6 flex flex-wrap gap-1.5" role="radiogroup" aria-label="Filter by subject">
            {[
              { key: "all" as const, label: "All", dot: null },
              ...subjects.filter((s) => documents.some((d) => d.subjectId === s.id)).map((s) => ({ key: s.id, label: s.name, dot: subjectDot(s) })),
              ...(documents.some((d) => d.subjectId === null) ? [{ key: "unsorted" as const, label: "Unsorted", dot: subjectDot(null) }] : []),
            ].map((f) => (
              <button
                key={f.key}
                type="button"
                role="radio"
                aria-checked={filter === f.key}
                onClick={() => setFilter(f.key)}
                className={cn(
                  "inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[12.5px] font-medium transition-colors",
                  filter === f.key ? "border-foreground/25 bg-accent text-foreground" : "border-border text-muted-foreground hover:text-foreground",
                )}
              >
                {f.dot && <span className={cn("size-1.5 rounded-full", f.dot)} />}
                {f.label}
              </button>
            ))}
          </div>
        )}

        <ul className="mt-3 flex flex-col gap-px">
          {shown.map((doc) => {
            const subject = subjects.find((s) => s.id === doc.subjectId) ?? null;
            const active = doc.id === selectedId;
            return (
              <li key={doc.id}>
                <button
                  type="button"
                  onClick={() => onSelect(doc.id)}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-[background-color,transform] duration-150 outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring/50 active:scale-[0.99]",
                    active && "bg-accent hover:bg-accent",
                  )}
                >
                  <TypeBadge ext={doc.ext} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-medium">{doc.name}</span>
                    <span className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
                      <span className={cn("size-1.5 shrink-0 rounded-full", subjectDot(subject))} />
                      <span className="truncate">
                        {subject?.name ?? "Unsorted"} · {docMeta(doc)}
                      </span>
                    </span>
                  </span>
                  {doc.status === "processing" && (
                    <span className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground tabular-nums">
                      <Spark active className="size-3.5" />
                      {doc.progress ? `${doc.progress}%` : ""}
                    </span>
                  )}
                  {doc.status === "error" && <AlertCircle className="size-4 text-destructive" />}
                </button>
              </li>
            );
          })}
        </ul>
        {documents.length > 0 && shown.length === 0 && <p className="mt-2 px-2.5 text-sm text-muted-foreground">No documents here.</p>}
      </section>

      <section className="min-w-0 border-t border-border px-5 py-6 sm:px-10 sm:py-8 lg:overflow-y-auto lg:border-t-0">
        {selectedId !== null ? (
          <DocumentDetail
            key={selectedId}
            id={selectedId}
            subjects={subjects}
            sessions={sessions}
            onDeleted={() => onSelect(null)}
            onOpenSession={onOpenSession}
          />
        ) : (
          <div className="dot-grid flex h-full min-h-72 flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-border px-6 py-16 text-center">
            <BookOpen className="size-5 text-muted-foreground" />
            <p className="text-sm font-medium">{documents.length ? "Pick a document" : "Your library is empty"}</p>
            <p className="max-w-xs text-sm text-muted-foreground">
              Add lecture slides or a reading, and get an overview, key terms, review questions and flashcards.
            </p>
          </div>
        )}
      </section>
    </main>
  );
}

function UploadZone({
  subjects,
  defaultSubject,
  onUploaded,
}: {
  subjects: Subject[];
  defaultSubject: number | null;
  onUploaded: (doc: StudyDocument) => void;
}) {
  const [subjectId, setSubjectId] = useState<number | null>(defaultSubject);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const upload = useUploadDocument();

  async function send(files: FileList | File[]) {
    let last: StudyDocument | null = null;
    for (const file of Array.from(files)) {
      try {
        last = await upload.mutateAsync({ file, subjectId });
      } catch (err) {
        toast.error(`Couldn't add ${file.name}`, { description: err instanceof ApiError ? err.message : "Is the backend running?" });
      }
    }
    if (last) onUploaded(last);
  }

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        if (e.dataTransfer.files.length) void send(e.dataTransfer.files);
      }}
      className={cn(
        "mt-5 flex flex-col gap-3 rounded-2xl border border-dashed p-4 transition-colors",
        dragging ? "border-clay/60 bg-clay/[0.05]" : "border-border",
      )}
    >
      <div className="flex items-center gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-border bg-card shadow-xs dark:bg-white/[0.03]">
          <Upload className="size-4 text-muted-foreground" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-medium">{upload.isPending ? <ShimmeringText text="Adding…" /> : "Drop files here"}</p>
          <p className="text-[12px] text-muted-foreground">PDF, PowerPoint, Word, text or Markdown · up to 100 MB</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => inputRef.current?.click()} disabled={upload.isPending}>
          Choose files
        </Button>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept={DOCUMENT_ACCEPT}
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) void send(e.target.files);
            e.target.value = "";
          }}
        />
      </div>
      <label className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
        File under
        <select
          value={subjectId ?? ""}
          onChange={(e) => setSubjectId(e.target.value ? Number(e.target.value) : null)}
          className="h-7 rounded-lg border border-border bg-card px-2 text-[12.5px] text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50 dark:bg-white/[0.03]"
        >
          <option value="">Unsorted</option>
          {subjects.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

type Tab = "summary" | "study" | "ask";

function DocumentDetail({
  id,
  subjects,
  sessions,
  onDeleted,
  onOpenSession,
}: {
  id: number;
  subjects: Subject[];
  sessions: Lesson[];
  onDeleted: () => void;
  onOpenSession: (id: number) => void;
}) {
  const { data: doc, error } = useDocument(id);
  const [tab, setTab] = useState<Tab>("summary");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const remove = useDeleteDocument();
  const retry = useResummarizeDocument();
  const update = useUpdateDocument();

  if (error) return <p className="text-sm text-muted-foreground">This document couldn&apos;t be loaded.</p>;
  if (!doc) return null;

  const subject = subjects.find((s) => s.id === doc.subjectId) ?? null;
  const session = doc.lessonId !== null ? sessions.find((s) => s.id === doc.lessonId) : null;
  const summary = doc.summary;

  return (
    <article className="flex min-h-full flex-col">
      <header className="flex flex-col gap-3">
        <div className="flex items-start gap-3">
          <TypeBadge ext={doc.ext} className="mt-1" />
          <div className="min-w-0 flex-1">
            <h2 className="font-serif text-[26px] leading-tight tracking-[-0.015em] break-words">{doc.name}</h2>
            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <span className={cn("size-2 rounded-full", subjectDot(subject))} />
                <select
                  aria-label="Subject"
                  value={doc.subjectId ?? ""}
                  onChange={(e) => update.mutate({ id: doc.id, subjectId: e.target.value ? Number(e.target.value) : null })}
                  className="-ml-0.5 cursor-pointer appearance-none rounded-md bg-transparent underline decoration-border decoration-dotted underline-offset-4 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
                  title="Move to another subject"
                >
                  <option value="">Unsorted</option>
                  {subjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </span>
              <span>·</span>
              <span>{docMeta(doc)}</span>
              {doc.words > 0 && (
                <>
                  <span>·</span>
                  <span className="tabular-nums">{doc.words.toLocaleString()} words</span>
                </>
              )}
              {session && (
                <>
                  <span>·</span>
                  <button type="button" onClick={() => onOpenSession(session.id)} className="underline-offset-2 hover:text-foreground hover:underline">
                    from {session.title}
                  </button>
                </>
              )}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Button variant="outline" size="sm" className="gap-1.5" nativeButton={false} render={<a href={documentsApi.fileUrl(doc.id)} target="_blank" rel="noreferrer" />}>
            <ArrowUpRight /> Open
          </Button>
          <Button variant="ghost" size="sm" className="gap-1.5" nativeButton={false} render={<a href={documentsApi.fileUrl(doc.id, true)} />}>
            <Download /> Download
          </Button>
          <Popover open={confirmDelete} onOpenChange={setConfirmDelete}>
            <PopoverTrigger render={<Button variant="ghost" size="sm" className="gap-1.5 hover:text-destructive" />}>
              <Trash2 /> Delete
            </PopoverTrigger>
            <PopoverContent align="start" className="w-60">
              <PopoverHeader>
                <PopoverTitle>Delete this document?</PopoverTitle>
                <PopoverDescription>The file, its summary and its flashcards will be removed.</PopoverDescription>
              </PopoverHeader>
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setConfirmDelete(false)}>
                  Cancel
                </Button>
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={() => {
                    setConfirmDelete(false);
                    remove.mutate(doc.id, { onSuccess: onDeleted });
                  }}
                >
                  Delete
                </Button>
              </div>
            </PopoverContent>
          </Popover>
        </div>
      </header>

      <ViewTabs
        className="mt-6 mb-6"
        value={tab}
        onChange={setTab}
        tabs={[
          { value: "summary", label: "Summary", icon: <FileText className="size-3.5" /> },
          { value: "study", label: "Study", icon: <Layers className="size-3.5" />, disabled: !summary },
          { value: "ask", label: "Ask", icon: <MessageCircle className="size-3.5" />, disabled: doc.words === 0 },
        ]}
      />

      {tab === "summary" && (
        <>
          {doc.status === "processing" && (
            <div className="flex flex-col gap-3">
              <div className="flex items-center gap-2.5">
                <Spark active className="size-5" />
                <p role="status" className="text-[15px] font-medium">
                  <ShimmeringText text={doc.words ? "Writing study notes…" : "Reading the document…"} />
                </p>
                {doc.progress ? <span className="font-mono text-xs text-muted-foreground tabular-nums">{doc.progress}%</span> : null}
              </div>
              <div className="h-1 w-full max-w-sm overflow-hidden rounded-full bg-muted">
                <div className="h-full rounded-full bg-clay transition-[width] duration-500" style={{ width: `${Math.max(4, doc.progress ?? 4)}%` }} />
              </div>
              <p className="text-sm text-muted-foreground">Long documents are read in parts; this can take a few minutes.</p>
            </div>
          )}
          {doc.status === "error" && (
            <div className="flex flex-col items-start gap-3">
              <Alert variant="destructive">
                <AlertCircle />
                <AlertDescription>{doc.error ?? "Something went wrong."}</AlertDescription>
              </Alert>
              <Button variant="outline" className="gap-2" disabled={retry.isPending} onClick={() => retry.mutate(doc.id)}>
                <RotateCw /> Try again
              </Button>
            </div>
          )}
          {summary && doc.status === "done" && <DocumentSummaryView doc={doc} />}
        </>
      )}
      {tab === "study" && <StudyPanel source={{ kind: "document", id: doc.id }} ready={!!summary && doc.status === "done"} />}
      {tab === "ask" && (
        <AskPanel
          scope={{ documentId: doc.id }}
          scopeLabel="this document"
          suggestions={summary?.questions.slice(0, 3) ?? ["What is this document about?"]}
          className="flex-1"
        />
      )}
    </article>
  );
}

function DocumentSummaryView({ doc }: { doc: StudyDocument }) {
  const s = doc.summary!;
  return (
    <div className="flex flex-col gap-8">
      {doc.partial && (
        <p className="rounded-xl border border-border bg-muted/50 px-3.5 py-2.5 text-sm text-muted-foreground">
          This is a long document: the summary covers its first part. Ask still searches all of it.
        </p>
      )}
      {s.overview && <p className="reading text-foreground/90">{s.overview}</p>}

      {s.keyPoints.length > 0 && (
        <section>
          <h3 className="label-mono mb-3">Key points</h3>
          <ul className="flex flex-col gap-2.5">
            {s.keyPoints.map((p, i) => (
              <li key={i} className="flex gap-3 text-[15px] leading-relaxed">
                <span className="mt-[11px] size-1 shrink-0 rounded-full bg-foreground/50" />
                {p}
              </li>
            ))}
          </ul>
        </section>
      )}

      {s.keyTerms.length > 0 && (
        <section>
          <h3 className="label-mono mb-3">Key terms</h3>
          <dl className="grid gap-px overflow-hidden rounded-xl border border-border bg-border">
            {s.keyTerms.map((k) => (
              <div key={k.term} className="grid gap-1 bg-card px-4 py-3 sm:grid-cols-[minmax(120px,1fr)_2.5fr] sm:gap-4 dark:bg-background">
                <dt className="text-[14px] font-semibold">{k.term}</dt>
                <dd className="text-[14px] leading-relaxed text-muted-foreground">{k.definition}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {s.questions.length > 0 && (
        <section>
          <h3 className="label-mono mb-3">Review questions</h3>
          <ol className="flex flex-col gap-2">
            {s.questions.map((q, i) => (
              <li key={i} className="flex gap-3 text-[15px] leading-relaxed">
                <span className="w-5 shrink-0 pt-px font-mono text-xs leading-6 text-muted-foreground tabular-nums">{i + 1}.</span>
                {q}
              </li>
            ))}
          </ol>
        </section>
      )}

      <TopicResources topics={s.topics} />
    </div>
  );
}
