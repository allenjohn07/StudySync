"use client";

import { useState } from "react";
import { Plus, X } from "lucide-react";
import { Section } from "@/components/summary-stream";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Spinner } from "@/components/ui/spinner";
import type { LessonSummary } from "@/lib/types";
import { cn } from "@/lib/utils";

type Assignment = LessonSummary["assignments"][number];

const BODY = "text-[15px] sm:text-base";
// No border, no background, no padding offset from the field itself: it should read as the document's own
// text, editable in place, not as a form control dropped on top of it.
const PLAIN_FIELD =
  "min-w-[2ch] resize-none border-none bg-transparent p-0 leading-snug outline-none placeholder:text-muted-foreground/60 [field-sizing:content]";
const REMOVE_BTN =
  "shrink-0 text-muted-foreground opacity-0 transition-opacity hover:text-destructive focus-visible:opacity-100 group-hover:opacity-100";
const ADD_ROW =
  "inline-flex w-fit items-center gap-1.5 self-start text-[13px] font-medium text-muted-foreground transition-colors hover:text-foreground";

function removeAt<T>(list: T[], i: number) {
  return list.filter((_, j) => j !== i);
}

/** Grows a textarea to fit its content (belt-and-suspenders alongside `field-sizing: content`). */
function autoResize(el: HTMLTextAreaElement | null) {
  if (!el) return;
  el.style.height = "auto";
  el.style.height = `${el.scrollHeight}px`;
}

/** A row of short editable text (one topic, key point, or task) with a hover-to-remove control. */
function EditableRow({
  value,
  onChange,
  onRemove,
  placeholder,
  bulleted,
  autoFocus,
  className,
}: {
  value: string;
  onChange: (v: string) => void;
  onRemove: () => void;
  placeholder: string;
  bulleted?: boolean;
  autoFocus?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "group flex items-start gap-2",
        bulleted &&
          "relative pl-5 before:absolute before:top-[0.6em] before:left-0.5 before:size-1.5 before:rounded-full before:bg-muted-foreground/50",
        className,
      )}
    >
      <textarea
        value={value}
        placeholder={placeholder}
        autoFocus={autoFocus}
        rows={1}
        ref={autoResize}
        onInput={(e) => autoResize(e.currentTarget)}
        onChange={(e) => onChange(e.target.value)}
        className={cn(PLAIN_FIELD, BODY, "flex-1")}
      />
      <button type="button" className={cn(REMOVE_BTN, "mt-0.5")} aria-label="Remove" onClick={onRemove}>
        <X className="size-3.5" />
      </button>
    </div>
  );
}

/** Topics: short pills, matching the read view, each one directly editable. */
function TopicsField({ value, onChange }: { value: string[]; onChange: (next: string[]) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {value.map((t, i) => (
        <Badge key={i} variant="outline" className="h-auto gap-1 px-2.5 py-1 text-[13px]">
          <input
            value={t}
            placeholder="Topic"
            autoFocus={t === "" && i === value.length - 1}
            onChange={(e) => onChange(value.map((v, j) => (j === i ? e.target.value : v)))}
            className={cn(PLAIN_FIELD, "min-w-[3ch] text-[13px]")}
          />
          <button
            type="button"
            className="text-muted-foreground opacity-60 transition-opacity hover:text-destructive hover:opacity-100"
            aria-label="Remove topic"
            onClick={() => onChange(removeAt(value, i))}
          >
            <X className="size-3" />
          </button>
        </Badge>
      ))}
      <button type="button" className={ADD_ROW} onClick={() => onChange([...value, ""])}>
        <Plus className="size-3.5" /> Add topic
      </button>
    </div>
  );
}

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** One assignment: title inline, and its due date editable right where the "Due …" chip normally sits —
 * a blank one shows a dashed "Add due date" chip in its place, so a missed date is filled in the same spot. */
function AssignmentRow({
  assignment,
  onChange,
  onRemove,
  autoFocusTitle,
}: {
  assignment: Assignment;
  onChange: (next: Assignment) => void;
  onRemove: () => void;
  autoFocusTitle?: boolean;
}) {
  return (
    <div className="group flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <input
        value={assignment.title}
        placeholder="Assignment"
        autoFocus={autoFocusTitle}
        onChange={(e) => onChange({ ...assignment, title: e.target.value })}
        className={cn(PLAIN_FIELD, BODY, "min-w-[8ch] flex-1 font-semibold")}
      />
      {assignment.dueDate ? (
        <input
          type="date"
          value={assignment.dueDate}
          onChange={(e) => onChange({ ...assignment, dueDate: e.target.value || null })}
          aria-label="Due date"
          className="h-auto min-w-[8.5rem] rounded-md border-none bg-highlight px-2 py-0.5 font-mono text-[11px] font-medium text-highlight-foreground tabular-nums outline-none"
        />
      ) : (
        <button
          type="button"
          className="inline-flex items-center gap-1 rounded-md border border-dashed border-border px-2 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
          onClick={() => onChange({ ...assignment, dueDate: todayIso() })}
        >
          <Plus className="size-3" /> Add due date
        </button>
      )}
      <button type="button" className={REMOVE_BTN} aria-label="Remove assignment" onClick={onRemove}>
        <X className="size-3.5" />
      </button>
    </div>
  );
}

function trimmed(s: LessonSummary): LessonSummary {
  return {
    topics: s.topics.map((t) => t.trim()).filter(Boolean),
    keyPoints: s.keyPoints.map((t) => t.trim()).filter(Boolean),
    assignments: s.assignments.map((a) => ({ ...a, title: a.title.trim() })).filter((a) => a.title),
    tasks: s.tasks.map((t) => t.trim()).filter(Boolean),
    studyTip: s.studyTip.trim(),
  };
}

