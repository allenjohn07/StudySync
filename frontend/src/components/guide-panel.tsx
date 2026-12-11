"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Download, RotateCw, Square } from "lucide-react";
import { RichText } from "@/components/rich-text";
import { Spark } from "@/components/spark";
import { Button } from "@/components/ui/button";
import { ShimmeringText } from "@/components/ui/shimmering-text";
import { guidesApi } from "@/lib/api";
import { cn } from "@/lib/utils";

/**
 * A study guide for a whole subject: big picture, topics in the order taught, key terms, practice questions and
 * deadlines, written by the local model from every summary in the subject. The last one is saved; write it again
 * after new classes.
 */
export function GuidePanel({
  subjectId,
  subjectName,
  className,
}: {
  subjectId: number | null;
  subjectName: string;
  className?: string;
}) {
  const queryClient = useQueryClient();
  const queryKey = ["guide", subjectId ?? "unsorted"];
  const saved = useQuery({ queryKey, queryFn: () => guidesApi.get(subjectId) });
  const [draft, setDraft] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => () => controller.current?.abort(), []);

  const write = async () => {
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    setDraft("");
    setError(null);
    setWriting(true);
    let failed = false;
    try {
      await guidesApi.write(
        subjectId,
        (event) => {
          if (event.type === "text") setDraft((d) => (d ?? "") + event.text);
          if (event.type === "error") {
            failed = true;
            setError(event.error);
          }
        },
        abort.signal,
      );
      if (!failed) await queryClient.invalidateQueries({ queryKey });
      if (!failed) setDraft(null);
    } catch (err) {
      if (!abort.signal.aborted)
        setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (controller.current === abort) {
        setWriting(false);
        if (abort.signal.aborted) setDraft(null);
      }
    }
  };

  const stop = () => controller.current?.abort();
  const text = draft ?? saved.data?.markdown ?? "";

  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const download = () => {
    const url = URL.createObjectURL(
      new Blob([`# ${subjectName}: study guide\n\n${text}\n`], {
        type: "text/markdown",
      }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = `${subjectName.replace(/[^\w\- ]+/g, "").trim() || "study"} guide.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (saved.isPending)
    return (
      <div
        className={cn("h-40 animate-pulse rounded-2xl bg-muted/50", className)}
      />
    );

  if (!text && !writing) {
    return (
      <div
        className={cn(
          "flex flex-col items-center rounded-2xl border border-dashed border-border px-6 py-14 text-center",
          className,
        )}
      >
        <Spark className="size-6 text-clay" />
        <p className="mt-3 font-serif text-lg">One page to revise from</p>
        <p className="mt-1 max-w-sm text-sm text-muted-foreground">
          The big picture, every topic in the order it was taught, key terms and
          practice questions, written from all of {subjectName}&rsquo;s
          summaries.
        </p>
        {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
        <Button className="mt-5" onClick={write}>
          Write study guide
        </Button>
      </div>
    );
  }

  return (
    <div className={cn("flex flex-col", className)}>
      <div className="mb-4 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {writing ? (
          <ShimmeringText text={draft ? "Writing…" : "Reading your notes…"} />
        ) : saved.data ? (
          <span>
            Written{" "}
            {new Date(saved.data.createdAt).toLocaleDateString(undefined, {
              month: "short",
              day: "numeric",
              hour: "numeric",
              minute: "2-digit",
            })}
          </span>
        ) : null}
        <div className="ml-auto flex items-center gap-1">
          {writing ? (
            <Button variant="ghost" size="sm" onClick={stop}>
              <Square className="size-3.5" /> Stop
            </Button>
          ) : (
            <>
              <Button variant="ghost" size="sm" onClick={copy}>
                <Copy className="size-3.5" /> {copied ? "Copied" : "Copy"}
              </Button>
              <Button variant="ghost" size="sm" onClick={download}>
                <Download className="size-3.5" /> Markdown
              </Button>
              <Button variant="outline" size="sm" onClick={write}>
                <RotateCw className="size-3.5" /> Write again
              </Button>
            </>
          )}
        </div>
      </div>
      {error && <p className="mb-3 text-sm text-destructive">{error}</p>}
      <article className="reading" aria-busy={writing}>
        <RichText text={text} />
      </article>
    </div>
  );
}
