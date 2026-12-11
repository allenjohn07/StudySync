import { Fragment } from "react";
import { cn } from "@/lib/utils";

// A small, safe Markdown renderer for model answers: paragraphs, bullet and numbered lists, **bold**, *italic*,
// `code`, and citations like [2] (rendered as chips that point at a source). No HTML is ever injected.

type Cite = (n: number) => React.ReactNode;

function inline(text: string, cite?: Cite, keyBase = ""): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const pattern = /(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|`[^`]+`|\[\d+\](?:\[\d+\])*)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = pattern.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const token = m[0];
    const key = `${keyBase}-${i++}`;
    if (token.startsWith("**")) out.push(<strong key={key} className="font-semibold">{token.slice(2, -2)}</strong>);
    else if (token.startsWith("`")) out.push(<code key={key} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]">{token.slice(1, -1)}</code>);
    else if (token.startsWith("[")) {
      const numbers = [...token.matchAll(/\d+/g)].map((n) => Number(n[0]));
      out.push(
        <span key={key} className="whitespace-nowrap">
          {numbers.map((n) => (
            <Fragment key={n}>{cite ? cite(n) : `[${n}]`}</Fragment>
          ))}
        </span>,
      );
    } else out.push(<em key={key}>{token.slice(1, -1)}</em>);
    last = m.index + token.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function RichText({ text, cite, className }: { text: string; cite?: Cite; className?: string }) {
  const blocks: React.ReactNode[] = [];
  const lines = text.replace(/\r/g, "").split("\n");
  let i = 0;
  let key = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    const bullet = /^\s*[-*•]\s+/;
    const numbered = /^\s*\d+[.)]\s+/;
    if (bullet.test(line) || numbered.test(line)) {
      const ordered = numbered.test(line);
      const items: string[] = [];
      while (i < lines.length && (ordered ? numbered : bullet).test(lines[i])) {
        items.push(lines[i].replace(ordered ? numbered : bullet, ""));
        i++;
      }
      const List = ordered ? "ol" : "ul";
      blocks.push(
        <List key={key++} className={cn("my-2 flex flex-col gap-1.5 pl-5", ordered ? "list-decimal" : "list-disc", "marker:text-muted-foreground")}>
          {items.map((item, j) => (
            <li key={j} className="pl-1">
              {inline(item, cite, `${key}-${j}`)}
            </li>
          ))}
        </List>,
      );
      continue;
    }
    const heading = line.match(/^#{1,4}\s+(.*)$/);
    if (heading) {
      blocks.push(
        <p key={key++} className="mt-3 mb-1 font-sans text-[15px] font-semibold tracking-[-0.01em]">
          {inline(heading[1], cite, String(key))}
        </p>,
      );
      i++;
      continue;
    }
    // a paragraph runs until a blank line or a list
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !bullet.test(lines[i]) && !numbered.test(lines[i]) && !/^#{1,4}\s/.test(lines[i])) {
      para.push(lines[i]);
      i++;
    }
    blocks.push(
      <p key={key++} className="my-2 first:mt-0 last:mb-0">
        {inline(para.join(" "), cite, String(key))}
      </p>,
    );
  }
  return <div className={className}>{blocks}</div>;
}
