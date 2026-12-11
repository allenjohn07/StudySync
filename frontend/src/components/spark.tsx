import { cn } from "@/lib/utils";

/**
 * The mark for things the model writes: an eight-ray spark in clay. `active` makes it turn slowly with its rays
 * breathing in sequence, the "thinking" state while an answer or study set is being written.
 */
export function Spark({ active = false, className }: { active?: boolean; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={cn("size-4 shrink-0 text-clay", active && "spark-active", className)}
    >
      {Array.from({ length: 8 }, (_, i) => (
        <g key={i} transform={`rotate(${i * 45} 12 12)`}>
          <path
            className="spark-ray"
            style={{ ["--ray" as string]: i }}
            d={i % 2 === 0 ? "M12 2.2c.55 0 .9 3.6.9 6.3 0 1-.4 1.6-.9 1.6s-.9-.6-.9-1.6c0-2.7.35-6.3.9-6.3Z" : "M12 4.6c.45 0 .72 2.6.72 4.4 0 .8-.3 1.2-.72 1.2s-.72-.4-.72-1.2c0-1.8.27-4.4.72-4.4Z"}
            fill="currentColor"
          />
        </g>
      ))}
    </svg>
  );
}
