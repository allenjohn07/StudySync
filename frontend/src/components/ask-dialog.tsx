"use client";

import { AskPanel } from "@/components/ask-panel";
import { Spark } from "@/components/spark";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { AskScope } from "@/lib/types";

/**
 * Ask in a small window over the page, so a question asked while writing notes is answered right there and the
 * notes stay where they were. Closing it ends the conversation.
 */
export function AskDialog({
  open,
  onOpenChange,
  scope,
  scopeLabel,
  initialDraft,
  suggestions,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  scope: AskScope;
  scopeLabel: string;
  /** put into the question box (e.g. the text selected in the notes) */
  initialDraft?: string;
  suggestions?: string[];
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        // straight into the question box, not the first suggestion
        initialFocus={() => document.querySelector<HTMLElement>("[data-slot=dialog-content] textarea")}
        className="flex max-h-[min(640px,85dvh)] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl">
        <div className="flex items-center gap-2 border-b border-border px-5 py-3.5 pr-12">
          <Spark className="size-4" />
          <DialogTitle className="text-[15px] font-semibold tracking-[-0.01em]">Ask about {scopeLabel}</DialogTitle>
          <DialogDescription className="sr-only">
            Answers come only from your own transcripts and documents, written on this computer.
          </DialogDescription>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-4">
          <AskPanel
            scope={scope}
            scopeLabel={scopeLabel}
            suggestions={initialDraft ? [] : suggestions}
            initialDraft={initialDraft}
            autoFocus
            compact
            composerClassName="from-popover pb-4 dark:from-popover"
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
