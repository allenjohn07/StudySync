"use client";

import { useQuery } from "@tanstack/react-query";
import { statusApi } from "@/lib/api";

/** Is the summary model running and installed? Checked now and then, for the sidebar's status line. */
export function useAppStatus() {
  return useQuery({ queryKey: ["status"], queryFn: statusApi.get, refetchInterval: 30_000, retry: false });
}
