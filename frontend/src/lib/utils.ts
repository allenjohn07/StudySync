export { cn } from "cn"

/**
 * Page-wide study shortcuts (Space to flip, arrows, 1-2-3) only apply when nothing else wants the key: no modifier,
 * no dialog or palette open, and focus isn't on a field or another control (a focused flashcard is fine).
 */
export function studyKeyAllowed(e: KeyboardEvent) {
  if (e.metaKey || e.ctrlKey || e.altKey) return false;
  if (document.querySelector("[role=dialog], [data-slot=dialog-content], [data-slot=command]")) return false;
  const target = e.target as HTMLElement | null;
  if (!target || target === document.body) return true;
  if (target.closest(".flip-card")) return true;
  return !target.closest("input, textarea, select, [contenteditable], button, a, [role=tab], [role=radio], [role=option]");
}
