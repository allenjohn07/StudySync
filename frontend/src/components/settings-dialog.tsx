"use client";

import { Check, HardDrive } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useAppStatus } from "@/hooks/use-status";
import { cn } from "@/lib/utils";

/** Which model writes the notes, and whether it is ready. */
export function ModelStatus({ className }: { className?: string }) {
  const { data, isError } = useAppStatus();
  const state = isError ? "offline" : !data ? null : !data.llm.running ? "stopped" : !data.llm.installed ? "missing" : "ready";
  if (!state) return null;
  const label = {
    ready: data?.llm.model ?? "",
    stopped: "Ollama isn't running",
    missing: `Run: ollama pull ${data?.llm.model}`,
    offline: "Backend not reachable",
  }[state];
  return (
    <p className={cn("flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground", className)} title="The local model that writes summaries">
      <span className={cn("size-1.5 shrink-0 rounded-full", state === "ready" ? "bg-emerald-500" : "bg-highlight")} />
      <span className="truncate">{label}</span>
    </p>
  );
}

const upcoming = () => toast("Coming soon", { description: "Changing this from the app is on the way. For now it lives in backend/.env." });

interface Choice {
  value: string;
  label: string;
  hint: string;
}

/** The model set in backend/.env is always one of the choices, even if it isn't one of the suggested ones. */
const withCurrent = (current: string | undefined, choices: Choice[]) =>
  current === undefined || choices.some((c) => c.value === current)
    ? choices
    : [{ value: current, label: current, hint: "Set in backend/.env" }, ...choices];

/** "ggml-large-v3-turbo-q5_0.bin" → "large-v3-turbo" */
const speechModelName = (file: string) => file.replace(/^ggml-/, "").replace(/\.bin$/, "").replace(/-q\d.*$/, "");

/** A row of choices; the current one is marked, the others aren't wired up yet. */
function Choices({
  label,
  description,
  current,
  choices,
}: {
  label: string;
  description: string;
  /** undefined while the backend hasn't said yet: nothing is marked */
  current: string | undefined;
  choices: Choice[];
}) {
  return (
    <section className="flex flex-col gap-2">
      <div>
        <h3 className="text-[13.5px] font-medium">{label}</h3>
        <p className="text-xs text-muted-foreground">{description}</p>
      </div>
      <div role="radiogroup" aria-label={label} className="grid gap-1.5 sm:grid-cols-2">
        {choices.map((c) => {
          const selected = c.value === current;
          return (
            <button
              key={c.value}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={selected ? undefined : upcoming}
              className={cn(
                "flex items-start justify-between gap-2 rounded-xl border px-3 py-2 text-left transition-[background-color,border-color,transform] duration-150 active:scale-[0.98]",
                selected ? "border-foreground/25 bg-accent dark:bg-white/[0.06]" : "border-border hover:bg-accent/60",
              )}
            >
              <span className="min-w-0">
                <span className="block font-mono text-[12.5px]">{c.label}</span>
                <span className="block text-[11.5px] text-muted-foreground">{c.hint}</span>
              </span>
              {selected && <Check className="mt-0.5 size-3.5 shrink-0" />}
            </button>
          );
        })}
      </div>
    </section>
  );
}

/**
 * Settings: where things are kept and which local models do the work. Only the current choices are real for now;
 * picking another one says it's coming.
 */
export function SettingsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { data } = useAppStatus();
  const summaryModel = data?.llm.model;
  const speechModel = data?.speech ? speechModelName(data.speech.model) : undefined;
  const language = data?.speech?.language;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-serif text-[22px] font-normal tracking-[-0.01em]">Settings</DialogTitle>
          <DialogDescription>Everything runs on this computer. These are the models that do the work.</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-6">
          <div className="rounded-xl border border-border bg-card p-1 shadow-xs dark:bg-white/[0.02]">
            <div className="flex items-center gap-2.5 rounded-lg border border-border bg-background px-2.5 py-2 text-[13px] font-medium dark:bg-white/[0.03]">
              <HardDrive className="size-4 text-muted-foreground" />
              Saved on this computer
            </div>
            <p className="px-2.5 pt-1.5 pb-1 text-xs leading-snug text-muted-foreground">
              Audio and documents are read locally. Only topic lookups you ask for go online.
            </p>
            <ModelStatus className="px-2.5 pb-1.5" />
          </div>

          <Choices
            label="Summary model"
            description="Writes summaries, flashcards, study guides and answers (Ollama)."
            current={summaryModel}
            choices={withCurrent(summaryModel, [
              { value: "qwen3:8b", label: "qwen3:8b", hint: "Best on 16 GB · recommended" },
              { value: "qwen3:14b", label: "qwen3:14b", hint: "Sharper, needs 24 GB+" },
              { value: "gemma3:12b", label: "gemma3:12b", hint: "Strong writer, slower" },
              { value: "llama3.2:3b", label: "llama3.2:3b", hint: "Fastest, thinner notes" },
            ])}
          />

          <Choices
            label="Speech model"
            description="Turns lectures into text (whisper.cpp)."
            current={speechModel}
            choices={withCurrent(speechModel, [
              { value: "large-v3-turbo", label: "large-v3-turbo", hint: "Accurate, real time · recommended" },
              { value: "medium.en", label: "medium.en", hint: "English only, lighter" },
              { value: "small.en", label: "small.en", hint: "Fastest, less accurate" },
              { value: "large-v3", label: "large-v3", hint: "Most accurate, slower" },
            ])}
          />

          <Choices
            label="Lecture language"
            description="The language classes are taught in."
            current={language}
            choices={withCurrent(language, [
              { value: "en", label: "English", hint: "Fastest and most accurate" },
              { value: "auto", label: "Detect", hint: "For classes in other languages" },
            ])}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
