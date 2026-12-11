"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { documentsApi } from "@/lib/api";
import type { StudyDocument } from "@/lib/types";

const LIST_KEY = ["documents", "list"] as const;

// Every document; keeps refreshing while one is still being read.
export function useDocuments() {
  return useQuery({
    queryKey: LIST_KEY,
    queryFn: documentsApi.list,
    refetchInterval: (query) => (query.state.data?.some((d) => d.status === "processing") ? 2000 : false),
  });
}

export function useDocument(id: number | null) {
  return useQuery({
    queryKey: ["documents", id],
    queryFn: () => documentsApi.get(id as number),
    enabled: id !== null,
    refetchInterval: (query) => (query.state.data?.status === "processing" ? 2000 : false),
  });
}

export function useUploadDocument() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: documentsApi.upload,
    onSuccess: (doc) => {
      queryClient.setQueryData<StudyDocument[]>(LIST_KEY, (old = []) => [doc, ...old.filter((d) => d.id !== doc.id)]);
      return queryClient.invalidateQueries({ queryKey: LIST_KEY });
    },
  });
}

export function useUpdateDocument() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: number; name?: string; subjectId?: number | null; lessonId?: number | null }) =>
      documentsApi.update(v.id, { name: v.name, subjectId: v.subjectId, lessonId: v.lessonId }),
    onSuccess: (_doc, v) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ["documents", v.id] }),
        queryClient.invalidateQueries({ queryKey: LIST_KEY }),
      ]),
  });
}

export function useResummarizeDocument() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: documentsApi.resummarize,
    onSuccess: (_d, id) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ["documents", id] }),
        queryClient.invalidateQueries({ queryKey: LIST_KEY }),
      ]),
  });
}

export function useDeleteDocument() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: documentsApi.remove,
    onSuccess: (_d, id) => {
      queryClient.removeQueries({ queryKey: ["documents", id] });
      queryClient.setQueryData<StudyDocument[]>(LIST_KEY, (old = []) => old.filter((d) => d.id !== id));
    },
  });
}
