import { useSyncExternalStore } from "react";
import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { TabClaim } from "./tab";
import type * as T from "./types";
export const fixtureMode = import.meta.env.VITE_USE_FIXTURES === "1";
export const SESSION_HEADER = "X-UrjaLens-Session";

/* ---------- Demo session (server-issued, P3 contract) ----------
 * POST /api/demo/session once per tab; the token travels on every request
 * (reads too, so this session sees its own action states, messages and
 * plans). session_id is the simulator phone. A 401 with session_required or
 * invalid_session (e.g. after a server restart) fetches a new token and the
 * request is retried once. A reload keeps the session; a copied tab, which
 * starts with a copy of this tab's sessionStorage, gets its own (./tab.ts). */
const SESSION_KEY = "urjalens-session";
type Session = Pick<T.DemoSession, "token" | "session_id">;
let stored: Session | null = readStored();
let session: Session | null = null;
let pending: Promise<Session> | null = null;
const tab = new TabClaim();
tab.onLost = () => void ensureSession(session?.token).catch(() => {});
const listeners = new Set<() => void>();
function readStored(): Session | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as Partial<Session>;
    return typeof s.token === "string" && typeof s.session_id === "string"
      ? { token: s.token, session_id: s.session_id }
      : null;
  } catch {
    return null;
  }
}
const renewListeners = new Set<() => void>();
function setSession(s: Session) {
  const changed = session?.session_id !== s.session_id;
  const renewed = changed && session !== null;
  session = s;
  void tab.take(s.session_id);
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(s));
  } catch {
    // Storage unavailable: the in-memory session still works for this tab.
  }
  if (changed) listeners.forEach((l) => l());
  if (renewed) renewListeners.forEach((l) => l());
}
/** This tab's session from before a reload, unless another open tab is using it. */
async function resumeSession(): Promise<Session | null> {
  const s = stored;
  stored = null;
  return s && (await tab.take(s.session_id)) ? s : null;
}
async function issueSession(): Promise<Session> {
  if (fixtureMode) {
    const bytes = new Uint8Array(12);
    crypto.getRandomValues(bytes);
    const id = `demo-${[...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
    return { token: `${id}.fixture`, session_id: id };
  }
  const r = await fetch("/api/demo/session", { method: "POST" });
  if (!r.ok) throw new Error(`${r.status} ${r.statusText} · could not open a demo session`);
  const s = (await r.json()) as T.DemoSession;
  return { token: s.token, session_id: s.session_id };
}
/** The current session, issuing one if needed. Concurrent callers share one
 * request. `stale` names a token the server rejected: it is replaced unless
 * another request already replaced it. */
export function ensureSession(stale?: string): Promise<Session> {
  if (session && session.token !== stale) return Promise.resolve(session);
  pending ??= (stored ? resumeSession().then((s) => s ?? issueSession()) : issueSession())
    .then((s) => {
      setSession(s);
      return s;
    })
    .finally(() => {
      pending = null;
    });
  return pending;
}
export function onSessionChange(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
/** This tab's session id (the simulator phone), or null until issued. */
export function useSessionId(): string | null {
  return useSyncExternalStore(
    onSessionChange,
    () => session?.session_id ?? null,
    () => null,
  );
}
/** A renewed session (the old token was rejected) has new state: refetch
 * everything once. The first issue does not trigger this. */
export function invalidateOnSessionRenewal(client: QueryClient) {
  const listener = () => void client.invalidateQueries();
  renewListeners.add(listener);
  return () => renewListeners.delete(listener);
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: unknown,
  ) {
    super(message);
  }
}
async function call(
  path: string,
  body: unknown,
  headers: Record<string, string> | undefined,
  token: string,
) {
  return fetch(`/api${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      [SESSION_HEADER]: token,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
async function errorBody(response: Response): Promise<unknown> {
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
const sessionErrors = new Set(["session_required", "invalid_session"]);
export async function request<T>(
  path: string,
  body?: unknown,
  headers?: Record<string, string>,
): Promise<T> {
  // Inline env check so the production build drops the fixture chunk.
  if (import.meta.env.VITE_USE_FIXTURES === "1") {
    const s = await ensureSession();
    const { fixtureRequest } = await import("./fixtures");
    return (await fixtureRequest(path, body, s.session_id)) as T;
  }
  let s = await ensureSession();
  let response = await call(path, body, headers, s.token);
  if (response.status === 401) {
    const detail = await errorBody(response);
    const code =
      detail && typeof detail === "object"
        ? (detail as { error?: string }).error
        : undefined;
    if (!code || !sessionErrors.has(code))
      throw new ApiError(`401 ${response.statusText}`, 401, detail);
    s = await ensureSession(s.token);
    response = await call(path, body, headers, s.token);
  }
  if (!response.ok) {
    const detail = await errorBody(response);
    const text =
      typeof detail === "string"
        ? detail
        : ((detail as { detail?: string; message?: string }).message ??
          (detail as { detail?: string }).detail ??
          JSON.stringify(detail));
    throw new ApiError(
      `${response.status} ${response.statusText}${text ? ` · ${String(text).slice(0, 300)}` : ""}`,
      response.status,
      detail,
    );
  }
  if (!response.headers.get("content-type")?.includes("application/json"))
    throw new Error(
      "The API returned an unexpected response. Check that the backend is running.",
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
  sensitivity: () => request<T.Sensitivity>("/schedule/sensitivity"),
  approve: (p: { plan_id: string; approved_by?: string }) =>
    request<T.PlanApproval>("/schedule/approve", p),
  approval: (planId: string) =>
    request<T.ApprovalState>(`/schedule/approval${qs({ plan_id: planId })}`),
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
  reset: () => request<T.DemoResetResponse>("/demo/reset", {}),
  ingest: (body: T.IngestRequest, apiKey: string) =>
    request<T.IngestResponse>("/ingest", body, { "X-Api-Key": apiKey }),
};
export const useHealth = () =>
  useQuery({ queryKey: ["health"], queryFn: api.health, staleTime: 60000 });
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
/** Computed once per snapshot (about 15 s on a cold server); polls while the
 * server reports `pending`, without blocking the rest of the page. */
export const useSensitivity = () =>
  useQuery({
    queryKey: ["schedule-sensitivity"],
    queryFn: api.sensitivity,
    staleTime: Infinity,
    retry: 1,
    refetchInterval: (q) =>
      q.state.data?.status === "pending" ? 5000 : false,
  });
export const useMV = () => useQuery({ queryKey: ["mv"], queryFn: api.mv });
export const useCarbon = (period: string, product: string, enabled = true) =>
  useQuery({
    queryKey: ["carbon", period, product],
    queryFn: () => api.carbon(period, product),
    enabled,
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
export const useMessages = (phone: string | null) =>
  useQuery({
    queryKey: ["messages", phone],
    queryFn: () => api.messages(phone!),
    enabled: !!phone,
    refetchInterval: 15000,
  });
export const useOptimise = () => useMutation({ mutationFn: api.optimise });
export function useApprove() {
  const c = useQueryClient();
  return useMutation({
    mutationFn: api.approve,
    onSuccess: () => void c.invalidateQueries({ queryKey: ["approval"] }),
  });
}
/** Approval state of one exact plan in this session (approved here or on the phone). */
export const useApproval = (planId: string | null) =>
  useQuery({
    queryKey: ["approval", planId],
    queryFn: () => api.approval(planId as string),
    enabled: !!planId,
  });
export const useRenewablePlan = () =>
  useMutation({ mutationFn: api.renewablePlan });
export const useIngest = (apiKey: string) =>
  useMutation({
    mutationFn: (body: T.IngestRequest) => api.ingest(body, apiKey),
  });
export function useDemoReset() {
  const c = useQueryClient();
  return useMutation({
    mutationFn: api.reset,
    onSuccess: () => void c.invalidateQueries(),
  });
}
export function useSimulate() {
  const c = useQueryClient();
  return useMutation({
    mutationFn: api.simulate,
    onSuccess: () => {
      void c.invalidateQueries({ queryKey: ["messages"] });
      void c.invalidateQueries({ queryKey: ["actions"] });
      void c.invalidateQueries({ queryKey: ["overview"] });
      // A plan approved on the phone shows on the Scheduler.
      void c.invalidateQueries({ queryKey: ["approval"] });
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
      // A POST on any group member updates the whole root-cause group.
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
