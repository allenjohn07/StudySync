"use client";

import { useEffect, useRef, useState } from "react";
import { FileText, Mic, PartyPopper, RotateCw } from "lucide-react";
import { Spark } from "@/components/spark";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { useDueCards, useGradeCard, useReviewStats } from "@/hooks/use-review";
import { subjectDot } from "@/lib/subjects";
import type { ReviewCard, Subject } from "@/lib/types";
import { cn, studyKeyAllowed } from "@/lib/utils";

const GRADES = [
  { grade: "again", label: "Again", hint: "Forgot", key: "1" },
  { grade: "good", label: "Good", hint: "Remembered", key: "2" },
  { grade: "easy", label: "Easy", hint: "Instantly", key: "3" },
] as const;

/**
 * Today's review: every flashcard that is due, from all sessions and documents. Answers move a card between
 * Leitner boxes on the backend; a forgotten card comes back at the end of today's queue.
 */
export function ReviewView({ subjects, onOpenSource }: { subjects: Subject[]; onOpenSource: (card: ReviewCard) => void }) {
  const due = useDueCards();
  const stats = useReviewStats();
  const gradeCard = useGradeCard();
  const [queue, setQueue] = useState<ReviewCard[] | null>(null);
  const [flipped, setFlipped] = useState(false);
  const [done, setDone] = useState(0);

  const cardButton = useRef<HTMLButtonElement>(null);

  // the queue is taken from a fresh fetch once; afterwards it is worked through locally
  if (queue === null && due.data && !due.isFetching) setQueue(due.data);
  const card = queue?.[0];

  function answer(grade: (typeof GRADES)[number]["grade"]) {
    if (!card) return;
    gradeCard.mutate({ id: card.id, grade });
    setFlipped(false);
    // the grade buttons hide again: keep keyboard focus on the card
    cardButton.current?.focus();
    setDone((n) => n + 1);
    setQueue((q) => {
      if (!q) return q;
      const [first, ...rest] = q;
      return grade === "again" ? [...rest, first] : rest;
    });
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!card || !studyKeyAllowed(e)) return;
      if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        setFlipped((f) => !f);
      } else if (flipped) {
        const g = GRADES.find((x) => x.key === e.key);
        if (g) answer(g.grade);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const subject = card ? subjects.find((s) => s.id === card.source.subjectId) ?? null : null;
  const total = (queue?.length ?? 0) + done;

  return (
    <main className="min-w-0 flex-1 overflow-y-auto bg-card dark:bg-background">
      <div className="mx-auto flex w-full max-w-2xl flex-col px-5 py-8 sm:px-8 sm:py-12">
        <div className="flex items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl leading-tight font-semibold tracking-[-0.02em]">Review</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Flashcards from all your classes, spaced out so you remember them for good.
            </p>
          </div>
          {stats.data && stats.data.total > 0 && (
            <p className="shrink-0 text-right text-xs text-muted-foreground tabular-nums">
              <span className="font-medium text-foreground">{stats.data.learned}</span> of {stats.data.total} cards learned
            </p>
          )}
        </div>

        {queue && total > 0 && (
          <div className="mt-6 h-1 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-clay transition-[width] duration-300"
              style={{ width: `${Math.round((done / Math.max(1, total)) * 100)}%` }}
            />
          </div>
        )}

        {queue === null && (due.isLoading || due.isFetching) && <p className="mt-10 text-sm text-muted-foreground">Loading…</p>}

        {queue && !card && (
          <div className="mt-10 flex flex-col items-center gap-3 rounded-2xl border border-dashed border-border px-6 py-16 text-center">
            {done > 0 ? <PartyPopper className="size-6 text-clay" /> : <Spark className="size-6" />}
            <p className="text-lg font-semibold tracking-[-0.02em]">{done > 0 ? "All done for today" : "Nothing to review"}</p>
            <p className="max-w-sm text-sm text-muted-foreground">
              {done > 0
                ? `You went through ${done} ${done === 1 ? "card" : "cards"}. Come back tomorrow for the next ones.`
                : stats.data?.total
                  ? "Every card is scheduled for a later day. Come back tomorrow."
                  : "Make flashcards from a session or a document (the Study tab) and they show up here to review."}
            </p>
            {done > 0 && (
              <Button
                variant="outline"
                size="sm"
                className="mt-2 gap-1.5"
                onClick={() => {
                  setQueue(null);
                  setDone(0);
                  void due.refetch();
                  void stats.refetch();
                }}
              >
                <RotateCw /> Check for more
              </Button>
            )}
          </div>
        )}

        {card && (
          <div className="mt-8 flex flex-col gap-5">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <button
                type="button"
                onClick={() => onOpenSource(card)}
                className="flex min-w-0 items-center gap-1.5 rounded-md hover:text-foreground"
                title="Open where this card came from"
              >
                {card.source.kind === "lesson" ? <Mic className="size-3.5" /> : <FileText className="size-3.5" />}
                <span className={cn("size-1.5 shrink-0 rounded-full", subjectDot(subject))} />
                <span className="truncate">{card.source.title}</span>
              </button>
              <span className="tabular-nums">{queue!.length} left</span>
            </div>

            <button
              ref={cardButton}
              type="button"
              onClick={() => setFlipped((f) => !f)}
              data-flipped={flipped}
              aria-pressed={flipped}
              className="flip-card block w-full text-left outline-none"
            >
              <div className="flip-card-inner relative grid min-h-[280px]">
                <div aria-hidden={flipped} className="flip-card-face col-start-1 row-start-1 flex flex-col justify-between rounded-3xl border border-border bg-card p-8 shadow-[0_1px_2px_oklch(0_0_0/0.04),0_24px_56px_-24px_oklch(0_0_0/0.22)] dark:bg-white/[0.03]">
                  <span className="label-mono">Question</span>
                  <p className="text-xl leading-snug font-medium tracking-[-0.015em]">{card.front}</p>
                  <span className="flex items-center gap-1 text-xs text-muted-foreground">
                    <Kbd>Space</Kbd> to show the answer
                  </span>
                </div>
                <div aria-hidden={!flipped} aria-live="polite" className="flip-card-face flip-card-back col-start-1 row-start-1 flex flex-col justify-between rounded-3xl border border-clay/25 bg-card p-8 shadow-[0_1px_2px_oklch(0_0_0/0.04),0_24px_56px_-24px_oklch(0_0_0/0.22)] dark:bg-white/[0.03]">
                  <span className="label-mono text-clay">Answer</span>
                  <p className="reading text-[18px]">{card.back}</p>
                  <span className="text-xs text-muted-foreground">{card.front}</span>
                </div>
              </div>
            </button>

            <div
              className={cn(
                "grid grid-cols-3 gap-2 transition-opacity duration-200",
                !flipped && "pointer-events-none opacity-0",
              )}
              aria-hidden={!flipped}
            >
              {GRADES.map((g) => (
                <Button
                  key={g.grade}
                  variant={g.grade === "good" ? "default" : "outline"}
                  className="h-auto flex-col gap-0.5 py-2.5"
                  onClick={() => answer(g.grade)}
                  tabIndex={flipped ? 0 : -1}
                >
                  <span className="text-[14px]">{g.label}</span>
                  <span className={cn("text-[11px] font-normal", g.grade === "good" ? "opacity-70" : "text-muted-foreground")}>
                    {g.hint} · {g.key}
                  </span>
                </Button>
              ))}
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
