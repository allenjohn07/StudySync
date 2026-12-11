import { cn } from "@/lib/utils";

/** A glossary: each term the lecture or document explained, with its definition. */
export function KeyTerms({ terms, className }: { terms: { term: string; definition: string }[]; className?: string }) {
  if (!terms.length) return null;
  return (
    <section className={className}>
      <h3 className="label-mono mb-3">Key terms</h3>
      <dl className={cn("grid gap-px overflow-hidden rounded-xl border border-border bg-border")}>
        {terms.map((k) => (
          <div key={k.term} className="grid gap-1 bg-card px-4 py-3 sm:grid-cols-[minmax(120px,1fr)_2.5fr] sm:gap-4 dark:bg-background">
            <dt className="text-[14px] font-semibold">{k.term}</dt>
            <dd className="text-[14px] leading-relaxed text-muted-foreground">{k.definition}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
