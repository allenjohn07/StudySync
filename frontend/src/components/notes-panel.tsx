"use client";

import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { EditorContent, Extension, useEditor, useEditorState, type Editor, type JSONContent } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import StarterKit from "@tiptap/starter-kit";
import { Placeholder } from "@tiptap/extensions";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import { Markdown } from "@tiptap/markdown";
import {
  Bold,
  Check,
  ChevronDown,
  Code,
  Copy,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  List,
  ListChecks,
  ListOrdered,
  Minus,
  MoreHorizontal,
  Pilcrow,
  Plus,
  Quote,
  Redo2,
  SquareCode,
  Strikethrough,
  Table as TableIcon,
  Trash2,
  Undo2,
} from "lucide-react";
import { toast } from "sonner";
import { Spark } from "@/components/spark";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { latestNotes, useSaveNotes } from "@/hooks/use-lessons";
import { API_URL } from "@/lib/api";
import type { Lesson } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Older notes were plain text: one paragraph per line, exactly as typed (no Markdown reading). */
function plainDoc(text: string): JSONContent {
  const lines = text.replace(/\r/g, "").split("\n");
  return {
    type: "doc",
    content: lines.map((line) => (line ? { type: "paragraph", content: [{ type: "text", text: line }] } : { type: "paragraph" })),
  };
}

/** Words the student wrote (not Markdown markers or table pipes). */
function countWords(editor: Editor) {
  const text = editor.state.doc.textBetween(0, editor.state.doc.content.size, " ", " ").trim();
  return text ? text.split(/\s+/).length : 0;
}

/** In a table, Enter moves to the next cell (adding a row at the end) instead of starting a second line. */
const TableKeys = Extension.create({
  name: "tableKeys",
  priority: 1000,
  addKeyboardShortcuts() {
    return {
      Enter: () => {
        if (!this.editor.isActive("table")) return false;
        if (!this.editor.commands.goToNextCell()) this.editor.chain().addRowAfter().goToNextCell().run();
        return true;
      },
      "Shift-Enter": () => this.editor.isActive("table"),
    };
  },
});

/**
 * The student's own notes on a session, as a document: headings, lists, checklists, tables, quotes and code, with
 * Markdown shortcuts as you type (`# `, `- `, `1. `, `[ ] `, `> `, ``` ` ``` ```). Stored as Markdown, so Ask and the
 * export read it as before. Saved a moment after typing stops, and straight away when the panel closes or the page
 * is left, so the last words are never lost.
 */
