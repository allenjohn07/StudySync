"use client";

import { cn } from "@/lib/utils";

/**
 * Text tabs with a sliding underline (Summary · Study · Ask · Notes), used above a session's or a document's content.
 * Quiet on purpose: the content below is what matters.
 */
export function ViewTabs<T extends string>({
  value,
  onChange,
  tabs,
  className,
}: {
  value: T;
  onChange: (value: T) => void;
  tabs: { value: T; label: string; icon?: React.ReactNode; disabled?: boolean }[];
  className?: string;
}) {
  return (
    <div role="tablist" className={cn("flex items-center gap-5 border-b border-border", className)}>
      {tabs.map((t) => {
        const selected = t.value === value;
        return (
          <button
            key={t.value}
            type="button"
            role="tab"
            aria-selected={selected}
            disabled={t.disabled}
            onClick={() => onChange(t.value)}
            className={cn(
              "relative -mb-px flex h-10 items-center gap-1.5 text-[13.5px] font-medium text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:text-foreground disabled:pointer-events-none disabled:opacity-40",
              "after:absolute after:inset-x-0 after:bottom-0 after:h-[1.5px] after:origin-center after:scale-x-0 after:rounded-full after:bg-foreground after:transition-transform after:duration-200 after:ease-out",
              selected && "text-foreground after:scale-x-100",
            )}
          >
            {t.icon}
            {t.label}
          </button>
        );
      })}
    </div>
  );
}
