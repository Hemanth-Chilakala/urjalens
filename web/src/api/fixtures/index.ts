import type * as T from "../types";
import * as C from "./captured";
/* Development fixtures (VITE_USE_FIXTURES=1). The static responses in
 * ./captured.ts are the real API's answers at the frozen demo clock
 * (DEMO_AT 2026-11-28 20:05 IST); this file adds the stateful parts: action
 * states per root cause, custom scheduler solves, plan approval and a small
 * bot. Values are simulated or modelled, as their provenance says. */
const DAY = C.overview.date;
const NOW = C.health.clock.at;
export const ts = (h: number, d = DAY) =>
  `${d}T${String(Math.floor(h)).padStart(2, "0")}:${String(Math.round((h % 1) * 60)).padStart(2, "0")}:00+05:30`;
const hhmm = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(iso));
const inr = (v: number) => new Intl.NumberFormat("en-IN").format(Math.round(v));
const hash = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(16).padStart(8, "0");
};
class FixtureError extends Error {}

/* ---------- Actions: one state per root cause, per session ---------- */
type State = Pick<T.Finding, "status" | "assignee">;
const states = new Map<string, Map<string, State>>();
const stateFor = (session: string) => {
  let m = states.get(session);
  if (!m) states.set(session, (m = new Map()));
  return m;
};
function withState(list: T.Finding[], session: string) {
  const m = stateFor(session);
  return list.map((f) => ({ ...f, ...(m.get(f.root_cause) ?? {}) }));
}
function totals(list: T.Finding[]): T.ActionTotals {
  const open = list.filter((f) => f.status === "open" || f.status === "assigned");
  const sum = (rows: T.Finding[]) => rows.reduce((s, f) => s + f.rs_per_month, 0);
  const opp = open.filter((f) => f.kind !== "risk" && f.rs_per_month > 0);
  const risk = open.filter((f) => f.kind === "risk");
  const question = open.filter((f) => f.kind === "question");
  const info = open.filter((f) => f.kind !== "risk" && f.kind !== "question" && f.rs_per_month <= 0);
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  return {
    ...C.actions24h.totals,
    open_rs_per_month: sum(opp),
    risk_rs_per_month: sum(risk),
    done_rs_per_month: sum(list.filter((f) => f.status === "done" && f.kind !== "risk")),
    open_root_causes: opp.length,
    opportunity_root_causes: opp.length,
    risk_root_causes: risk.length,
    information_items: info.length,
    questions: question.length,
    to_confirm_rs: question.reduce((s, f) => s + (f.to_confirm_rs ?? 0), 0),
    open_cards: open.length,
    text: `${plural(opp.length, "opportunity root cause")}, ${plural(risk.length, "risk")}, ${plural(info.length, "Rs 0 information item")}${question.length ? `, ${plural(question.length, "question")} to confirm` : ""}`,
    count_by_severity: {
      critical: open.filter((f) => f.severity === "critical").length,
      warning: open.filter((f) => f.severity === "warning").length,
      info: open.filter((f) => f.severity === "info").length,
    },
  };
}
function actions(session: string, window = "24h", status?: string): T.Actions {
  const base = window === "30d" || window === "7d" ? C.actions30d : C.actions24h;
  const all = withState(base.actions, session);
  const wanted = status ? status.split(",") : null;
  return {
    ...base,
    window,
    actions: wanted ? all.filter((f) => wanted.includes(f.status)) : all,
    totals: totals(all),
  };
}
function overview(session: string): T.Overview {
  const all = withState(C.actions24h.actions, session);
  const top = withState(C.overview.actions, session);
  return { ...C.overview, actions: top, action_totals: totals(all) };
}

/* ---------- Scheduler: default plan, custom solves, approval ---------- */
const plans = new Map<string, T.Schedule>();
const approvals = new Map<string, string>();
const DEFAULT = C.schedule;
if (DEFAULT.plan_id) plans.set(DEFAULT.plan_id, DEFAULT);
const matched = (n: number) =>
  C.sensitivity.rows?.find((r) => r.group === "heats_matched" && r.n_heats === n);