export function NotesPanel({
  lessonId,
  initial,
  initialFormat,
  onAsk,
  className,
}: {
  lessonId: number;
  initial: string;
  /** "text": notes from before the editor, shown line by line as written (not read as Markdown) */
  initialFormat: "markdown" | "text";
  /** opens Ask for this session; `selection` is the text selected in the notes, if any */
  onAsk?: (selection?: string) => void;
  className?: string;
}) {
  const [text, setText] = useState(initial);
  const [words, setWords] = useState(0);
  const [state, setState] = useState<"saved" | "dirty" | "saving" | "error">("saved");
  const save = useSaveNotes();
  const queryClient = useQueryClient();
  // what still needs saving, readable from the unmount and unload handlers
  const pending = useRef<string | null>(null);
  // the debounced save in flight, so a flush on close is sent after it (and lands last)
  const inflight = useRef<Promise<unknown> | null>(null);

  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({ heading: { levels: [1, 2, 3] }, link: { openOnClick: false, autolink: true } }),
      Placeholder.configure({
        placeholder: ({ node }) =>
          node.type.name === "heading" ? "Heading" : "Write anything… # for a heading, - for a list, [ ] for a checklist",
      }),
      TaskList,
      TaskItem.configure({ nested: true }),
      Table.configure({ resizable: false }),
      TableRow,
      // one line of text per cell: a Markdown table can't hold paragraphs or lists
      TableHeader.extend({ content: "paragraph" }),
      TableCell.extend({ content: "paragraph" }),
      TableKeys,
      Markdown,
    ],
    ...(initialFormat === "markdown" ? { content: initial, contentType: "markdown" as const } : { content: plainDoc(initial) }),
    editorProps: { attributes: { class: "notes-doc outline-none", "aria-label": "Your notes" } },
    onCreate: ({ editor }) => setWords(countWords(editor)),
    onUpdate: ({ editor }) => {
      setText(editor.getMarkdown());
      setWords(countWords(editor));
      setState("dirty");
    },
  });

  useEffect(() => {
    // a failed save is still unsaved: leaving the panel sends it again
    pending.current = state === "dirty" || state === "error" ? text : null;
  }, [text, state]);

  useEffect(() => {
    if (state !== "dirty") return;
    const id = setTimeout(() => {
      setState("saving");
      pending.current = null;
      const request = save.mutateAsync({ id: lessonId, notes: text }).then(
        () => setState((s) => (s === "saving" ? "saved" : s)),
        () => setState("error"),
      );
      inflight.current = request;
      void request.finally(() => {
        if (inflight.current === request) inflight.current = null;
      });
    }, 700);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, state, lessonId]);

  // Leaving before the debounce fires: send it now. `keepalive` lets the request finish even if the page closes.
  useEffect(() => {
    const flush = (unloading: boolean) => {
      const notes = pending.current;
      if (notes === null) return;
      pending.current = null;
      latestNotes.set(lessonId, notes);
      // shown at once if the notes are opened again; a failure says so
      queryClient.setQueryData<Lesson>(["lessons", lessonId], (old) => (old ? { ...old, notes, notesFormat: "markdown" } : old));
      const send = () =>
        fetch(`${API_URL}/lessons/${lessonId}/notes`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ notes, format: "markdown" }),
          credentials: "include",
          keepalive: true,
        })
          .then((res) => {
            if (!res.ok) throw new Error(res.statusText);
          })
          .catch(() => {
            if (!unloading) toast.error("Couldn't save your notes", { description: "Is the StudySync backend running?" });
          });
      // closing the page can't wait; closing the panel waits for a save still in flight, so this one lands last
      if (!unloading && inflight.current) void inflight.current.finally(send);
      else void send();
    };
    const onPageHide = () => flush(true);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      flush(false);
    };
  }, [lessonId, queryClient]);

  return (
    <div className={cn("relative flex min-h-0 flex-col", className)}>
      <div className="mb-5 flex items-center justify-between gap-3 text-xs text-muted-foreground">
        <p>Your notes · included in Ask and the export</p>
        <span className="flex shrink-0 items-center gap-1 tabular-nums" aria-live="polite">
          {words > 0 && <span className="mr-2">{words} {words === 1 ? "word" : "words"}</span>}
          {state === "saved" && text && (
            <>
              <Check className="size-3.5" /> Saved
            </>
          )}
          {(state === "saving" || state === "dirty") && "Saving…"}
          {state === "error" && <span className="text-destructive">Couldn&apos;t save</span>}
        </span>
      </div>

      {editor && <Outline editor={editor} />}
      {editor && <SelectionMenu editor={editor} onAsk={onAsk} />}
      <EditorContent editor={editor} className="min-h-[320px] flex-1 cursor-text" onClick={() => editor?.commands.focus()} />
      {editor && <Toolbar editor={editor} onAsk={onAsk} />}
    </div>
  );
}

// ─── toolbar ────────────────────────────────────────────────────────────────────────────────────────────────────

const iconButton =
  "inline-flex h-8 items-center justify-center gap-0.5 rounded-lg px-2 text-muted-foreground transition-[background-color,color,transform] duration-150 outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 active:scale-[0.96] disabled:pointer-events-none disabled:opacity-40 data-[active=true]:bg-accent data-[active=true]:text-foreground [&_svg]:size-4";

