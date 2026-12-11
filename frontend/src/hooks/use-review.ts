"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { reviewApi } from "@/lib/api";

export function useReviewStats() {
  return useQuery({ queryKey: ["review", "stats"], queryFn: reviewApi.stats, refetchInterval: 60_000 });
}

/**
 * Today's cards. Fetched fresh each time Review opens, then not again while reviewing, so the order doesn't shift
 * (and cards graded a moment ago don't come back).
 */
export function useDueCards(enabled = true) {
  return useQuery({
    queryKey: ["review", "due"],
    queryFn: () => reviewApi.due(),
    enabled,
    staleTime: Infinity,
    refetchOnMount: "always",
  });
}

export function useGradeCard() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: number; grade: "again" | "good" | "easy" }) => reviewApi.grade(v.id, v.grade),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["review", "stats"] }),
  });
}
