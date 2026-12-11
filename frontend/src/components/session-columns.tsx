"use client";

import { useEffect, useState, useSyncExternalStore, type RefObject } from "react";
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

// Phones: the same panels, stacked and scrolling with the page (the library's sizes and inner scrolling are
// overridden, the handle is hidden). The tree is identical at every width, so crossing the breakpoint never
// remounts the columns (which would drop a summary being edited or an Ask conversation).
// (A Panel's className lands on its inner element; its size is set inline on the wrapper, the group's child.)
const STACKED_GROUP = "max-lg:h-auto! max-lg:flex-col! max-lg:overflow-visible! max-lg:*:flex-none! max-lg:*:max-h-none!";
const STACKED_PANEL = "max-lg:max-h-none! max-lg:overflow-visible!";

/**
 * The session page's two columns: recording and transcript on the left, summary and the rest on the right. On wide
 * screens they sit side by side with a handle to resize them (the widths are remembered), and the recording column
 * can collapse so the summary gets the whole width; it comes back by itself while recording. On phones they stack.
 */
export function SessionColumns({
  left,
  right,
  recording,
  recorderRef,
  onRecorderCollapsedChange,
}: {
  left: React.ReactNode;
  right: React.ReactNode;
  recording: boolean;
  recorderRef: RefObject<PanelImperativeHandle | null>;
  onRecorderCollapsedChange: (collapsed: boolean) => void;
}) {
  const wide = useWide();
  const [collapsed, setCollapsed] = useState(false);
  const { defaultLayout, onLayoutChanged } = useDefaultLayout({ id: "studysync-session-columns", panelIds: ["recorder", "summary"] });

  // a recording (or one already running when this appears) needs its transcript in view
  useEffect(() => {
    if (recording && wide && recorderRef.current?.isCollapsed()) recorderRef.current.expand();
  }, [recording, wide, recorderRef]);

  return (
    <main className="flex min-w-0 flex-1 bg-card max-lg:block max-lg:overflow-y-auto lg:overflow-hidden dark:bg-background">
      <ResizablePanelGroup
        orientation="horizontal"
        disabled={!wide}
        className={STACKED_GROUP}
        defaultLayout={defaultLayout}
        onLayoutChanged={onLayoutChanged}
      >
        <ResizablePanel
          id="recorder"
          panelRef={recorderRef}
          defaultSize="50"
          minSize="28"
          collapsible
          collapsedSize="0"
          className={STACKED_PANEL}
          // folded away: its buttons shouldn't be reachable with Tab either
          inert={wide && collapsed}
          onResize={(size) => {
            const isCollapsed = size.asPercentage < 1;
            if (isCollapsed && recording && wide) recorderRef.current?.expand();
            setCollapsed(isCollapsed);
            onRecorderCollapsedChange(isCollapsed);
          }}
        >
          {left}
        </ResizablePanel>
        <ResizableHandle className="transition-colors data-[separator=active]:bg-foreground/35 data-[separator=hover]:bg-foreground/25 max-lg:hidden" />
        <ResizablePanel id="summary" defaultSize="50" minSize="32" className={STACKED_PANEL}>
          {right}
        </ResizablePanel>
      </ResizablePanelGroup>
    </main>
  );
}