function ToolButton({
  label,
  onClick,
  active,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={label}
            aria-pressed={active}
            data-active={active}
            disabled={disabled}
            className={iconButton}
            // keep the editor's selection
            onMouseDown={(e) => e.preventDefault()}
            onClick={onClick}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent side="top">{label}</TooltipContent>
    </Tooltip>
  );
}

function MenuItem({ icon, label, hint, onClick, active }: { icon: React.ReactNode; label: string; hint?: string; onClick: () => void; active?: boolean }) {
  return (
    <button
      type="button"
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={cn(
        "flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-left text-[13px] outline-none hover:bg-accent focus-visible:bg-accent [&_svg]:size-4 [&_svg]:text-muted-foreground",
        active && "font-medium",
      )}
    >
      {icon}
      <span className="flex-1">{label}</span>
      {hint && <span className="font-mono text-[11px] text-muted-foreground">{hint}</span>}
      {active && <Check className="size-3.5!" />}
    </button>
  );
}

function Menu({ label, trigger, children }: { label: string; trigger: React.ReactNode; children: (close: () => void) => React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={<button type="button" aria-label={label} className={iconButton} onMouseDown={(e) => e.preventDefault()} />}
      >
        {trigger}
        <ChevronDown className="size-3! opacity-60" />
      </PopoverTrigger>
      {/* closing keeps the caret in the notes instead of moving focus back to the button */}
      <PopoverContent side="top" sideOffset={10} finalFocus={false} className="w-56 gap-0 p-1">
        {children(() => setOpen(false))}
      </PopoverContent>
    </Popover>
  );
}