function furnace(starts: string[], at: string, profile: number[], slot: number) {
  const t = new Date(at).getTime();
  for (const s of starts) {
    const k = Math.floor((t - new Date(s).getTime()) / (slot * 60000));
    if (k >= 0 && k < profile.length) return profile[k];
  }
  return 0;
}
function solve(p: T.OptimiseRequest): T.Schedule {
  const d = DEFAULT;
  const n = p.n_heats ?? d.inputs.n_heats;
  const peak = p.peak_multiplier ?? 1.25;
  const inputs: T.ScheduleInputs = {
    ...d.inputs,
    n_heats: n,
    buffer_max: p.buffer_max ?? d.inputs.buffer_max,
    mould_stock0: p.mould_stock0 ?? d.inputs.mould_stock0,
    contract_demand_kva: p.contract_demand_kva ?? d.inputs.contract_demand_kva,
    contract_demand_kw:
      (p.contract_demand_kva ?? d.inputs.contract_demand_kva) * d.inputs.power_factor,
    solar_kwp: p.solar_kwp ?? d.inputs.solar_kwp,
    ...(p.n_heats != null
      ? {
          mould_supply: "matched_to_heat_count" as const,
          mould_sets_per_hour: n / 16,
          mould_rate_per_hour: n / 16,
          mould_basis: `Mould supply matched to the heat count: ${n} sets over 16 h = ${(n / 16).toFixed(3).replace(/0+$/, "")} sets/h.`,
        }
      : {}),
  };
  const shiftMin = 960;
  const cycle = d.heat_cycle.minutes;
  const demandOk = inputs.contract_demand_kw >= (d.heat_cycle.melt_kw ?? 0) + 330;
  if (n * cycle > shiftMin || !demandOk || n > d.result.starts.length) {
    const reason = demandOk
      ? `${n} heats x ${cycle} min = ${n * cycle} min of furnace time exceeds the ${shiftMin}-minute shift on 1 supply`
      : `Melt ${d.heat_cycle.melt_kw} kW plus base load exceeds ${inr(inputs.contract_demand_kw)} kW (contract demand x PF ${d.inputs.power_factor})`;
    return {
      ...d,
      plan_id: null,
      custom: true,
      inputs,
      explanation: null,
      infeasible: {
        status: "infeasible",
        n_heats: n,
        heat_minutes: cycle,
        shift_minutes: shiftMin,
        reason,
        mould_basis: inputs.mould_basis,
      },
      result: {
        ...d.result,
        status: "infeasible",
        starts: [],
        power_supply: [],
        cost_rs: null,
        saving_rs: null,
        heats_moved_out_of_peak: null,
        binding_constraints: [],
      },
      optimised_slots: [],
      annual_saving_rs: null,
    };
  }
  const starts = d.result.starts.slice(0, n);
  const baseline = d.result.baseline_starts.slice(0, n);
  const row = p.n_heats != null ? matched(n) : undefined;
  const kwh = row?.peak_kwh_moved ?? d.explanation?.peak_kwh_moved ?? 0;
  const saving = kwh * 7.5 * (peak - 1);
  const moved = row?.heats_moved_out_of_peak ?? d.result.heats_moved_out_of_peak ?? 0;
  const explanation: T.ScheduleExplanation = {
    ...d.explanation!,
    heats_moved_out_of_peak: moved,
    peak_kwh_moved: kwh,
    heat_equivalents_moved: kwh / 922.5,
    terms: [
      {
        band: "peak",
        kwh_moved_out: kwh,
        multiplier: peak,
        rs: saving,
        text: `${inr(kwh)} kWh out of peak x Rs 7.50 x +${(peak - 1).toFixed(2)} = Rs ${inr(saving)}`,
      },
    ],
    band_terms_rs: saving,
    saving_rs: saving,
    napkin: `${moved} heat start(s) moved out of peak; ${kwh.toFixed(1)} kWh of furnace energy leaves the peak band = ${(kwh / 922.5).toFixed(2)} heats x 922.5 kWh/heat x Rs 7.50 x ${(peak - 1).toFixed(2)} = Rs ${inr(saving)}/day`,
  };
  const profile = d.heat_cycle.profile_kw;
  const slot = d.inputs.slot_minutes;
  const slots = (arr: string[]) =>
    arr.map((s) => ({
      start: s,
      end: new Date(new Date(s).getTime() + cycle * 60000).toISOString(),
      band: "normal",
      ps: 0,
    }));
  const id = hash(JSON.stringify({ inputs, peak, starts })) + hash(starts.join());
  const plan: T.Schedule = {
    ...d,
    plan_id: id,
    input_key: hash(JSON.stringify(inputs)),
    custom: true,
    inputs,
    explanation,
    infeasible: null,
    result: {
      ...d.result,
      starts,
      baseline_starts: baseline,
      saving_rs: saving,
      heats_moved_out_of_peak: moved,
      power_supply: starts.map(() => 0),
    },
    baseline_slots: slots(baseline),
    optimised_slots: slots(starts),
    load: d.load.map((r) => {
      const h = new Date(r.ts).getUTCHours() + 5.5 + new Date(r.ts).getUTCMinutes() / 60;
      return {
        ...r,
        furnace_baseline_kw: furnace(baseline, r.ts, profile, slot),
        furnace_optimised_kw: furnace(starts, r.ts, profile, slot),
        pv_kw:
          inputs.solar_kwp && h > 6.5 && h < 18
            ? Math.round(inputs.solar_kwp * 0.8 * Math.sin(((h - 6.5) / 11.5) * Math.PI))
            : 0,
      };
    }),
    bands: d.bands.map((b) => (b.band === "peak" ? { ...b, multiplier: peak } : b)),
    annual_saving_rs: saving * 300,
  };
  plans.set(id, plan);
  return plan;
}
const approvedBy = new Map<string, string | null>();
function approvalState(session: string, planId: string): T.ApprovalState {
  const plan = plans.get(planId);
  if (!plan) return { plan_id: planId, approved: false, status: "unknown_plan", reason: "unknown", provenance: "modelled" };
  const key = `${session}|${plan.day}`;
  const current = approvals.get(key);
  const approved = current === planId;
  return {
    plan_id: planId,
    approved,
    status: approved ? "approved" : "not_approved",
    day: plan.day,
    approved_at: approved ? NOW : null,
    approved_by: approved ? (approvedBy.get(key) ?? null) : null,
    other_plan_approved: current && !approved ? current : null,
    provenance: "modelled",
  };
}
function approve(session: string, planId: string, by: string | null = null): T.PlanApproval {
  const plan = plans.get(planId);
  if (!plan) throw new FixtureError("404 Not Found · No such plan for this session.");
  const key = `${session}|${plan.day}`;
  const previous = approvals.get(key);
  approvals.set(key, planId);
  if (previous !== planId) approvedBy.set(key, by);
  return {
    status: previous === planId ? "already_approved" : "approved",
    approved: true,
    plan_id: planId,
    day: plan.day,
    approved_at: NOW,
    approved_by: by,
    replaces: previous && previous !== planId ? previous : null,
    data_revision: C.health.data_revision,
    expires_at: plan.expires_at ?? undefined,
  };
}

