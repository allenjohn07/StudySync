"use client";

import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { useSaveNotes } from "@/hooks/use-lessons";
import { API_URL } from "@/lib/api";
import type { Lesson } from "@/lib/types";
import { cn } from "@/lib/utils";

/**
 * The student's own notes on a session, saved a moment after they stop typing, and straight away when the panel
 * closes (switching tab or session) or the page is left, so the last words are never lost.
 */
export function NotesPanel({ lessonId, initial, className }: { lessonId: number; initial: string; className?: string }) {
  const [text, setText] = useState(initial);
  const [state, setState] = useState<"saved" | "dirty" | "saving" | "error">("saved");
  const save = useSaveNotes();
  const queryClient = useQueryClient();
  // what still needs saving, readable from the unmount and unload handlers
  const pending = useRef<string | null>(null);

  useEffect(() => {
    pending.current = state === "dirty" ? text : null;
  }, [text, state]);

  useEffect(() => {
    if (state !== "dirty") return;
    const id = setTimeout(() => {
      setState("saving");
      pending.current = null;
      save.mutate(
        { id: lessonId, notes: text },
        { onSuccess: () => setState((s) => (s === "saving" ? "saved" : s)), onError: () => setState("error") },
      );
    }, 700);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, state, lessonId]);

  // Leaving before the debounce fires: send it now. `keepalive` lets the request finish even if the page closes.
  useEffect(() => {
    const flush = () => {
      const notes = pending.current;
      if (notes === null) return;
      pending.current = null;
      void fetch(`${API_URL}/lessons/${lessonId}/notes`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notes }),
        credentials: "include",
        keepalive: true,
      });
      queryClient.setQueryData<Lesson>(["lessons", lessonId], (old) => (old ? { ...old, notes } : old));
    };
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [lessonId, queryClient]);

  return (
    <div className={cn("flex min-h-0 flex-col gap-2", className)}>
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">Your own notes. They&apos;re included in Ask and the Markdown export.</p>
        <span className="flex items-center gap-1 text-xs text-muted-foreground" aria-live="polite">
          {state === "saved" && text && (
            <>
              <Check className="size-3.5" /> Saved
            </>
          )}
          {state === "saving" && "Saving…"}
          {state === "error" && <span className="text-destructive">Couldn&apos;t save</span>}
        </span>
      </div>
      <textarea
        value={text}
        aria-label="Your notes"
        onChange={(e) => {
          setText(e.target.value);
          setState("dirty");
        }}
        placeholder={"Write anything: questions to ask next class, what clicked, what didn't…\n\n- Bullet points work\n- So does **bold**"}
        className="reading min-h-[320px] w-full flex-1 resize-none rounded-2xl border border-border bg-card px-5 py-4 outline-none placeholder:font-sans placeholder:text-[14px] placeholder:text-muted-foreground focus:border-foreground/20 dark:bg-white/[0.03]"
      />
    </div>
  );
}