/** The pill at the bottom of the notes, like a document editor's: block type, lists, tables, inserts, more. */
function Toolbar({ editor, onAsk }: { editor: Editor; onAsk?: (selection?: string) => void }) {
  const s = useEditorState({
    editor,
    selector: ({ editor }) => ({
      h1: editor.isActive("heading", { level: 1 }),
      h2: editor.isActive("heading", { level: 2 }),
      h3: editor.isActive("heading", { level: 3 }),
      bullet: editor.isActive("bulletList"),
      ordered: editor.isActive("orderedList"),
      task: editor.isActive("taskList"),
      table: editor.isActive("table"),
      canUndo: editor.can().undo(),
      canRedo: editor.can().redo(),
    }),
  });
  const chain = () => editor.chain().focus();
  const blockIcon = s.h1 ? <Heading1 /> : s.h2 ? <Heading2 /> : s.h3 ? <Heading3 /> : <Pilcrow />;
  const listIcon = s.ordered ? <ListOrdered /> : s.task ? <ListChecks /> : <List />;

  return (
    <div className="pointer-events-none sticky bottom-0 z-10 mt-6 flex justify-center pb-6 lg:pb-8">
      <div
        role="group"
        aria-label="Formatting"
        className="pointer-events-auto flex items-center gap-0.5 rounded-2xl border border-border bg-popover/95 p-1 shadow-[0_1px_2px_oklch(0_0_0/0.06),0_16px_40px_-12px_oklch(0_0_0/0.3)] backdrop-blur"
      >
        <Menu label="Text style" trigger={blockIcon}>
          {(close) => (
            <>
              <MenuItem icon={<Pilcrow />} label="Text" active={!s.h1 && !s.h2 && !s.h3} onClick={() => (chain().setParagraph().run(), close())} />
              <MenuItem icon={<Heading1 />} label="Heading 1" hint="#" active={s.h1} onClick={() => (chain().toggleHeading({ level: 1 }).run(), close())} />
              <MenuItem icon={<Heading2 />} label="Heading 2" hint="##" active={s.h2} onClick={() => (chain().toggleHeading({ level: 2 }).run(), close())} />
              <MenuItem icon={<Heading3 />} label="Heading 3" hint="###" active={s.h3} onClick={() => (chain().toggleHeading({ level: 3 }).run(), close())} />
            </>
          )}
        </Menu>
        <Menu label="Lists" trigger={listIcon}>
          {(close) => (
            <>
              <MenuItem icon={<List />} label="Bulleted list" hint="-" active={s.bullet} onClick={() => (chain().toggleBulletList().run(), close())} />
              <MenuItem icon={<ListOrdered />} label="Numbered list" hint="1." active={s.ordered} onClick={() => (chain().toggleOrderedList().run(), close())} />
              <MenuItem icon={<ListChecks />} label="Checklist" hint="[ ]" active={s.task} onClick={() => (chain().toggleTaskList().run(), close())} />
            </>
          )}
        </Menu>

        {s.table ? (
          <Menu label="Table" trigger={<TableIcon />}>
            {(close) => (
              <>
                <MenuItem icon={<Plus />} label="Row below" onClick={() => (chain().addRowAfter().run(), close())} />
                <MenuItem icon={<Plus />} label="Column right" onClick={() => (chain().addColumnAfter().run(), close())} />
                <MenuItem icon={<Minus />} label="Delete row" onClick={() => (chain().deleteRow().run(), close())} />
                <MenuItem icon={<Minus />} label="Delete column" onClick={() => (chain().deleteColumn().run(), close())} />
                <MenuItem icon={<Trash2 />} label="Delete table" onClick={() => (chain().deleteTable().run(), close())} />
              </>
            )}
          </Menu>
        ) : (
          <ToolButton label="Table" onClick={() => chain().insertTable({ rows: 3, cols: 2, withHeaderRow: true }).run()}>
            <TableIcon />
          </ToolButton>
        )}

        <Menu label="Insert" trigger={<Plus />}>
          {(close) => (
            <>
              <MenuItem icon={<Quote />} label="Quote" hint=">" onClick={() => (chain().toggleBlockquote().run(), close())} />
              <MenuItem icon={<SquareCode />} label="Code block" hint="```" onClick={() => (chain().toggleCodeBlock().run(), close())} />
              <MenuItem icon={<Minus />} label="Divider" hint="---" onClick={() => (chain().setHorizontalRule().run(), close())} />
            </>
          )}
        </Menu>

        <Menu label="More" trigger={<MoreHorizontal />}>
          {(close) => (
            <>
              <MenuItem icon={<Undo2 />} label="Undo" hint="⌘Z" onClick={() => (chain().undo().run(), close())} />
              <MenuItem icon={<Redo2 />} label="Redo" hint="⇧⌘Z" onClick={() => (chain().redo().run(), close())} />
              <MenuItem
                icon={<Copy />}
                label="Copy as Markdown"
                onClick={() => {
                  close();
                  navigator.clipboard.writeText(editor.getMarkdown()).then(
                    () => toast.success("Notes copied as Markdown"),
                    () => toast.error("Couldn't copy to the clipboard"),
                  );
                }}
              />
            </>
          )}
        </Menu>

        {onAsk && (
          <>
            <span className="mx-1 h-5 w-px bg-border" />
            <button
              type="button"
              onClick={() => onAsk(selectedText(editor))}
              className="inline-flex h-8 items-center gap-1.5 rounded-xl px-3 text-[13px] font-medium transition-[background-color,transform] duration-150 hover:bg-accent active:scale-[0.97]"
            >
              <Spark className="size-3.5" /> Ask
            </button>
          </>
        )}
      </div>
    </div>
  );
}

// ─── selection menu ─────────────────────────────────────────────────────────────────────────────────────────────

/** The selected text in the notes, or undefined when nothing is selected. */
function selectedText(editor: Editor) {
  const { from, to } = editor.state.selection;
  const text = editor.state.doc.textBetween(from, to, "\n").trim();
  return text || undefined;
}

