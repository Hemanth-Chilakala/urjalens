import { useMutation, useQuery } from "@tanstack/react-query";
import { request } from "../api/client";
import type { DispatchPresets, DispatchRequest, DispatchResult } from "./model";

/** Presets are static per server: fetched once, only when the experiment is opened. */
export const useDispatchPresets = (enabled: boolean) =>
  useQuery({
    queryKey: ["schedule-dispatch-presets"],
    queryFn: () => request<DispatchPresets>("/schedule/dispatch/presets"),
    staleTime: Infinity,
    retry: 1,
    enabled,
  });

/** Several MILP solves on the server: run on an explicit click, never on every edit. */
export const useDispatchRun = () =>
  useMutation({
    mutationFn: (body: DispatchRequest) =>
      request<DispatchResult>("/schedule/dispatch", body),
  });