/* ---------- Heats ---------- */
function heatDetail(id: string): T.HeatDetail {
  if (id === C.heatH2.heat.heat_id) return C.heatH2;
  const heat = C.heats.heats.find((h) => h.heat_id === id) ?? C.heats.heats[0];
  const t0 = new Date(heat.start).getTime();
  const meltEnd = new Date(heat.melt_end).getTime();
  const end = new Date(heat.end).getTime();
  const trace: T.SeriesPoint[] = [];
  for (let t = t0; t <= end; t += 60000)
    trace.push({
      ts: new Date(t).toISOString(),
      furnace_kw: t === t0 ? 380 : t <= meltEnd ? (heat.peak_kw ?? 1150) - 20 : 170,
    });
  const target = heat.target_sec_kwh_per_t ?? 600;
  const waste = Math.max(0, (heat.kwh ?? 0) - target * (heat.tonnes ?? 0));
  return {
    heat,
    trace,
    phases: [
      { name: "ramp", start: heat.start, end: new Date(t0 + 60000).toISOString() },
      { name: "melt", start: new Date(t0 + 60000).toISOString(), end: heat.melt_end },
      { name: "hold", start: heat.melt_end, end: heat.end },
    ],
    benchmark_sec_kwh_per_t: target,
    melt_benchmark_kwh_per_t: heat.melt_benchmark_kwh_per_t,
    waste_kwh: waste,
    waste_rs: waste * 7.5,
    waste_basis: C.heatH2.waste_basis,
    provenance: "simulated",
  };
}