/** Bold, italic, strike, code and headings for the selected text, and Ask about it. */
function SelectionMenu({ editor, onAsk }: { editor: Editor; onAsk?: (selection?: string) => void }) {
  const s = useEditorState({
    editor,
    selector: ({ editor }) => ({
      bold: editor.isActive("bold"),
      italic: editor.isActive("italic"),
      strike: editor.isActive("strike"),
      code: editor.isActive("code"),
      h2: editor.isActive("heading", { level: 2 }),
    }),
  });
  const chain = () => editor.chain().focus();
  return (
    <BubbleMenu
      editor={editor}
      shouldShow={({ editor, from, to }) => from !== to && !editor.isActive("codeBlock")}
      className="flex items-center gap-0.5 rounded-xl border border-border bg-popover p-0.5 shadow-lg"
    >
      <ToolButton label="Bold" active={s.bold} onClick={() => chain().toggleBold().run()}>
        <Bold />
      </ToolButton>
      <ToolButton label="Italic" active={s.italic} onClick={() => chain().toggleItalic().run()}>
        <Italic />
      </ToolButton>
      <ToolButton label="Strikethrough" active={s.strike} onClick={() => chain().toggleStrike().run()}>
        <Strikethrough />
      </ToolButton>
      <ToolButton label="Code" active={s.code} onClick={() => chain().toggleCode().run()}>
        <Code />
      </ToolButton>
      <span className="mx-0.5 h-5 w-px bg-border" />
      <ToolButton label="Heading" active={s.h2} onClick={() => chain().toggleHeading({ level: 2 }).run()}>
        <Heading2 />
      </ToolButton>
      {onAsk && (
        <>
          <span className="mx-0.5 h-5 w-px bg-border" />
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onAsk(selectedText(editor))}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium transition-[background-color,transform] duration-150 hover:bg-accent active:scale-[0.97]"
          >
            <Spark className="size-3.5" /> Ask
          </button>
        </>
      )}
    </BubbleMenu>
  );
}

// ─── outline ────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * The document's headings as short marks in the left margin; hovering shows them as a list to jump to. Only shown
 * once there are a few headings, and only where the margin is wide enough.
 */
function Outline({ editor }: { editor: Editor }) {
  const headings = useEditorState({
    editor,
    selector: ({ editor }) => {
      const list: { level: number; text: string; pos: number }[] = [];
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === "heading") list.push({ level: node.attrs.level as number, text: node.textContent, pos });
        return node.type.name !== "heading";
      });
      return list;
    },
    equalityFn: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  });
  if (!headings || headings.length < 2) return null;

  const jump = (pos: number) => {
    editor.chain().focus().setTextSelection(pos + 1).run();
    const dom = editor.view.nodeDOM(pos);
    if (dom instanceof HTMLElement) dom.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <nav aria-label="Outline" className="group/outline absolute top-14 -left-8 z-10 max-sm:hidden">
      <div className="flex flex-col gap-[7px] py-1">
        {headings.map((h, i) => (
          <span
            key={i}
            className={cn("block h-[1.5px] rounded-full bg-muted-foreground/40", h.level === 1 ? "w-4" : h.level === 2 ? "w-3" : "w-2")}
          />
        ))}
      </div>
      <div className="pointer-events-none absolute top-0 left-0 w-60 translate-x-1 rounded-xl border border-border bg-popover p-1 opacity-0 shadow-lg transition-[opacity,transform] duration-150 group-hover/outline:pointer-events-auto group-hover/outline:translate-x-0 group-hover/outline:opacity-100 group-focus-within/outline:pointer-events-auto group-focus-within/outline:opacity-100">
        {headings.map((h, i) => (
          <button
            key={i}
            type="button"
            onClick={() => jump(h.pos)}
            className={cn(
              "block w-full truncate rounded-md py-1 pr-2 text-left text-[13px] hover:bg-accent",
              h.level === 1 ? "pl-2 font-medium" : h.level === 2 ? "pl-4" : "pl-6 text-muted-foreground",
            )}
          >
            {h.text || "Untitled"}
          </button>
        ))}
      </div>
    </nav>
  );
}
