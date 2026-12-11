"use client";

import { useSyncExternalStore } from "react";
import { BookOpen, Layers, MessageCircle, Mic, Upload } from "lucide-react";
import { whenLabel } from "@/components/app-sidebar";
import { formatDue } from "@/components/summary-stream";
import { Spark } from "@/components/spark";
import { useReviewStats } from "@/hooks/use-review";
import { upcomingDue } from "@/lib/calendar";
import { subjectDot } from "@/lib/subjects";
import type { Lesson, StudyDocument, Subject } from "@/lib/types";
import { cn } from "@/lib/utils";

const subscribe = () => () => {};
/** "Good morning" etc. from the browser's clock (empty on the server, so nothing mismatches when hydrating). */
function useGreeting() {
  return useSyncExternalStore(
    subscribe,
    () => {
      const h = new Date().getHours();
      return h < 5 ? "Working late" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
    },
    () => "",
  );
}

function Tile({
  icon,
  title,
  detail,
  onClick,
  accent,
}: {
  icon: React.ReactNode;
  title: string;
  detail: string;
  onClick: () => void;
  accent?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "group/tile flex items-start gap-3 rounded-2xl border border-border bg-card p-3.5 text-left shadow-xs transition-[background-color,border-color,transform] duration-150 hover:border-foreground/15 hover:bg-accent/50 active:scale-[0.98] dark:bg-white/[0.03]",
        accent && "border-clay/30",
      )}
    >
      <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground transition-colors group-hover/tile:text-foreground dark:bg-white/[0.06]">
        {icon}
      </span>
      <span className="min-w-0">
        <span className="block text-[14px] font-medium">{title}</span>
        <span className="block text-[12.5px] leading-snug text-muted-foreground">{detail}</span>
      </span>
    </button>
  );
}

/**
 * What the summary column shows when no session is open: a greeting, what's due, cards to review, recent sessions
 * and the ways in (record, upload, library, ask).
 */
export function HomeOverview({
  sessions,
  subjects,
  documents,
  onOpenSession,
  onNew,
  onUpload,
  onLibrary,
  onReview,
  onAsk,
}: {
  sessions: Lesson[];
  subjects: Subject[];
  documents: StudyDocument[];
  onOpenSession: (id: number) => void;
  onNew: () => void;
  onUpload: () => void;
  onLibrary: () => void;
  onReview: () => void;
  onAsk: () => void;
}) {
  const greeting = useGreeting();
  const stats = useReviewStats().data;
  const due = upcomingDue(sessions, subjects).slice(0, 3);
  const recent = sessions.filter((s) => s.status === "done").slice(0, 4);

  return (
    <div className="flex flex-col gap-8">
      <div className="flex items-center gap-3">
        <Spark className="size-7" />
        <h2 className="font-serif text-[28px] leading-tight tracking-[-0.015em]">{greeting || "Welcome back"}</h2>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        <Tile icon={<Mic className="size-4" />} title="Record a class" detail="Live transcript, then a summary" onClick={onNew} />
        <Tile icon={<Upload className="size-4" />} title="Upload a recording" detail="A voice memo or lecture video" onClick={onUpload} />
        <Tile
          icon={<Layers className="size-4" />}
          title={stats?.due ? `Review ${stats.due} ${stats.due === 1 ? "card" : "cards"}` : "Review"}
          detail={stats?.total ? `${stats.learned} of ${stats.total} learned` : "Flashcards from your classes"}
          onClick={onReview}
          accent={!!stats?.due}
        />
        <Tile
          icon={<BookOpen className="size-4" />}
          title="Library"
          detail={documents.length ? `${documents.length} ${documents.length === 1 ? "document" : "documents"}` : "Slides and readings"}
          onClick={onLibrary}
        />
        <Tile icon={<MessageCircle className="size-4" />} title="Ask your classes" detail="Answers from your own notes" onClick={onAsk} />
      </div>

      {due.length > 0 && (
        <section>
          <h3 className="label-mono mb-2.5">Due soon</h3>
          <ul className="flex flex-col divide-y divide-border rounded-xl border border-border">
            {due.map((item) => (
              <li key={`${item.sessionId}-${item.title}`}>
                <button type="button" onClick={() => onOpenSession(item.sessionId)} className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-accent/50">
                  <span className={cn("size-2 shrink-0 rounded-full", subjectDot(item.subject))} />
                  <span className="min-w-0 flex-1 truncate text-[14px] font-medium">{item.title}</span>
                  <span className="shrink-0 rounded-full bg-highlight px-2 py-0.5 font-mono text-[11px] text-highlight-foreground">
                    {formatDue(item.dueDate)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {recent.length > 0 && (
        <section>
          <h3 className="label-mono mb-2.5">Recent</h3>
          <ul className="flex flex-col gap-px">
            {recent.map((s) => {
              const subject = subjects.find((x) => x.id === s.subjectId) ?? null;
              return (
                <li key={s.id}>
                  <button type="button" onClick={() => onOpenSession(s.id)} className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-accent/50">
                    <span className={cn("size-2 shrink-0 rounded-full", subjectDot(subject))} />
                    <span className="min-w-0 flex-1 truncate text-[14px]">{s.title}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">{whenLabel(s.createdAt)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
