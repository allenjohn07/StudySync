"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Download, RotateCw, Square } from "lucide-react";
import { toast } from "sonner";
import { RichText } from "@/components/rich-text";
import { Spark } from "@/components/spark";
import { Button } from "@/components/ui/button";
import { ShimmeringText } from "@/components/ui/shimmering-text";
import { guidesApi } from "@/lib/api";
import { cn } from "@/lib/utils";

/**
 * A study guide for a whole subject: big picture, topics in the order taught, key terms, practice questions and
 * deadlines, written by the local model from every summary in the subject. The last one is saved; write it again
 * after new classes. Writing happens on the backend, so leaving this view doesn't lose it: coming back follows it
 * again, and only Stop cancels it.
 */
export function GuidePanel({ subjectId, subjectName, className }: { subjectId: number | null; subjectName: string; className?: string }) {
  const queryClient = useQueryClient();
  const queryKey = ["guide", subjectId ?? "unsorted"];
  // always asked again on mount: a guide may have started (or finished) writing while this view was closed
  const saved = useQuery({ queryKey, queryFn: () => guidesApi.get(subjectId), refetchOnMount: "always", refetchOnWindowFocus: false });
  // what is being written now (null when showing the saved guide)
  const [draft, setDraft] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  // a draft that ended without being saved (an error, or the connection dropped)
  const [unfinished, setUnfinished] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => () => controller.current?.abort(), []);

  const follow = useCallback(async () => {
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    setDraft(null);
    setError(null);
    setUnfinished(false);
    setWriting(true);
    let outcome: "done" | "stopped" | "error" | null = null;
    try {
      await guidesApi.write(
        subjectId,
        (event) => {
          if (event.type === "text") setDraft((d) => (d ?? "") + event.text);
          else if (event.type === "done") outcome = "done";
          else if (event.error === "Stopped") outcome = "stopped";
          else {
            outcome = "error";
            setError(event.error);
          }
        },
        abort.signal,
      );
      if (outcome === null && !abort.signal.aborted) setError("The connection to StudySync was lost before the guide was finished.");
    } catch (err) {
      if (!abort.signal.aborted) setError(err instanceof Error ? err.message : String(err));
    }
    if (controller.current !== abort || abort.signal.aborted) return;
    setWriting(false);
    if (outcome === "done") {
      await queryClient.invalidateQueries({ queryKey });
      setDraft(null);
    } else if (outcome === "stopped") {
      setDraft(null);
    } else {
      // keep a partial draft visible but marked unfinished; with nothing written, fall back to the saved guide
      setDraft((d) => (d ? d : null));
      setUnfinished(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subjectId, queryClient]);

  // a guide was already being written (started before switching away): follow it again
  const resumed = useRef(false);
  useEffect(() => {
    if (saved.data?.writing && !resumed.current) {
      resumed.current = true;
      void follow();
    }
  }, [saved.data?.writing, follow]);

  const stop = () => void guidesApi.stop(subjectId).catch(() => toast.error("Couldn't stop the guide"));
  const text = draft ?? saved.data?.markdown ?? "";

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Couldn't copy to the clipboard");
    }
  };

  const download = () => {
    const url = URL.createObjectURL(new Blob([`# ${subjectName}: study guide\n\n${text}\n`], { type: "text/markdown" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${subjectName.replace(/[^\w\- ]+/g, "").trim() || "study"} guide.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (saved.isPending) return <div className={cn("h-40 animate-pulse rounded-2xl bg-muted/50", className)} />;

  if (!text && !writing) {
    return (
      <div className={cn("flex flex-col items-center rounded-2xl border border-dashed border-border px-6 py-14 text-center", className)}>
        <Spark className="size-6 text-clay" />
        <p className="mt-3 text-base font-semibold tracking-[-0.02em]">One page to revise from</p>
        <p className="mt-1 max-w-sm text-sm text-muted-foreground">
          The big picture, every topic in the order it was taught, key terms and practice questions, written from all of{" "}
          {subjectName}&rsquo;s summaries. Takes a minute or two.
        </p>
        {error && (
          <p role="alert" className="mt-3 text-sm text-destructive">
            {error}
          </p>
        )}
        <Button className="mt-5" onClick={() => void follow()}>
          Write study guide
        </Button>
      </div>
    );
  }

  const createdAt = saved.data?.createdAt;
  return (
    <div className={cn("flex flex-col", className)}>
      <div className="mb-4 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {writing ? (
          <ShimmeringText text={draft ? "Writing…" : "Reading your notes…"} />
        ) : draft !== null && unfinished ? (
          <span className="text-destructive">Unfinished, not saved</span>
        ) : createdAt ? (
          <span>
            Written{" "}
            {new Date(createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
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
              <Button variant="outline" size="sm" onClick={() => void follow()}>
                <RotateCw className="size-3.5" /> Write again
              </Button>
            </>
          )}
        </div>
      </div>
      {error && (
        <p role="alert" className="mb-3 text-sm text-destructive">
          {error}
        </p>
      )}
      <article className="reading" aria-busy={writing}>
        <RichText text={text} />
      </article>
    </div>
  );
}
