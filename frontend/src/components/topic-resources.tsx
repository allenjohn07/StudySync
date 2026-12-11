"use client";

import { useState } from "react";
import { ArrowUpRight, ChevronRight, Globe, MessageSquare } from "lucide-react";
import { Sticker } from "@/components/sticker";
import { ShimmeringText } from "@/components/ui/shimmering-text";
import { useTopicResources } from "@/hooks/use-study";
import { resourcesFor } from "@/lib/resources";
import type { ResourceItem } from "@/lib/types";
import { cn } from "@/lib/utils";

function ResultGroup({ label, items }: { label: string; items: ResourceItem[] }) {
  if (!items.length) return null;
  return (
    <div className="flex flex-col gap-1">
      <p className="label-mono pb-0.5">{label}</p>
      {items.map((item) => (
        <div key={item.url} className="group/res -mx-2 rounded-lg px-2 py-1.5 transition-colors hover:bg-accent">
          <a href={item.url} target="_blank" rel="noreferrer" className="flex items-start gap-1 text-[14px] font-medium leading-snug outline-none focus-visible:underline">
            <span className="min-w-0">{item.title}</span>
            <ArrowUpRight className="mt-0.5 size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 group-hover/res:translate-x-px group-hover/res:-translate-y-px" />
          </a>
          {item.snippet && <p className="mt-0.5 line-clamp-2 text-[13px] leading-snug text-muted-foreground">{item.snippet}</p>}
          {(item.meta || item.discussion) && (
            <p className="mt-0.5 flex items-center gap-2 text-[12px] text-muted-foreground">
              {item.meta}
              {item.discussion && item.discussion !== item.url && (
                <a href={item.discussion} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline-offset-2 hover:text-foreground hover:underline">
                  <MessageSquare className="size-3" /> discussion
                </a>
              )}
            </p>
          )}
        </div>
      ))}
    </div>
  );
}

/** One topic: search links, plus real results from Wikipedia, Hacker News and arXiv once the student asks. */
function TopicRow({ topic }: { topic: string }) {
  const [open, setOpen] = useState(false);
  const results = useTopicResources(topic, open);
  const data = results.data;
  const nothing = data && !data.wikipedia.length && !data.hackernews.length && !data.arxiv.length;

  return (
    <li className="px-3.5 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="group/topic -ml-1 flex items-center gap-1 rounded-md px-1 text-left text-[15px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          title={open ? "Hide reading" : "Find reading online"}
        >
          <ChevronRight className={cn("size-3.5 text-muted-foreground transition-transform duration-200", open && "rotate-90")} />
          {topic}
        </button>
        <span className="flex flex-wrap gap-1.5">
          {resourcesFor(topic).map((link) => (
            <a
              key={link.label}
              href={link.href}
              target="_blank"
              rel="noreferrer"
              className="group/link inline-flex h-7 items-center gap-1 rounded-full border border-border px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:border-foreground/20 hover:bg-accent hover:text-foreground"
            >
              {link.label}
              <ArrowUpRight className="size-3 transition-transform duration-150 group-hover/link:translate-x-px group-hover/link:-translate-y-px" />
            </a>
          ))}
        </span>
      </div>
      <div className={cn("grid transition-[grid-template-rows,opacity] duration-200 ease-out", open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0")}>
        <div className="min-h-0 overflow-hidden">
          <div className="flex flex-col gap-3 pt-3 pl-5">
            {results.isLoading && (
              <p className="text-sm">
                <ShimmeringText text="Looking on Wikipedia, Hacker News and arXiv…" />
              </p>
            )}
            {results.isError && <p className="text-sm text-muted-foreground">Couldn&apos;t look this up. Are you online?</p>}
            {nothing && <p className="text-sm text-muted-foreground">Nothing found online for this topic. Try the links above.</p>}
            {data && (
              <>
                <ResultGroup label="Wikipedia" items={data.wikipedia} />
                <ResultGroup label="Research papers · arXiv" items={data.arxiv} />
                <ResultGroup label="Discussed on Hacker News" items={data.hackernews} />
              </>
            )}
          </div>
        </div>
      </div>
    </li>
  );
}

/**
 * "Learn more": for each topic from class, search links (Wikipedia, Khan Academy, YouTube, MIT OpenCourseWare) and,
 * on click, real results from Wikipedia, Hacker News and arXiv. Only the topic name is sent, and only when asked.
 */
export function TopicResources({ topics, className }: { topics: string[]; className?: string }) {
  if (!topics.length) return null;
  return (
    <section className={cn("flex flex-col gap-2.5", className)}>
      <div className="flex items-center justify-between gap-3">
        <h2 className="label-mono flex items-center gap-2">
          <Sticker name="book" color="purple" rotate={-8} size={18} />
          Learn more
        </h2>
        <span className="flex items-center gap-1 text-[11.5px] text-muted-foreground">
          <Globe className="size-3" /> Open a topic to search online
        </span>
      </div>
      <ul className="flex flex-col divide-y divide-border rounded-xl border border-border">
        {topics.map((topic) => (
          <TopicRow key={topic} topic={topic} />
        ))}
      </ul>
    </section>
  );
}