/* ---------- Carbon and solar ---------- */
export function passport(product?: string, period = "last_30d"): T.CarbonPassport {
  const p = product === "grey_fitting" ? C.carbonGrey : C.carbonSg;
  if (period === "last_30d") return p;
  return { ...p, period, period_label: `${period} period (fixture shows the last 30 full days)` };
}
function renewables(kwp?: number): T.Renewables {
  const r = C.renewables;
  if (kwp == null) return r;
  const row = r.solar.rows.reduce((a, b) => (Math.abs(b.kwp - kwp) < Math.abs(a.kwp - kwp) ? b : a));
  return {
    ...r,
    selected: { ...row, label: row.kwp === r.solar.roof_limit_kwp ? r.selected.label : undefined },
  };
}

/* ---------- WhatsApp simulator ---------- */
const conversations = new Map<string, T.BotMessage[]>();
const previews = new Map<string, number>();
type Reply = Pick<T.BotMessage, "text" | "buttons">;
function planReply(plan: T.Schedule): Reply {
  const s = plan.result.starts.map(hhmm);
  return {
    text: [
      `*${plan.next_production_day}*`,
      `Heat starts (${s.length}): ${s.join(" ")}`,
      `Heats moved out of peak: ${plan.result.heats_moved_out_of_peak ?? 0}`,
      `Potential saving: ₹${inr(plan.result.saving_rs ?? 0)}/day`,
      plan.custom ? "Custom plan sent from the Scheduler" : "Default next-day plan",
      "Model estimate",
    ].join("\n"),
    buttons: [
      { id: `approve:${plan.plan_id}`, title: "Approve" },
      { id: "change", title: "Change" },
    ],
  };
}
function botReply(session: string, input: string): Reply {
  if (input.startsWith("plan:")) {
    const plan = plans.get(input.slice(5));
    return plan
      ? planReply(plan)
      : { text: "This plan has expired or changed. Type plan to see and approve the latest one." };
  }
  if (input.startsWith("approve:")) {
    const plan = plans.get(input.slice(8));
    if (!plan)
      return { text: "This plan has expired or changed. Type plan to see and approve the latest one." };
    // The bot approves as the phone, which is the session id (as on the server).
    approve(session, plan.plan_id!, session);
    return { text: `Plan for ${plan.day_label} approved. Keep moulds ready for these starts.` };
  }
  if (/^(plan|next|tomorrow)/i.test(input)) return planReply(DEFAULT);
  const log = input.match(/^(?:log heat\s+)?h\s*(\d+)\s+(sg|fg)\s*(\d{3,4})$/i);
  if (log) {
    const n = (previews.get(session) ?? 0) + 1;
    previews.set(session, n);
    return {
      text: `*Heat ${log[1]} matched (preview)* · ${log[2].toUpperCase() === "SG" ? "SG500-7" : "FG260"} · ${(Number(log[3]) / 1000).toFixed(2)} t\n906 kWh · 625 kWh/t\nHold: 18 min\nDemo preview only: not written to the shared plant log.\nDemo · simulated data`,
      buttons: [
        { id: "log", title: "Log a heat" },
        { id: "menu", title: "Menu" },
      ],
    };
  }
  if (/brief/i.test(input))
    return {
      text: "*Daily brief*\nLast production day · Fri 27 Nov\nFurnace: 612 kWh/t liquid (grade targets FG 600, SG 625)\nPlant: 1,396 kWh/t good\nSavings estimated on demo data (M&V), 26 usable days: ₹2,89,476\nDemo · simulated data",
      buttons: [
        { id: "plan", title: "Next day plan" },
        { id: "actions", title: "Actions" },
      ],
    };
  return {
    text: "Send *brief*, *plan*, or log a heat like *H 7 SG 1450* (heat number, grade, kg tapped).",
    buttons: [
      { id: "brief", title: "Daily brief" },
      { id: "plan", title: "Next day plan" },
    ],
  };
}

