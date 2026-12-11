"use client";

import { useState } from "react";
import { AskPanel } from "@/components/ask-panel";
import { GuidePanel } from "@/components/guide-panel";
import { ViewTabs } from "@/components/view-tabs";
import { subjectDot } from "@/lib/subjects";
import type { Lesson, StudyDocument, Subject } from "@/lib/types";
import { cn } from "@/lib/utils";

/**
 * Ask across a whole subject: every session and document filed under it. Pick the subject, then ask, like a
 * conversation with your own course material, or have it write a study guide for the whole subject.
 */
export function AskView({
  subjects,
  sessions,
  documents,
  initialSubjectId,
}: {
  subjects: Subject[];
  sessions: Lesson[];
  documents: StudyDocument[];
  initialSubjectId: number | null;
}) {
  const count = (id: number | null) =>
    sessions.filter((s) => s.subjectId === id && s.status === "done").length +
    documents.filter((d) => d.subjectId === id && d.words > 0).length;
  const options = [
    ...subjects.map((s) => ({
      id: s.id as number | null,
      name: s.name,
      dot: subjectDot(s),
      n: count(s.id),
    })),
    { id: null, name: "Unsorted", dot: subjectDot(null), n: count(null) },
  ].filter((o) => o.n > 0);
  const [subjectId, setSubjectId] = useState<number | null>(
    options.some((o) => o.id === initialSubjectId)
      ? initialSubjectId
      : (options[0]?.id ?? null),
  );
  const current = options.find((o) => o.id === subjectId);
  const [tab, setTab] = useState<"ask" | "guide">("ask");

  return (
    <main className="min-w-0 flex-1 overflow-y-auto bg-card dark:bg-background">
      <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col px-5 pt-8 pb-4 sm:px-8 sm:pt-12">
        <h1 className="font-serif text-[30px] leading-tight tracking-[-0.015em]">
          Ask your classes
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Questions answered from every lecture and document in a subject, with
          references, and a study guide for the exam. Nothing leaves this
          computer.
        </p>

        {options.length === 0 ? (
          <p className="mt-10 rounded-2xl border border-dashed border-border px-6 py-14 text-center text-sm text-muted-foreground">
            Record a class or add a document first; then you can ask about it
            here.
          </p>
        ) : (
          <>
            <div
              role="radiogroup"
              aria-label="Subject"
              className="mt-6 mb-4 flex flex-wrap gap-1.5"
            >
              {options.map((o) => (
                <button
                  key={o.id ?? "unsorted"}
                  type="button"
                  role="radio"
                  aria-checked={o.id === subjectId}
                  onClick={() => setSubjectId(o.id)}
                  className={cn(
                    "inline-flex h-8 items-center gap-2 rounded-full border px-3 text-[13px] font-medium transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97]",
                    o.id === subjectId
                      ? "border-foreground/25 bg-accent text-foreground dark:bg-white/10"
                      : "border-border text-muted-foreground hover:text-foreground",
                  )}
                >
                  <span className={cn("size-2 rounded-full", o.dot)} />
                  {o.name}
                  <span className="text-xs font-normal text-muted-foreground tabular-nums">
                    {o.n}
                  </span>
                </button>
              ))}
            </div>
            <ViewTabs
              className="mb-6"
              value={tab}
              onChange={setTab}
              tabs={[
                { value: "ask", label: "Ask" },
                { value: "guide", label: "Study guide" },
              ]}
            />
            {tab === "guide" ? (
              <GuidePanel
                key={subjectId ?? "unsorted"}
                className="pb-8"
                subjectId={subjectId}
                subjectName={current?.name ?? "this subject"}
              />
            ) : (
              <AskPanel
                key={subjectId ?? "unsorted"}
                className="flex-1"
                scope={{ subjectId }}
                scopeLabel={current?.name ?? "this subject"}
                suggestions={[
                  "What are the main ideas of this course so far?",
                  "Make me a one-page study guide for the exam",
                  "Which topics connect across lectures?",
                  "What deadlines and readings have been mentioned?",
                ]}
              />
            )}
          </>
        )}
      </div>
    </main>
  );
}
