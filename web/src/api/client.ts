import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type * as T from "./types";
export const fixtureMode = import.meta.env.VITE_USE_FIXTURES === "1";
const SESSION_KEY = "urjalens-demo-session";
let session: string | null = null;
/** D10: per-browser demo session `demo-<12 hex>`, kept in localStorage.
 * The API scopes action states, bot memory and messages to it; the
 * WhatsApp simulator uses it as its phone. */
export function sessionId(): string {
  if (session) return session;
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(SESSION_KEY);
  } catch {
    // Storage unavailable (private mode): fall back to a per-tab id.
  }
  if (stored && /^demo-[0-9a-f]{12}$/.test(stored)) return (session = stored);
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  session = `demo-${[...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
  try {
    localStorage.setItem(SESSION_KEY, session);
  } catch {
    // Keep the in-memory id.
  }
  return session;
}
export async function request<T>(
  path: string,
  body?: unknown,
  headers?: Record<string, string>,
): Promise<T> {
  if (import.meta.env.VITE_USE_FIXTURES === "1") {
    const { fixtureRequest } = await import("./fixtures");
    return (await fixtureRequest(path, body, sessionId())) as T;
  }
  const response = await fetch(`/api${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      "X-Demo-Session": sessionId(),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 400);
    throw new Error(
      `${response.status} ${response.statusText}${detail ? ` · ${detail}` : ""}`,
    );
  }
  if (!response.headers.get("content-type")?.includes("application/json"))
    throw new Error(
      "The API returned an unexpected response. Check that the backend is running on port 8000.",
    );
  return response.json() as Promise<T>;
}
export const DEFAULT_PRODUCT = "sg_fitting";
export const qs = (p: Record<string, string | undefined>) => {
  const q = new URLSearchParams();
  Object.entries(p).forEach(([k, v]) => {
    if (v) q.set(k, v);
  });
  return q.size ? `?${q}` : "";
};
export const api = {
  health: () => request<T.Health>("/health"),
  plant: () => request<T.Plant>("/plant"),
  overview: () => request<T.Overview>("/overview"),
  timeseries: (p: {
    channels: string;
    start: string;
    end: string;
    res?: string;
  }) => request<T.Timeseries>(`/timeseries${qs(p)}`),
  heats: (p: { start?: string; end?: string } = {}) =>
    request<T.Heats>(`/heats${qs(p)}`),
  heat: (id: string) =>
    request<T.HeatDetail>(`/heats/${encodeURIComponent(id)}`),
  actions: (p: { status?: string; window?: string } = {}) =>
    request<T.Actions>(`/actions${qs(p)}`),
  updateAction: (id: string, p: T.ActionUpdate) =>
    request<T.Finding>(`/actions/${encodeURIComponent(id)}`, p),
  schedule: () => request<T.Schedule>("/schedule/tomorrow"),
  optimise: (p: T.OptimiseRequest) =>
    request<T.Schedule>("/schedule/optimise", p),
  mv: () => request<T.MV>("/mv"),
  carbon: (period = "last_30d", product = DEFAULT_PRODUCT) =>
    request<T.CarbonPassport>(`/carbon/passport${qs({ product, period })}`),
  carbonProducts: () => request<T.CarbonProduct[]>("/carbon/products"),
  renewables: () => request<T.Renewables>("/renewables"),
  renewablePlan: (p: { kwp?: number; solar_share?: number }) =>
    request<T.Renewables>("/renewables/plan", p),
  impact: () => request<T.Impact>("/impact"),
  validation: () => request<T.Validation>("/validation"),
  messages: (phone: string) =>
    request<T.Messages>(`/whatsapp/messages${qs({ phone })}`),
  simulate: (p: T.SimulateRequest) =>
    request<T.SimulateResponse>("/whatsapp/simulate", p),
  reset: () => request<T.DemoResetResponse>("/demo/reset"),
  ingest: (body: T.IngestRequest, apiKey: string) =>
    request<T.IngestResponse>("/ingest", body, { "X-Api-Key": apiKey }),
};
export const useHealth = () =>
  useQuery({ queryKey: ["health"], queryFn: api.health });
export const usePlant = () =>
  useQuery({ queryKey: ["plant"], queryFn: api.plant });