/**
 * Editing a summary in place, the same layout `SummaryStream` renders (pills, bullets, the due-date chip,
 * checkboxes, the study-tip card) with every field directly writable — no separate form. A due date is
 * editable right where it's shown, blank or not, so one that was never caught can be filled in on the spot.
 * Save and discard appear once something actually changes; before that, closing needs nothing to decide.
 */
export function SummaryEditor({
  summary,
  onCancel,
  onSave,
  saving,
}: {
  summary: LessonSummary;
  onCancel: () => void;
  onSave: (next: LessonSummary) => void;
  saving: boolean;
}) {
  const [original] = useState(() => JSON.stringify(summary));
  const [draft, setDraft] = useState<LessonSummary>(summary);
  const dirty = JSON.stringify(draft) !== original;

  return (
    <div className="flex flex-col gap-7">
      <Section title="Topics">
        <TopicsField value={draft.topics} onChange={(topics) => setDraft((d) => ({ ...d, topics }))} />
      </Section>

      <Section title="Key points">
        <div className="grid gap-1">
          {draft.keyPoints.map((text, i) => (
            <EditableRow
              key={i}
              value={text}
              placeholder="Key point"
              bulleted
              autoFocus={text === "" && i === draft.keyPoints.length - 1}
              onChange={(v) =>
                setDraft((d) => ({ ...d, keyPoints: d.keyPoints.map((t, j) => (j === i ? v : t)) }))
              }
              onRemove={() => setDraft((d) => ({ ...d, keyPoints: removeAt(d.keyPoints, i) }))}
            />
          ))}
          <button
            type="button"
            className={cn(ADD_ROW, draft.keyPoints.length > 0 && "ml-5")}
            onClick={() => setDraft((d) => ({ ...d, keyPoints: [...d.keyPoints, ""] }))}
          >
            <Plus className="size-3.5" /> Add key point
          </button>
        </div>
      </Section>

      <div className="grid gap-7 sm:grid-cols-2">
        <Section title="Assignments">
          <div className="grid gap-3">
            {draft.assignments.map((a, i) => (
              <AssignmentRow
                key={i}
                assignment={a}
                autoFocusTitle={a.title === "" && i === draft.assignments.length - 1}
                onChange={(next) =>
                  setDraft((d) => ({ ...d, assignments: d.assignments.map((x, j) => (j === i ? next : x)) }))
                }
                onRemove={() => setDraft((d) => ({ ...d, assignments: removeAt(d.assignments, i) }))}
              />
            ))}
            <button
              type="button"
              className={ADD_ROW}
              onClick={() =>
                setDraft((d) => ({
                  ...d,
                  assignments: [...d.assignments, { title: "", dueDate: null, dueText: null }],
                }))
              }
            >
              <Plus className="size-3.5" /> Add assignment
            </button>
          </div>
        </Section>

        <Section title="Tasks">
          <div className="grid gap-1.5">
            {draft.tasks.map((text, i) => (
              <div key={i} className="group flex items-start gap-2.5">
                <Checkbox defaultChecked={false} disabled className="mt-1 opacity-50" />
                <textarea
                  value={text}
                  placeholder="Task"
                  autoFocus={text === "" && i === draft.tasks.length - 1}
                  rows={1}
                  ref={autoResize}
                  onInput={(e) => autoResize(e.currentTarget)}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, tasks: d.tasks.map((t, j) => (j === i ? e.target.value : t)) }))
                  }
                  className={cn(PLAIN_FIELD, BODY, "flex-1")}
                />
                <button
                  type="button"
                  className={cn(REMOVE_BTN, "mt-1")}
                  aria-label="Remove task"
                  onClick={() => setDraft((d) => ({ ...d, tasks: removeAt(d.tasks, i) }))}
                >
                  <X className="size-3.5" />
                </button>
              </div>
            ))}
            <button
              type="button"
              className={cn(ADD_ROW, "pl-[1.625rem]")}
              onClick={() => setDraft((d) => ({ ...d, tasks: [...d.tasks, ""] }))}
            >
              <Plus className="size-3.5" /> Add task
            </button>
          </div>
        </Section>
      </div>

      <Section title="Study tip">
        <textarea
          value={draft.studyTip}
          placeholder="A tip for studying this"
          rows={1}
          ref={autoResize}
          onInput={(e) => autoResize(e.currentTarget)}
          onChange={(e) => setDraft((d) => ({ ...d, studyTip: e.target.value }))}
          className={cn(
            PLAIN_FIELD,
            BODY,
            "w-full rounded-xl border border-border bg-muted/50 px-4 py-3 dark:bg-white/[0.03]",
          )}
        />
      </Section>

      {dirty ? (
        <div className="flex w-fit items-center gap-2 rounded-xl bg-popover px-4 py-3 text-popover-foreground shadow-[0_8px_24px_-8px_oklch(0_0_0/0.25)] ring-1 ring-foreground/10">
          <Button className="gap-1.5" disabled={saving} onClick={() => onSave(trimmed(draft))}>
            {saving ? <Spinner className="size-3.5" /> : null} {saving ? "Saving…" : "Save changes"}
          </Button>
          <Button variant="ghost" className="text-muted-foreground" disabled={saving} onClick={onCancel}>
            Discard changes
          </Button>
        </div>
      ) : (
        <Button variant="ghost" className="w-fit text-muted-foreground" onClick={onCancel}>
          Done editing
        </Button>
      )}
    </div>
  );
}