export async function fixtureRequest(
  path: string,
  body: unknown,
  session: string,
): Promise<unknown> {
  await new Promise((resolve) => setTimeout(resolve, 150));
  const [route, search = ""] = path.split("?");
  const q = new URLSearchParams(search);
  if (route === "/health") return C.health;
  if (route === "/plant") return C.plant;
  if (route === "/overview") return overview(session);
  if (route === "/heats") return C.heats;
  if (route.startsWith("/heats/")) return heatDetail(decodeURIComponent(route.split("/")[2]));
  if (route === "/actions")
    return actions(session, q.get("window") ?? "24h", q.get("status") ?? undefined);
  if (route.startsWith("/actions/")) {
    const id = decodeURIComponent(route.split("/")[2]);
    const f = C.actions30d.actions.find((a) => a.id === id || a.group_ids?.includes(id));
    if (!f) throw new FixtureError("404 Not Found · unknown finding");
    const u = body as T.ActionUpdate;
    stateFor(session).set(f.root_cause, { status: u.status, assignee: u.assignee ?? null });
    return { ...f, ...u };
  }
  if (route === "/schedule/tomorrow") return DEFAULT;
  if (route === "/schedule/optimise") return solve(body as T.OptimiseRequest);
  if (route === "/schedule/sensitivity") return C.sensitivity;
  if (route === "/schedule/approve") return approve(session, (body as { plan_id: string }).plan_id);
  if (route === "/schedule/approval") return approvalState(session, q.get("plan_id") ?? "");
  if (route === "/mv") return C.mv;
  if (route === "/carbon/products") return C.products;
  if (route === "/carbon/passport")
    return passport(q.get("product") ?? undefined, q.get("period") ?? undefined);
  if (route === "/renewables") return C.renewables;
  if (route === "/renewables/plan") return renewables((body as { kwp?: number }).kwp);
  if (route === "/impact") return C.impact;
  if (route === "/validation") return C.validation;
  if (route === "/timeseries") {
    const start = new Date(q.get("start") ?? ts(0)).getTime();
    const end = new Date(q.get("end") ?? ts(23.75)).getTime();
    const channel = q.get("channels") ?? "incomer_kw";
    return {
      resolution: "15min",
      columns: [channel],
      points: Array.from(
        { length: Math.min(96, Math.max(2, Math.floor((end - start) / 900000))) },
        (_, i) => ({
          ts: new Date(start + i * 900000).toISOString(),
          [channel]:
            channel === "compressor" ? 25 : channel === "cooling" ? 24 : 320 + Math.sin(i) * 30,
        }),
      ),
      provenance: "simulated",
    } satisfies T.Timeseries;
  }
  if (route === "/whatsapp/messages")
    return { messages: conversations.get(q.get("phone") ?? session) ?? [] } satisfies T.Messages;
  if (route === "/whatsapp/simulate") {
    const b = body as T.SimulateRequest;
    const input = (b.button_id ?? b.text ?? "help").trim();
    const lang = b.lang ?? "en";
    const reply: T.BotMessage = {
      id: `reply-${Date.now()}`,
      direction: "out",
      ts: NOW,
      lang,
      ...botReply(session, input),
    };
    const shown = input.startsWith("plan:")
      ? "Send this plan"
      : input.startsWith("approve:")
        ? "Approve"
        : input;
    conversations.set(b.phone, [
      ...(conversations.get(b.phone) ?? []),
      { id: `in-${Date.now()}`, direction: "in", ts: NOW, lang, text: shown },
      reply,
    ]);
    return { replies: [reply], lang } satisfies T.SimulateResponse;
  }
  if (route === "/demo/reset") {
    states.delete(session);
    previews.delete(session);
    conversations.delete(session);
    return { status: "ok", session } satisfies T.DemoResetResponse;
  }
  if (route === "/ingest") throw new FixtureError("403 Forbidden · Ingest is disabled on the public demo");
  throw new FixtureError(`No development fixture for ${path}`);
}
