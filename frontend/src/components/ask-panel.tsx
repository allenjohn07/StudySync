"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUp, Check, Copy, FileText, Mic, RotateCw, Square } from "lucide-react";
import { citedNumbers, RichText } from "@/components/rich-text";
import { Spark } from "@/components/spark";
import { Button } from "@/components/ui/button";
import { ShimmeringText } from "@/components/ui/shimmering-text";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ApiError, ask } from "@/lib/api";
import type { AskScope, AskSource } from "@/lib/types";
import { cn } from "@/lib/utils";

interface Message {
  role: "user" | "assistant";
  content: string;
  sources?: AskSource[];
  error?: string;
  pending?: boolean;
}

/** One numbered reference in an answer; hovering shows where it came from. */
function CiteChip({ source, n }: { source?: AskSource; n: number }) {
  const chip = (
    <span className="mx-0.5 inline-flex h-[18px] min-w-[18px] -translate-y-px items-center justify-center rounded-full border border-border bg-muted px-1 align-middle font-sans text-[10.5px] font-semibold text-muted-foreground tabular-nums transition-colors hover:border-clay/40 hover:text-foreground">
      {n}
    </span>
  );
  if (!source) return chip;
  return (
    <Tooltip>
      <TooltipTrigger render={<span tabIndex={0} />}>{chip}</TooltipTrigger>
      <TooltipContent className="max-w-xs">
        <p className="mb-1 font-medium">{source.title}</p>
        <p className="line-clamp-4 opacity-80">{source.excerpt}…</p>
      </TooltipContent>
    </Tooltip>
  );
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      aria-label="Copy answer"
      onClick={() => {
        void navigator.clipboard.writeText(text.replace(/\[\d+\]/g, "")).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      {copied ? <Check /> : <Copy />}
    </Button>
  );
}

/** The sources an answer drew on, cited or not, as small chips under it. */
function SourceList({ sources, cited }: { sources: AskSource[]; cited: Set<number> }) {
  // one chip per session/document, listing the passages of it that were cited
  const used = sources.filter((s) => cited.has(s.n));
  const shown = used.length ? used : [];
  const byItem = new Map<string, { source: AskSource; ns: number[] }>();
  for (const s of shown) {
    const key = `${s.kind}-${s.id}`;
    const entry = byItem.get(key) ?? { source: s, ns: [] };
    entry.ns.push(s.n);
    byItem.set(key, entry);
  }
  if (!byItem.size) return null;
  return (
    <div className="mt-3 flex flex-wrap gap-1.5">
      {[...byItem.values()].map(({ source, ns }) => (
        <span
          key={`${source.kind}-${source.id}`}
          className="inline-flex h-6 max-w-full items-center gap-1.5 rounded-full border border-border px-2 text-[11.5px] text-muted-foreground"
        >
          {source.kind === "session" ? <Mic className="size-3" /> : <FileText className="size-3" />}
          <span className="truncate">{source.title}</span>
          <span className="font-mono tabular-nums opacity-70">{ns.join(", ")}</span>
        </span>
      ))}
    </div>
  );
}

/**
 * "Ask": a conversation about the student's own material (a session, a document, or a whole subject), answered by
 * the local model with numbered references. Laid out like a chat: the composer sits at the bottom.
 */
export function AskPanel({
  scope,
  scopeLabel,
  suggestions = [],
  className,
  composerClassName,
  initialDraft = "",
  autoFocus = false,
  compact = false,
}: {
  scope: AskScope;
  /** "this class", "this document", "Biology 101"… */
  scopeLabel: string;
  suggestions?: string[];
  className?: string;
  /** extra classes for the sticky question box (e.g. to line it up with something beside it) */
  composerClassName?: string;
  /** text to start the question box with */
  initialDraft?: string;
  /** put the cursor in the question box straight away */
  autoFocus?: boolean;
  /** a shorter welcome, for the Ask window */
  compact?: boolean;
}) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState(initialDraft);
  const [busy, setBusy] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => () => abortRef.current?.abort(), []);
  useEffect(() => {
    if (!autoFocus) return;
    // after the window that holds it has opened and moved focus
    const frame = requestAnimationFrame(() => {
      const el = inputRef.current;
      el?.focus();
      el?.setSelectionRange(el.value.length, el.value.length);
    });
    return () => cancelAnimationFrame(frame);
  }, [autoFocus]);
  // Follow the answer as it streams, but only while the reader is at the bottom: scrolling up to reread stops it.
  const following = useRef(true);
  useEffect(() => {
    const end = endRef.current;
    if (!end) return;
    const observer = new IntersectionObserver(([entry]) => (following.current = entry.isIntersecting), { rootMargin: "0px 0px 120px 0px" });
    observer.observe(end);
    return () => observer.disconnect();
  }, [messages.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (following.current) endRef.current?.scrollIntoView({ block: "end" });
  }, [messages]);

  // the textarea grows with what is typed, up to a limit
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [draft]);

  /** `before` is the conversation to continue from (all of it, unless a turn is being asked again). */
  async function send(question: string, before: Message[] = messages) {
    const q = question.trim();
    if (!q || busy) return;
    // only complete question/answer pairs go back to the model as context
    const history: { role: "user" | "assistant"; content: string }[] = [];
    for (let i = 0; i + 1 < before.length; i += 2) {
      const [u, a] = [before[i], before[i + 1]];
      if (u.role === "user" && a.role === "assistant" && a.content && !a.error && !a.pending) {
        history.push({ role: "user", content: u.content }, { role: "assistant", content: a.content });
      }
    }
    setDraft("");
    setBusy(true);
    following.current = true;
    setMessages([...before, { role: "user", content: q }, { role: "assistant", content: "", pending: true }]);
    const controller = new AbortController();
    abortRef.current = controller;
    const update = (fn: (m: Message) => Message) =>
      setMessages((all) => all.map((m, i) => (i === all.length - 1 ? fn(m) : m)));
    try {
      await ask(
        scope,
        q,
        history,
        (event) => {
          if (event.type === "sources") update((m) => ({ ...m, sources: event.sources }));
          else if (event.type === "text") update((m) => ({ ...m, content: m.content + event.text }));
          else if (event.type === "error") update((m) => ({ ...m, error: event.error }));
        },
        controller.signal,
      );
    } catch (err) {
      if (!controller.signal.aborted) {
        update((m) => ({
          ...m,
          error: err instanceof ApiError ? err.message : "Couldn't reach the backend. Is it running on port 4000?",
        }));
      }
    } finally {
      update((m) => ({ ...m, pending: false }));
      setBusy(false);
      abortRef.current = null;
    }
  }

  function retry(index: number) {
    const question = messages[index - 1]?.content;
    if (!question) return;
    void send(question, messages.slice(0, index - 1));
  }

  const empty = messages.length === 0;

  return (
    <div className={cn("flex min-h-0 flex-col", className)}>
      <div className="flex-1">
        {empty ? (
          <div className={cn("flex flex-col items-start gap-5 pt-2 pb-6", compact && "gap-3 pt-0 pb-4")}>
            {!compact && (
              <div className="flex items-center gap-2.5">
                <Spark className="size-6" />
                <h3 className="text-lg font-semibold tracking-[-0.02em]">What would you like to know?</h3>
              </div>
            )}
            <p className="max-w-md text-sm text-muted-foreground">
              Ask anything about {scopeLabel}. Answers come only from your own transcripts and documents, with
              numbered references, and are written on this computer.
            </p>
            {suggestions.length > 0 && (
              <div className="flex flex-col items-start gap-1.5">
                {suggestions.slice(0, 4).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => void send(s)}
                    className="rounded-xl border border-border bg-card px-3 py-1.5 text-left text-[13.5px] text-muted-foreground shadow-xs transition-[background-color,color,transform] duration-150 hover:bg-accent hover:text-foreground active:scale-[0.98] dark:bg-white/[0.03]"
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-6 pb-6">
            {messages.map((m, i) =>
              m.role === "user" ? (
                <div key={i} className="flex justify-end">
                  <p className="max-w-[85%] rounded-2xl rounded-br-md bg-muted px-3.5 py-2 text-[15px] leading-relaxed whitespace-pre-wrap dark:bg-white/[0.07]">
                    {m.content}
                  </p>
                </div>
              ) : (
                <div key={i} className="group/answer flex gap-3">
                  <Spark active={m.pending} className="mt-1.5" />
                  <div className="min-w-0 flex-1">
                    {m.content ? (
                      <RichText
                        text={m.content}
                        className="reading"
                        cite={(n) => <CiteChip n={n} source={m.sources?.find((s) => s.n === n)} />}
                      />
                    ) : m.pending ? (
                      <p className="pt-0.5 text-[15px]">
                        <ShimmeringText text="Reading your notes…" />
                      </p>
                    ) : !m.error ? (
                      <div className="flex items-center gap-2 pt-0.5 text-sm text-muted-foreground">
                        Stopped.
                        <Button variant="outline" size="xs" className="gap-1" onClick={() => retry(i)}>
                          <RotateCw /> Ask again
                        </Button>
                      </div>
                    ) : null}
                    {m.error && (
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-destructive">
                        {m.error}
                        <Button variant="outline" size="xs" className="gap-1" onClick={() => retry(i)}>
                          <RotateCw /> Try again
                        </Button>
                      </div>
                    )}
                    {!m.pending && m.content && (
                      <>
                        {m.sources && (
                          <SourceList
                            sources={m.sources}
                            cited={citedNumbers(m.content)}
                          />
                        )}
                        <div className="mt-1.5 flex gap-0.5 opacity-0 transition-opacity group-hover/answer:opacity-100 focus-within:opacity-100 max-lg:opacity-100">
                          <CopyButton text={m.content} />
                          {i === messages.length - 1 && (
                            <Button variant="ghost" size="icon-xs" aria-label="Ask again" onClick={() => retry(i)}>
                              <RotateCw />
                            </Button>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                </div>
              ),
            )}
            <div ref={endRef} />
          </div>
        )}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send(draft);
        }}
        className={cn("sticky bottom-0 bg-gradient-to-t from-card from-70% to-transparent pt-3 pb-1 dark:from-background", composerClassName)}
      >
        <div className="rounded-2xl border border-border bg-card shadow-[0_1px_2px_oklch(0_0_0/0.04),0_8px_24px_-12px_oklch(0_0_0/0.12)] transition-[border-color,box-shadow] focus-within:border-foreground/20 focus-within:shadow-[0_1px_2px_oklch(0_0_0/0.04),0_12px_32px_-12px_oklch(0_0_0/0.18)] dark:bg-white/[0.03]">
          <textarea
            ref={inputRef}
            rows={1}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send(draft);
              }
            }}
            placeholder={`Ask about ${scopeLabel}…`}
            aria-label="Your question"
            maxLength={2000}
            className="block max-h-[180px] w-full resize-none bg-transparent px-4 pt-3 pb-1 text-[15px] leading-relaxed outline-none placeholder:text-muted-foreground"
          />
          <div className="flex items-center justify-between px-2.5 pb-2.5">
            <span className="pl-1.5 text-[11.5px] text-muted-foreground">
              {busy ? "Writing…" : "Enter to send · Shift+Enter for a new line"}
            </span>
            {busy ? (
              <Button
                type="button"
                size="icon-sm"
                variant="outline"
                className="rounded-full"
                aria-label="Stop"
                onClick={() => abortRef.current?.abort()}
              >
                <Square className="size-3 fill-current" />
              </Button>
            ) : (
              <Button type="submit" size="icon-sm" className="rounded-full" aria-label="Send" disabled={!draft.trim()}>
                <ArrowUp />
              </Button>
            )}
          </div>
        </div>
      </form>
    </div>
  );
}
