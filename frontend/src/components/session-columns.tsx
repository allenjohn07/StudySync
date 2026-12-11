"use client";

import { useSyncExternalStore, type RefObject } from "react";
import { useDefaultLayout, type PanelImperativeHandle } from "react-resizable-panels";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";

const WIDE = "(min-width: 1024px)";

function useWide() {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia(WIDE);
      query.addEventListener("change", onChange);
      return () => query.removeEventListener("change", onChange);
    },
    () => window.matchMedia(WIDE).matches,
    () => false,
  );
}

/**
 * The session page's two columns: recording and transcript on the left, summary and the rest on the right. On wide
 * screens they sit side by side with a handle to resize them (the widths are remembered), and the recording column
 * can collapse so the summary gets the whole width. On phones they stack.
 */
export function SessionColumns({
  left,
  right,
  recorderRef,
  onRecorderCollapsedChange,
}: {
  left: React.ReactNode;
  right: React.ReactNode;
  recorderRef: RefObject<PanelImperativeHandle | null>;
  onRecorderCollapsedChange: (collapsed: boolean) => void;
}) {
  const wide = useWide();
  const { defaultLayout, onLayoutChanged } = useDefaultLayout({ id: "studysync-session-columns", panelIds: ["recorder", "summary"] });

  if (!wide) {
    return (
      <main className="grid min-w-0 flex-1 auto-rows-max grid-cols-1 overflow-y-auto bg-card dark:bg-background">
        {left}
        {right}
      </main>
    );
  }

  return (
    <main className="flex min-w-0 flex-1 overflow-hidden bg-card dark:bg-background">
      <ResizablePanelGroup orientation="horizontal" defaultLayout={defaultLayout} onLayoutChanged={onLayoutChanged}>
        <ResizablePanel
          id="recorder"
          panelRef={recorderRef}
          defaultSize="50"
          minSize="28"
          collapsible
          collapsedSize="0"
          onResize={(size) => onRecorderCollapsedChange(size.asPercentage < 1)}
        >
          {left}
        </ResizablePanel>
        <ResizableHandle className="transition-colors data-[separator=hover]:bg-foreground/25 data-[separator=active]:bg-foreground/35" />
        <ResizablePanel id="summary" defaultSize="50" minSize="32">
          {right}
        </ResizablePanel>
      </ResizablePanelGroup>
    </main>
  );
}
