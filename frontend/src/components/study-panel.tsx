"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, Check, Download, Layers, ListChecks, RotateCw, Shuffle, X } from "lucide-react";
import { Spark } from "@/components/spark";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { ShimmeringText } from "@/components/ui/shimmering-text";
import { useMakeStudySet, useStudySet, type StudySource } from "@/hooks/use-study";
import { ApiError, documentsApi, lessonsApi } from "@/lib/api";
import type { StudySet } from "@/lib/types";
import { cn, studyKeyAllowed } from "@/lib/utils";

type Mode = "cards" | "quiz";

/**
 * Flashcards and a practice quiz for a session or a document, made by the local model on request. Cards flip on
 * click (or Space); the quiz marks each answer and explains it, then shows a score.
 */
export function StudyPanel({ source, ready, className }: { source: StudySource; ready: boolean; className?: string }) {
  const study = useStudySet(source, ready);
  const make = useMakeStudySet(source);
  const [mode, setMode] = useState<Mode>("cards");
  const set = study.data;

  if (!ready) {
    return (
      <p className={cn("text-[15px] text-muted-foreground", className)}>
        Flashcards and a practice quiz can be made once the summary is written.
      </p>
    );
  }

  if (make.isPending) {
    const { cards, quiz } = make.draft;
    return (
      <div className={cn("flex flex-col gap-4 py-2", className)}>
        <div className="flex items-center gap-2.5" role="status">
          <Spark active className="size-5" />
          <p className="text-[15px] font-medium">
            <ShimmeringText
              text={quiz ? "Writing quiz questions…" : cards.length ? `Writing flashcards… ${cards.length} so far` : "Reading your notes…"}
            />
          </p>
        </div>
        {cards.length === 0 ? (
          <p className="text-sm text-muted-foreground">The first card shows up here in a few seconds.</p>
        ) : (
          <ol className="flex flex-col gap-2">
            {cards.map((card, i) => (
              <li
                key={i}
                className="animate-in fade-in-0 slide-in-from-bottom-1 rounded-xl border border-border bg-card px-4 py-3 duration-300 dark:bg-white/[0.03]"
              >
                <p className="text-[14.5px] leading-snug font-medium">{card.front}</p>
                <p className="mt-1 text-sm text-muted-foreground">{card.back}</p>
              </li>
            ))}
          </ol>
        )}
      </div>
    );
  }

  if (!set) {
    return (
      <div className={cn("flex flex-col items-start gap-4 py-2", className)}>
        <div className="flex items-center gap-2.5">
          <Spark className="size-6" />
          <h3 className="text-lg font-semibold tracking-[-0.02em]">Practice what you learned</h3>
        </div>
        <p className="max-w-md text-sm text-muted-foreground">
          Make flashcards and a short multiple-choice quiz from this material. Testing yourself is one of the most
          reliable ways to remember something.
        </p>
        {make.error && (
          <p className="text-sm text-destructive">
            {make.error instanceof ApiError ? make.error.message : "Couldn't reach the backend."}
          </p>
        )}
        <Button className="gap-2" onClick={() => make.mutate()} disabled={study.isLoading}>
          <Layers /> Make flashcards and a quiz
        </Button>
      </div>
    );
  }

  const flashcardsHref = source.kind === "lesson" ? lessonsApi.flashcardsUrl(source.id) : documentsApi.flashcardsUrl(source.id);

  return (
    <div className={cn("flex flex-col gap-5", className)}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="Study mode" className="inline-flex rounded-lg bg-muted p-0.5 dark:bg-white/[0.05]">
          {(
            [
              ["cards", `Flashcards · ${set.flashcards.length}`, Layers],
              ["quiz", `Quiz · ${set.quiz.length}`, ListChecks],
            ] as const
          ).map(([value, label, Icon]) => (
            <button
              key={value}
              type="button"
              aria-pressed={mode === value}
              onClick={() => setMode(value)}
              className={cn(
                "inline-flex h-7 items-center gap-1.5 rounded-[7px] px-3 text-[13px] font-medium text-muted-foreground transition-[background-color,color,box-shadow] outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50",
                mode === value && "bg-card text-foreground shadow-[0_1px_2px_oklch(0_0_0/0.08),0_0_0_1px_var(--border)] dark:bg-white/10",
              )}
            >
              <Icon className="size-3.5" />
              {label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            className="gap-1.5"
            nativeButton={false}
            render={<a href={flashcardsHref} download />}
            title="A tab-separated file that Anki and Quizlet can import"
          >
            <Download /> Anki
          </Button>
          <Button variant="ghost" size="sm" className="gap-1.5" onClick={() => make.mutate()}>
            <RotateCw /> New set
          </Button>
        </div>
      </div>

      {mode === "cards" ? <Flashcards key={set.createdAt} cards={set.flashcards} /> : <Quiz key={set.createdAt} quiz={set.quiz} />}
    </div>
  );
}

function Flashcards({ cards: original }: { cards: StudySet["flashcards"] }) {
  const [order, setOrder] = useState(() => original.map((_, i) => i));
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  // cards marked "got it" this round
  const [known, setKnown] = useState<Set<number>>(new Set());
  const card = original[order[index]];

  const go = (delta: number) => {
    setFlipped(false);
    setIndex((i) => (i + delta + order.length) % order.length);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!studyKeyAllowed(e)) return;
      if (e.key === " ") {
        e.preventDefault();
        setFlipped((f) => !f);
      } else if (e.key === "ArrowRight") go(1);
      else if (e.key === "ArrowLeft") go(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!card) return <p className="text-sm text-muted-foreground">No flashcards in this set.</p>;

  return (
    <div className="flex flex-col gap-4">
      <button
        type="button"
        onClick={() => setFlipped((f) => !f)}
        data-flipped={flipped}
        aria-pressed={flipped}
        aria-describedby="flashcard-hint"
        className="flip-card block w-full text-left outline-none focus-visible:[&_.flip-card-face]:ring-2 focus-visible:[&_.flip-card-face]:ring-ring/50"
      >
        <div className="flip-card-inner relative grid min-h-[220px]">
          <div aria-hidden={flipped} className="flip-card-face col-start-1 row-start-1 flex flex-col justify-between rounded-2xl border border-border bg-card p-6 shadow-[0_1px_2px_oklch(0_0_0/0.04),0_16px_40px_-20px_oklch(0_0_0/0.18)] dark:bg-white/[0.03]">
            <span className="label-mono">Question</span>
            <p className="text-lg leading-snug font-medium tracking-[-0.015em]">{card.front}</p>
            <span id="flashcard-hint" className="text-xs text-muted-foreground">Click or press Space to flip</span>
          </div>
          <div aria-hidden={!flipped} aria-live="polite" className="flip-card-face flip-card-back col-start-1 row-start-1 flex flex-col justify-between rounded-2xl border border-clay/25 bg-card p-6 shadow-[0_1px_2px_oklch(0_0_0/0.04),0_16px_40px_-20px_oklch(0_0_0/0.18)] dark:bg-white/[0.03]">
            <span className="label-mono text-clay">Answer</span>
            <p className="reading">{card.back}</p>
            <span className="text-xs text-muted-foreground">{card.front}</span>
          </div>
        </div>
      </button>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1">
          <Button variant="outline" size="icon-sm" aria-label="Previous card" onClick={() => go(-1)}>
            <ArrowLeft />
          </Button>
          <span className="w-16 text-center font-mono text-xs text-muted-foreground tabular-nums">
            {index + 1} / {order.length}
          </span>
          <Button variant="outline" size="icon-sm" aria-label="Next card" onClick={() => go(1)}>
            <ArrowRight />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Shuffle"
            title="Shuffle"
            onClick={() => {
              setOrder((o) => [...o].sort(() => Math.random() - 0.5));
              setIndex(0);
              setFlipped(false);
            }}
          >
            <Shuffle />
          </Button>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground tabular-nums">
            {known.size} of {order.length} known
          </span>
          <Button
            variant="outline"
            size="sm"
            className="gap-1"
            onClick={() => {
              setKnown((k) => {
                const next = new Set(k);
                next.delete(order[index]);
                return next;
              });
              go(1);
            }}
          >
            <X /> Again
          </Button>
          <Button
            size="sm"
            className="gap-1"
            onClick={() => {
              setKnown((k) => new Set(k).add(order[index]));
              go(1);
            }}
          >
            <Check /> Got it
          </Button>
        </div>
      </div>
      <p className="hidden items-center gap-1 text-xs text-muted-foreground sm:flex">
        <Kbd>Space</Kbd> flip <Kbd className="ml-2">←</Kbd>
        <Kbd>→</Kbd> previous / next
      </p>
    </div>
  );
}

function Quiz({ quiz }: { quiz: StudySet["quiz"] }) {
  const [answers, setAnswers] = useState<(number | null)[]>(() => quiz.map(() => null));
  const answered = answers.filter((a) => a !== null).length;
  const score = useMemo(() => answers.filter((a, i) => a === quiz[i]?.answer).length, [answers, quiz]);
  const finished = answered === quiz.length && quiz.length > 0;

  return (
    <div className="flex flex-col gap-6">
      {quiz.map((q, qi) => {
        const chosen = answers[qi];
        return (
          <fieldset key={qi} className="flex flex-col gap-2.5">
            <legend className="mb-2.5 flex gap-2 text-[15px] font-medium leading-snug">
              <span className="font-mono text-xs text-muted-foreground tabular-nums">{String(qi + 1).padStart(2, "0")}</span>
              {q.question}
            </legend>
            <div className="grid gap-1.5">
              {q.options.map((option, oi) => {
                const isAnswer = oi === q.answer;
                const isChosen = oi === chosen;
                return (
                  <button
                    key={oi}
                    type="button"
                    aria-disabled={chosen !== null}
                    onClick={() => chosen === null && setAnswers((a) => a.map((v, i) => (i === qi ? oi : v)))}
                    className={cn(
                      "flex items-center gap-3 rounded-xl border px-3.5 py-2.5 text-left text-[14.5px] transition-[background-color,border-color,transform] duration-150 outline-none focus-visible:ring-2 focus-visible:ring-ring/50 aria-[disabled=false]:hover:bg-accent aria-[disabled=false]:active:scale-[0.99]",
                      chosen === null && "border-border bg-card dark:bg-white/[0.03]",
                      chosen !== null && isAnswer && "border-emerald-500/40 bg-emerald-500/[0.07]",
                      chosen !== null && isChosen && !isAnswer && "border-destructive/40 bg-destructive/[0.06]",
                      chosen !== null && !isAnswer && !isChosen && "border-border opacity-60",
                    )}
                  >
                    <span
                      className={cn(
                        "flex size-5 shrink-0 items-center justify-center rounded-full border border-border font-mono text-[10px] text-muted-foreground",
                        chosen !== null && isAnswer && "border-emerald-500 bg-emerald-500 text-white",
                        chosen !== null && isChosen && !isAnswer && "border-destructive bg-destructive text-white",
                      )}
                    >
                      {chosen !== null && isAnswer ? <Check className="size-3" /> : chosen !== null && isChosen ? <X className="size-3" /> : String.fromCharCode(65 + oi)}
                    </span>
                    {option}
                    {chosen !== null && isAnswer && <span className="sr-only"> (correct answer)</span>}
                    {chosen !== null && isChosen && !isAnswer && <span className="sr-only"> (your answer, incorrect)</span>}
                  </button>
                );
              })}
            </div>
            {chosen !== null && q.explanation && (
              <p role="status" className="animate-in fade-in-0 slide-in-from-top-1 text-sm text-muted-foreground duration-200">
                <span className={cn("font-medium", chosen === q.answer ? "text-emerald-600 dark:text-emerald-400" : "text-destructive")}>
                  {chosen === q.answer ? "Correct. " : "Not quite. "}
                </span>
                {q.explanation}
              </p>
            )}
          </fieldset>
        );
      })}

      <div className="flex items-center justify-between gap-3 rounded-xl border border-border px-4 py-3">
        <p className="text-sm">
          {finished ? (
            <>
              <span className="font-semibold tabular-nums">
                {score} / {quiz.length}
              </span>{" "}
              <span className="text-muted-foreground">
                {score === quiz.length ? "Perfect. You know this." : score >= quiz.length * 0.7 ? "Nicely done." : "Worth another look at the summary."}
              </span>
            </>
          ) : (
            <span className="text-muted-foreground tabular-nums">
              {answered} of {quiz.length} answered
            </span>
          )}
        </p>
        {answered > 0 && (
          <Button variant="ghost" size="sm" className="gap-1.5" onClick={() => setAnswers(quiz.map(() => null))}>
            <RotateCw /> Start over
          </Button>
        )}
      </div>
    </div>
  );
}
