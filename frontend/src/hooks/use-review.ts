"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { reviewApi } from "@/lib/api";

export function useReviewStats() {
  return useQuery({ queryKey: ["review", "stats"], queryFn: reviewApi.stats, refetchInterval: 60_000 });
}

/** Today's cards. Fetched once per review session, so the order doesn't shift while reviewing. */
export function useDueCards(enabled = true) {
  return useQuery({ queryKey: ["review", "due"], queryFn: () => reviewApi.due(), enabled, staleTime: Infinity });
}

export function useGradeCard() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: number; grade: "again" | "good" | "easy" }) => reviewApi.grade(v.id, v.grade),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["review", "stats"] }),
  });
}
