"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { documentsApi, lessonsApi, resourcesApi } from "@/lib/api";

/** Where a study set comes from. */
export type StudySource = { kind: "lesson"; id: number } | { kind: "document"; id: number };

const studyKey = (source: StudySource) => ["study", source.kind, source.id] as const;

export function useStudySet(source: StudySource, enabled = true) {
  return useQuery({
    queryKey: studyKey(source),
    queryFn: () => (source.kind === "lesson" ? lessonsApi.study(source.id) : documentsApi.study(source.id)),
    enabled,
  });
}

export function useMakeStudySet(source: StudySource) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => (source.kind === "lesson" ? lessonsApi.makeStudy(source.id) : documentsApi.makeStudy(source.id)),
    onSuccess: (set) => {
      queryClient.setQueryData(studyKey(source), set);
      return Promise.all([
        queryClient.invalidateQueries({ queryKey: [source.kind === "lesson" ? "lessons" : "documents"] }),
        queryClient.invalidateQueries({ queryKey: ["review"] }),
      ]);
    },
  });
}

/** Online reading for a topic. Only runs once `enabled` (the student asked), then stays cached. */
export function useTopicResources(topic: string, enabled: boolean) {
  return useQuery({
    queryKey: ["resources", topic.toLowerCase()],
    queryFn: () => resourcesApi.find(topic),
    enabled,
    staleTime: Infinity,
    retry: false,
  });
}
