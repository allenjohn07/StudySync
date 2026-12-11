"use client";

import { useState } from "react";
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { documentsApi, lessonsApi, resourcesApi, type StudyEvent } from "@/lib/api";
import type { StudySet } from "@/lib/types";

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

/**
 * Writes a new study set. While it's written, `draft` holds the cards made so far and whether the model has moved on
 * to the quiz, so they can be shown at once instead of after the whole set.
 */
export function useMakeStudySet(source: StudySource) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<{ cards: StudySet["flashcards"]; quiz: boolean }>({ cards: [], quiz: false });
  const onEvent = (event: StudyEvent) => {
    if (event.type === "card") setDraft((d) => ({ ...d, cards: [...d.cards, event.card] }));
    else if (event.type === "quiz") setDraft((d) => ({ ...d, quiz: true }));
  };
  const mutation = useMutation({
    mutationKey: studyKey(source),
    // the source is passed in, so a set that finishes after the student moved on is still filed under its own
    mutationFn: (from: StudySource) => {
      setDraft({ cards: [], quiz: false });
      return from.kind === "lesson" ? lessonsApi.makeStudy(from.id, onEvent) : documentsApi.makeStudy(from.id, onEvent);
    },
    onSuccess: (set, from) => {
      queryClient.setQueryData(studyKey(from), set);
      return Promise.all([
        queryClient.invalidateQueries({ queryKey: [from.kind === "lesson" ? "lessons" : "documents"] }),
        queryClient.invalidateQueries({ queryKey: ["review"] }),
      ]);
    },
  });
  // a set still being written after the panel was closed and opened again (its cards so far aren't known here)
  const running = useIsMutating({ mutationKey: studyKey(source) }) > 0;
  return { ...mutation, isPending: mutation.isPending || running, mutate: () => mutation.mutate(source), draft };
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
