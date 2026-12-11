import { Fragment } from "react";
import { cn } from "@/lib/utils";

// A small, safe Markdown renderer for model answers: paragraphs, headings, bullet and numbered lists (one level of
// nesting), **bold**, *italic*, `code`, and citations like [2], [1][3] or [1, 2] (rendered as chips that point at a
// source). No HTML is ever injected. Model output is untrusted, so every loop below always advances.

type Cite = (n: number) => React.ReactNode;

/** Citation numbers in a piece of text: [2], [1][3], [1, 2]. Shared with the source list under an answer. */
export const CITATION = /\[(\d+(?:\s*,\s*\d+)*)\]/g;
export const citedNumbers = (text: string) =>
  new Set([...text.matchAll(CITATION)].flatMap((m) => m[1].split(",").map((n) => Number(n.trim()))));

const INLINE = /(\*\*[^*\n]+\*\*|(?<![\w*])\*[^*\s][^*\n]*?(?<=\S)\*(?![\w*])|`[^`\n]+`|\[\d+(?:\s*,\s*\d+)*\](?:\[\d+(?:\s*,\s*\d+)*\])*)/g;

function inline(text: string, cite?: Cite, keyBase = ""): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(INLINE)) {
    const index = m.index ?? 0;
    if (index > last) out.push(text.slice(last, index));
    const token = m[0];
    const key = `${keyBase}-${i++}`;
    if (token.startsWith("**")) out.push(<strong key={key} className="font-semibold">{token.slice(2, -2)}</strong>);
    else if (token.startsWith("`")) out.push(<code key={key} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]">{token.slice(1, -1)}</code>);
    else if (token.startsWith("[")) {
      const numbers = [...token.matchAll(/\d+/g)].map((n) => Number(n[0]));
      out.push(
        <span key={key} className="whitespace-nowrap">
          {numbers.map((n, j) => (
            <Fragment key={j}>{cite ? cite(n) : `[${n}]`}</Fragment>
          ))}
        </span>,
      );
    } else out.push(<em key={key}>{token.slice(1, -1)}</em>);
    last = index + token.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const HEADING = /^#{1,4}\s+([^\n]*)$/;
const BULLET = /^(\s*)[-*•]\s+/;
const NUMBERED = /^(\s*)(\d+)[.)]\s+/;
const isItem = (line: string) => BULLET.test(line) || NUMBERED.test(line);
const indentOf = (line: string) => (line.match(/^\s*/)?.[0].length ?? 0);

interface Item {
  text: string;
  children: { text: string; ordered: boolean }[];
}

export function RichText({ text, cite, className }: { text: string; cite?: Cite; className?: string }) {
  const blocks: React.ReactNode[] = [];
  const lines = text.replace(/\r/g, "").replace(/[\u2028\u2029]/g, "\n").split("\n");
  let i = 0;
  let key = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }

    if (isItem(line)) {
      const ordered = NUMBERED.test(line) && !BULLET.test(line);
      const pattern = ordered ? NUMBERED : BULLET;
      const base = indentOf(line);
      const start = ordered ? Number(line.match(NUMBERED)![2]) : 1;
      const items: Item[] = [];
      while (i < lines.length) {
        const current = lines[i];
        if (!current.trim()) {
          // a blank line between items doesn't end the list ("1. A\n\n2. B")
          let next = i + 1;
          while (next < lines.length && !lines[next].trim()) next++;
          if (next < lines.length && isItem(lines[next]) && indentOf(lines[next]) >= base) {
            i = next;
            continue;
          }
          break;
        }
        if (isItem(current) && indentOf(current) > base && items.length) {
          // nested under the previous item
          const nestedOrdered = NUMBERED.test(current) && !BULLET.test(current);
          items[items.length - 1].children.push({
            text: current.replace(nestedOrdered ? NUMBERED : BULLET, ""),
            ordered: nestedOrdered,
          });
          i++;
          continue;
        }
        if (!pattern.test(current) || indentOf(current) < base) break;
        items.push({ text: current.replace(pattern, ""), children: [] });
        i++;
      }
      if (!items.length) {
        // shouldn't happen, but never loop without moving on
        i++;
        continue;
      }
      const List = ordered ? "ol" : "ul";
      const k = key++;
      blocks.push(
        <List
          key={k}
          start={ordered && start !== 1 ? start : undefined}
          className={cn("my-2 flex flex-col gap-1.5 pl-5", ordered ? "list-decimal" : "list-disc", "marker:text-muted-foreground")}
        >
          {items.map((item, j) => (
            <li key={j} className="pl-1">
              {inline(item.text, cite, `${k}-${j}`)}
              {item.children.length > 0 && (
                <ul className="mt-1.5 flex list-[circle] flex-col gap-1 pl-5 marker:text-muted-foreground">
                  {item.children.map((child, c) => (
                    <li key={c} className="pl-1">
                      {inline(child.text, cite, `${k}-${j}-${c}`)}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </List>,
      );
      continue;
    }

    const heading = line.match(HEADING);
    if (heading) {
      const k = key++;
      blocks.push(
        <p key={k} className="mt-3 mb-1 font-sans text-[15px] font-semibold tracking-[-0.01em]">
          {inline(heading[1], cite, String(k))}
        </p>,
      );
      i++;
      continue;
    }

    // a paragraph runs until a blank line, a list or a heading
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !isItem(lines[i]) && (para.length === 0 || !HEADING.test(lines[i]))) {
      para.push(lines[i]);
      i++;
    }
    if (!para.length) {
      i++;
      continue;
    }
    const k = key++;
    blocks.push(
      <p key={k} className="my-2 first:mt-0 last:mb-0">
        {inline(para.join(" "), cite, String(k))}
      </p>,
    );
  }
  return <div className={className}>{blocks}</div>;
}