export const useOverview = () =>
  useQuery({
    queryKey: ["overview"],
    queryFn: api.overview,
    refetchInterval: 60000,
  });
export const useTimeseries = (p: {
  channels: string;
  start: string;
  end: string;
  res?: string;
}) =>
  useQuery({ queryKey: ["timeseries", p], queryFn: () => api.timeseries(p) });
export const useHeats = () =>
  useQuery({ queryKey: ["heats"], queryFn: () => api.heats() });
export const useHeat = (id: string) =>
  useQuery({ queryKey: ["heat", id], queryFn: () => api.heat(id) });
export const useActions = (p: { status?: string; window?: string } = {}) =>
  useQuery({ queryKey: ["actions", p], queryFn: () => api.actions(p) });
export const useSchedule = () =>
  useQuery({ queryKey: ["schedule"], queryFn: api.schedule });
export const useMV = () => useQuery({ queryKey: ["mv"], queryFn: api.mv });
export const useCarbon = (period: string, product: string) =>
  useQuery({
    queryKey: ["carbon", period, product],
    queryFn: () => api.carbon(period, product),
  });
export const useCarbonProducts = () =>
  useQuery({
    queryKey: ["carbon-products"],
    queryFn: api.carbonProducts,
    retry: false,
  });
export const useRenewables = () =>
  useQuery({ queryKey: ["renewables"], queryFn: api.renewables });
export const useImpact = () =>
  useQuery({ queryKey: ["impact"], queryFn: api.impact });
export const useValidation = () =>
  useQuery({ queryKey: ["validation"], queryFn: api.validation });
export const useMessages = (phone: string) =>
  useQuery({
    queryKey: ["messages", phone],
    queryFn: () => api.messages(phone),
    refetchInterval: 15000,
  });
export const useOptimise = () => useMutation({ mutationFn: api.optimise });
export const useRenewablePlan = () =>
  useMutation({ mutationFn: api.renewablePlan });
export const useIngest = (apiKey: string) =>
  useMutation({
    mutationFn: (body: T.IngestRequest) => api.ingest(body, apiKey),
  });
export function useDemoReset() {
  const c = useQueryClient();
  return useMutation({ mutationFn: api.reset, onSuccess: () => c.clear() });
}
export function useSimulate() {
  const c = useQueryClient();
  return useMutation({
    mutationFn: api.simulate,
    onSuccess: () => {
      void c.invalidateQueries({ queryKey: ["messages"] });
      void c.invalidateQueries({ queryKey: ["actions"] });
    },
  });
}
export function useUpdateAction() {
  const c = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...p }: T.ActionUpdate & { id: string }) =>
      api.updateAction(id, p),
    onMutate: async (p) => {
      await Promise.all([
        c.cancelQueries({ queryKey: ["actions"] }),
        c.cancelQueries({ queryKey: ["overview"] }),
      ]);
      const previousActions = c.getQueriesData<T.Actions>({
        queryKey: ["actions"],
      });
      const previousOverview = c.getQueryData<T.Overview>(["overview"]);
      // A POST on any group member updates the whole root-cause group (D4).
      const { id, ...update } = p;
      const hit = (a: T.Finding) => a.id === id || !!a.group_ids?.includes(id);
      c.setQueriesData<T.Actions>(
        { queryKey: ["actions"] },
        (old) =>
          old && {
            ...old,
            actions: old.actions.map((a) =>
              hit(a) ? { ...a, ...update } : a,
            ),
          },
      );
      c.setQueryData<T.Overview>(
        ["overview"],
        (old) =>
          old && {
            ...old,
            actions: old.actions.map((a) =>
              hit(a) ? { ...a, ...update } : a,
            ),
          },
      );
      return { previousActions, previousOverview };
    },
    onError: (_e, _p, context) => {
      context?.previousActions.forEach(([key, data]) =>
        c.setQueryData(key, data),
      );
      if (context?.previousOverview)
        c.setQueryData(["overview"], context.previousOverview);
    },
    onSettled: () => {
      void c.invalidateQueries({ queryKey: ["actions"] });
      void c.invalidateQueries({ queryKey: ["overview"] });
    },
  });
}
