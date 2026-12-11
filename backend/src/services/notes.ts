// The notes editor saves Markdown, which escapes characters (\_, \*, &lt;…) that mean something in Markdown.
// The model reads notes as text, so those are undone before they go into a prompt.

const ENTITIES: Record<string, string> = { "&lt;": "<", "&gt;": ">", "&amp;": "&", "&quot;": '"', "&#39;": "'", "&nbsp;": " " };

export function plainNotes(markdown: string) {
  return markdown
    .replace(/\\([\\`*_{}\[\]()#+\-.!|<>~])/g, "$1")
    .replace(/&(lt|gt|amp|quot|#39|nbsp);/g, (m) => ENTITIES[m] ?? m)
    .replace(/<br\s*\/?>/gi, " ")
    .trim();
}
