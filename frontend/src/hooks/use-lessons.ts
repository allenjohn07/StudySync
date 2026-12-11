"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { lessonsApi } from "@/lib/api";
import type { Lesson, LessonSummary } from "@/lib/types";

export function useResumeLesson() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: lessonsApi.resume,
    onSuccess: (_data, id) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ["lessons", id] }),
        queryClient.invalidateQueries({ queryKey: LIST_KEY }),
      ]),
  });
}

export function useUpdateLesson() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: number; subjectId?: number | null; title?: string }) =>
      lessonsApi.update(v.id, { subjectId: v.subjectId, title: v.title }),
    onSuccess: (_data, v) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ["lessons", v.id] }),
        queryClient.invalidateQueries({ queryKey: LIST_KEY }),
      ]),
  });
}

export function useUpdateSummary() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: number; summary: LessonSummary }) => lessonsApi.updateSummary(v.id, v.summary),
    onSuccess: (lesson, v) => {
      queryClient.setQueryData(["lessons", v.id], lesson);
      // the sidebar's "Upcoming" list reads due dates straight out of the session list
      return queryClient.invalidateQueries({ queryKey: LIST_KEY });
    },
  });
}

export function useUploadLesson() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: lessonsApi.upload,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: LIST_KEY }),
  });
}

/**
 * The newest notes written per session. A save that finishes after a newer one was sent (a debounced save still in
 * flight when the panel closes and flushes) must not put its older text back into the cache.
 */
export const latestNotes = new Map<number, string>();

export function useSaveNotes() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: number; notes: string }) => {
      latestNotes.set(v.id, v.notes);
      return lessonsApi.saveNotes(v.id, v.notes);
    },
    onSuccess: (_d, v) => {
      if (latestNotes.get(v.id) !== v.notes) return;
      queryClient.setQueryData<Lesson>(["lessons", v.id], (old) => (old ? { ...old, notes: v.notes, notesFormat: "markdown" } : old));
    },
  });
}

export function useCreateLesson() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: lessonsApi.create,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: LIST_KEY }),
  });
}

const LIST_KEY = ["lessons", "list"] as const;

// Sidebar list of past sessions; keeps refreshing while any session is still being worked on.
export function useLessons() {
  return useQuery({
    queryKey: LIST_KEY,
    queryFn: lessonsApi.list,
    refetchInterval: (query) =>
      query.state.data?.some((l) => l.status === "recording" || l.status === "processing") ? 3000 : false,
  });
}

export function useDeleteLesson() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: lessonsApi.remove,
    onSuccess: (_data, id) => {
      queryClient.removeQueries({ queryKey: ["lessons", id] });
      return queryClient.invalidateQueries({ queryKey: LIST_KEY });
    },
  });
}

export function useResummarize() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: lessonsApi.resummarize,
    // Refresh right away so the page shows "Summarizing…" again and polling resumes.
    onSuccess: (_data, id) => queryClient.invalidateQueries({ queryKey: ["lessons", id] }),
  });
}

export function useClearLessons() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: lessonsApi.clear,
    onSuccess: () => {
      queryClient.setQueryData(LIST_KEY, []);
      queryClient.removeQueries({ queryKey: ["lessons"], predicate: (q) => q.queryKey[1] !== "list" });
    },
  });
}

export function useAddChunk() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: number; audio: Blob; seq: number; start: number; final: boolean }) =>
      lessonsApi.addChunk(v.id, v.audio, v.seq, v.start, v.final),
    // Show the text straight from the reply instead of waiting for the next poll.
    onSuccess: (result, v) => {
      if (result.skipped || result.text === null) return;
      queryClient.setQueryData<Lesson>(["lessons", v.id], (old) => {
        if (!old) return old;
        const others = old.segments.filter((s) => s.seq !== result.seq);
        const segments = result.text
          ? [...others, { seq: result.seq, start: result.start, text: result.text }].sort((a, b) => a.seq - b.seq)
          : others;
        return { ...old, segments };
      });
    },
  });
}

export function useFinishLesson() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: lessonsApi.finish,
    // Returning the promise keeps the mutation pending until the fresh status has loaded.
    onSuccess: (_data, id) => queryClient.invalidateQueries({ queryKey: ["lessons", id] }),
  });
}

// Polls while the lesson is being recorded (new transcript lines) or processed (summary).
export function useLesson(id: number | null) {
  return useQuery({
    queryKey: ["lessons", id],
    queryFn: () => lessonsApi.get(id as number),
    enabled: id !== null,
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === "recording" || status === "processing" ? 1000 : false;
    },
  });
}
