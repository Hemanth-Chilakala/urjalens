/**
 * Minute-step simulation of one shift day, run twice under the same
 * conditions: "none" follows the fixed plan, "act" raises advisories and
 * applies only what the simulated supervisor accepted. Both branches share
 * exogenous conditions (mould line, tariff, solar, meters) and keyed random
 * draws per heat, so any difference comes from decisions alone.
 */
import {
  AUX,
  COMPRESSOR,
  FURNACE,
  GRID_EF_KG_PER_KWH,
  HORIZON,
  LATENCY,
  OVERTIME_LIMIT,
  PHASES,
  PLAN,
  SHIFT_END,
  TEMP,
  hhmm,
  rejectPct,
  type ActionRec,
  type Advisory,
  type BranchResult,
  type Disruption,
  type HeatRec,
  type Phase,
  type Scenario,
  type Series,
  type Shared,
  type SimResult,
  type SupervisorResponse,
} from "./model.ts";
import {
  forecastReady,
  inStops,
  lineStops,
  meterOk,
  mouldReadyTimes,
  prefix,
  priceArrays,
  solarKw,
} from "./plant.ts";
import { evaluatePlan, guardrails, planRemaining, type PlanInput } from "./planner.ts";
import { predictHold } from "./predict.ts";
import { clamp, normal, unit } from "./rng.ts";
import {
  SIMULATED_FURNACE,
  THERMAL,
  meltKwAt,
  meltPlan,
  readiness,
  reheatPlan,
  restartKwh,
  type MeltPlan,
} from "./thermal.ts";

export const extraHeats = (d: Disruption[]) =>
  d.reduce((s, e) => s + (e.kind === "urgent_order" ? Math.max(0, Math.round(e.magnitude ?? 1)) : 0), 0);

export function buildShared(sc: Scenario): Shared {
  const { stops, repairMin } = lineStops(sc.seed, sc.disruptions);
  const count = PLAN.heats + extraHeats(sc.disruptions) + 4;
  const { price, mult } = priceArrays(sc.disruptions);
  const solar = new Float64Array(HORIZON);
  for (let m = 0; m < HORIZON; m++) solar[m] = solarKw(m, sc.disruptions);
  return {
    price,
    mult,
    mouldReady: mouldReadyTimes(sc.seed, stops, count),
    lineStops: stops,
    repairMin,
    furnaceMeterOk: meterOk(sc.disruptions, "furnace"),
    incomerMeterOk: meterOk(sc.disruptions, "incomer"),
    solar,
  };
}

/** Physics of heat k, identical in both branches. */
export function heatDraws(seed: number, k: number) {
  const n = (name: string) => normal(unit(seed, name, "a", k), unit(seed, name, "b", k));
  const tonnes = Math.min(FURNACE.crucibleT, FURNACE.tonnesNominal + clamp(n("t") * 0.02, -0.04, 0.04));
  const kwh = tonnes * FURNACE.secMeltKwhPerT * (1 + clamp(n("e") * 0.015, -0.03, 0.03));
  return {
    tonnes,
    /** Melt energy with a fully hot lining, and its minutes. */
    kwh,
    meltMin: meltPlan(kwh).minutes,
    chem: 5 + Math.min(4, Math.floor(unit(seed, "chem", k) * 5)),
    t0: TEMP.meltEnd + clamp(n("temp") * 4, -9, 9),
    dipNoise: clamp(n("dip") * 2.5, -5, 5),
  };
}

const alloc = (): Series => ({
  furnace: new Float64Array(HORIZON),
  compressor: new Float64Array(HORIZON),
  aux: new Float64Array(HORIZON),
  solar: new Float64Array(HORIZON),
  incomer: new Float64Array(HORIZON),
  cost: new Float64Array(HORIZON),
  co2: new Float64Array(HORIZON),
  temp: new Float64Array(HORIZON).fill(NaN),
  phase: new Uint8Array(HORIZON),
  c2On: new Uint8Array(HORIZON),
  leak: new Float64Array(HORIZON),
});

const c1Kw = (demand: number) => {
  const lf = clamp(demand, 0, 1);
  return COMPRESSOR.ratedKw * lf + COMPRESSOR.unloadedKw * (1 - lf);
};

export function runBranch(mode: "none" | "act", sc: Scenario, sh: Shared): BranchResult {
  const act = mode === "act";
  const seed = sc.seed;
  const th = sc.thermal ?? THERMAL.base;
  const believed = sc.forecastThermal ?? th;
  const furnaceState = sc.furnace ?? SIMULATED_FURNACE;
  const dis = [...sc.disruptions].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  const resp = new Map<string, SupervisorResponse>(sc.responses.map((r) => [r.advisoryId, r]));
  const plan: number[] = Array.from({ length: PLAN.heats }, (_, k) => k * PLAN.cadenceMin);
  let target = PLAN.heats;
  const heats: HeatRec[] = [];
  const advisories: Advisory[] = [];
  const actions: ActionRec[] = [];
  const series = alloc();
  const pending: { at: number; run: () => void; done?: boolean }[] = [];
  const schedule = (at: number, run: () => void) => pending.push({ at, run });
  const delayFor = new Map<number, number>();
  const leaks = new Map<string, { at: number; m3: number; isolatedAt: number }>();
  let phase: Phase = "idle";
  let phaseEnd = 0;
  let cur: HeatRec | null = null;
  let temp = NaN;
  let melt: MeltPlan | null = null;
  /** When the furnace was last emptied; it starts the day ready to charge. */
  let lastTapEnd = 0;
  let reheatStep = 0;
  let reheatLeft = 0;
  let unavailableUntil = 0;
  let c2On = false;
  let c2OffAt = Infinity;

  const preCache = new Map<number, Float64Array>();
  const knownPre = (t: number) => {
    const n = dis.filter((d) => d.kind === "tariff" && d.at <= t).length;
    let p = preCache.get(n);
    if (!p) {
      p = prefix(priceArrays(sc.disruptions, t).price);
      preCache.set(n, p);
    }
    return p;
  };
  const forecast = (k: number, t: number) =>
    Math.round(forecastReady(seed, k, sc.disruptions, sh.mouldReady, sh.repairMin, t));
  const completed = () => heats.filter((h) => h.tapEnd >= 0);

  const raise = (
    adv: Advisory,
    onAccept: (r: SupervisorResponse, at: number) => void,
  ) => {
    advisories.push(adv);
    const r = resp.get(adv.id);
    if (!r) return;
    const at = Math.max(r.at, adv.at);
    schedule(at, () => {
      if (r.decision === "accept" || r.decision === "modify" || r.decision === "overtime")
        onAccept(r, at);
      else
        actions.push({
          id: `act-${adv.id}`,
          advisoryId: adv.id,
          kind: adv.kind,
          decision: r.decision,
          respondedAt: at,
          effectFrom: at,
          heatIndex: adv.heatIndex,
          channel: null,
          summary: "Declined: no change made",
        });
    });
  };

  const estimateFree = (t: number) => {
    if (!cur) return t;
    const a50 = forecast(cur.index, t);
    const nom = meltPlan(cur.tonnes * FURNACE.secMeltKwhPerT).minutes;
    switch (phase) {
      case "charging":
      case "waiting":
        return Math.max(phaseEnd + nom + 7, a50) + FURNACE.tapMin;
      case "melting":
        return Math.max(cur.powerOn + nom + 7, t + 7, a50) + FURNACE.tapMin;
      case "holding":
        return Math.max(t + 1, cur.meltEnd + 7, a50) + FURNACE.tapMin;
      case "reheat":
        return phaseEnd + FURNACE.tapMin;
      default:
        return Math.max(t, phaseEnd);
    }
  };

  const doReplan = (ev: Disruption, t: number) => {
    const firstHeat = heats.length;
    const freeAt = Math.round(estimateFree(t));
    const mouldP50 = Array.from({ length: target }, (_, k) => forecast(k, t));
    const input: PlanInput = {
      from: t,
      freeAt,
      prevTapEnd: cur ? freeAt : lastTapEnd,
      thermal: believed,
      mayWait: readiness(furnaceState) === "ready",
      unavailableUntil,
      firstHeat,
      heatCount: target,
      tonnes: FURNACE.tonnesNominal,
      mouldP50,
      pricePre: knownPre(t),
      endLimit: SHIFT_END,
    };
    const current = evaluatePlan({ ...input, endLimit: HORIZON }, plan);
    const proposed = planRemaining(input);
    const done = completed();
    const g = {
      targetHeats: target,
      completedHeats: done.length,
      inProgress: cur !== null,
      inProgressEnd: freeAt,
      tonnes: FURNACE.tonnesNominal,
      dips: {
        ok: done.filter((h) => h.dipReading >= TEMP.qaMin && h.dipReading <= TEMP.qaMax).length,
        total: done.length,
      },
    };
    const overtime = proposed.dropped.length
      ? planRemaining({ ...input, endLimit: OVERTIME_LIMIT })
      : undefined;
    const adv: Advisory = {
      id: `replan-${ev.id}`,
      kind: "replan",
      at: t,
      deadline: t + 15,
      triggerId: ev.id,
      replan: {
        reason: ev.kind,
        current,
        proposed,
        overtime,
        guardrails: guardrails(proposed, g),
        overtimeGuardrails: overtime ? guardrails(overtime, g) : undefined,
        targetHeats: target,
        completedHeats: done.length,
      },
      facts: {
        startHour: ev.startHour ?? 18,
        multiplier: ev.magnitude ?? 1,
        extraHeats: Math.round(ev.magnitude ?? 1),
        until: ev.at + (ev.durationMin ?? 0),
      },
    };
    raise(adv, (r, at) => {
      const chosen = r.decision === "overtime" && overtime ? overtime : proposed;
      for (const h of chosen.heats) if (h.heatIndex >= heats.length) plan[h.heatIndex] = h.start;
      for (const k of chosen.dropped) if (k >= heats.length) plan[k] = Infinity;
      actions.push({
        id: `act-${adv.id}`,
        advisoryId: adv.id,
        kind: "replan",
        decision: r.decision,
        respondedAt: at,
        effectFrom: at,
        channel: "incomer",
        summary:
          `Adopted re-plan for ${chosen.heats.length} heat${chosen.heats.length === 1 ? "" : "s"}` +
          (chosen.dropped.length ? `, ${chosen.dropped.length} not scheduled` : "") +
          (r.decision === "overtime" ? " with approved overtime" : ""),
      });
    });
  };

  const startHeat = (t: number) => {
    const k = heats.length;
    const d = heatDraws(seed, k);
    const mould = sh.mouldReady[k] ?? sh.mouldReady[sh.mouldReady.length - 1];
    const atOnce = meltPlan(d.kwh + restartKwh(t + FURNACE.chargeMin - lastTapEnd, th));
    cur = {
      index: k,
      plannedStart: plan[k],
      decisionAt: t,
      powerOn: -1,
      delay: 0,
      meltMin: atOnce.minutes,
      meltEnd: -1,
      chemMin: d.chem,
      mouldReady: mould,
      tapStart: -1,
      tapEnd: -1,
      holdMin: 0,
      mouldWait: 0,
      waitIfNoDelay: Math.max(0, mould - (t + FURNACE.chargeMin + atOnce.minutes + d.chem)),
      tonnes: d.tonnes,
      tempMeltEnd: d.t0,
      tapTemp: NaN,
      dipReading: NaN,
      reheatKwh: 0,
      emptyMin: 0,
      kwhRestart: 0,
      kwhMelt: 0,
      kwhHold: 0,
      kwhStandby: 0,
      kwh: 0,
      costRs: 0,
      rejectPct: 0,
    };
    heats.push(cur);
    phase = "charging";
    phaseEnd = t + FURNACE.chargeMin;
    if (!act) return;
    let remainingAfter = 0;
    for (let j = k + 1; j < target; j++) if (Number.isFinite(plan[j])) remainingAfter++;
    const pred = predictHold({
      seed,
      heatIndex: k,
      decisionAt: t,
      tonnes: d.tonnes,
      disruptions: sc.disruptions,
      mouldReady: sh.mouldReady,
      repairMin: sh.repairMin,
      pricePre: knownPre(t),
      remainingAfter,
      lastSetP50: forecast(Math.max(k, target - 1), t),
      meterOffline: !sh.furnaceMeterOk[t],
      furnace: furnaceState,
      thermal: believed,
      prevTapEnd: lastTapEnd,
      laterStarts: plan.slice(k + 1, target),
      unavailableUntil,
    });
    cur.prediction = pred;
    if (!pred.advise) return;
    const heatRef = cur;
    raise(
      {
        id: `hold-${k}`,
        kind: "prestart_hold",
        at: t,
        deadline: t + FURNACE.chargeMin,
        heatIndex: k,
        prediction: pred,
        facts: {},
      },
      (r, at) => {
        if (heatRef.powerOn >= 0) return; // too late: already switched on
        if (r.decision === "modify" && (r.minutes == null || !Number.isFinite(r.minutes) || r.minutes < 0 || r.minutes > pred.capMin)) {
          actions.push({
            id: `act-hold-${k}`,
            advisoryId: `hold-${k}`,
            kind: "prestart_hold",
            decision: r.decision,
            respondedAt: at,
            effectFrom: at,
            heatIndex: k,
            channel: null,
            summary: `No change: delay outside allowed range (0-${pred.capMin} min)`,
          });
          return;
        }
        const dly =
          r.decision === "modify"
            ? Math.round(r.minutes!)
            : pred.recommendedDelay;
        delayFor.set(k, dly);
        actions.push({
          id: `act-hold-${k}`,
          advisoryId: `hold-${k}`,
          kind: "prestart_hold",
          decision: r.decision,
          respondedAt: at,
          effectFrom: at,
          heatIndex: k,
          channel: "furnace",
          summary:
            dly > 0
              ? `Heat ${k + 1} power-on delayed ${dly} min to ${hhmm(t + FURNACE.chargeMin + dly)}`
              : `Heat ${k + 1} started as planned (0 min accepted)`,
        });
      },
    );
  };

  const startTap = (t: number) => {
    const h = cur!;
    h.tapStart = t;
    h.tapTemp = temp;
    h.dipReading = Math.round(temp + heatDraws(seed, h.index).dipNoise);
    h.holdMin = t - h.meltEnd;
    h.mouldWait = Math.max(0, h.mouldReady - (h.meltEnd + h.chemMin));
    h.rejectPct = rejectPct(h.holdMin);
    phase = "tapping";
    phaseEnd = t + FURNACE.tapMin;
  };

  const step = (t: number) => {
    for (let guard = 0; guard < 8; guard++) {
      if (phase === "idle") {
        const k = heats.length;
        if (
          k < target &&
          Number.isFinite(plan[k]) &&
          t >= plan[k] &&
          t >= unavailableUntil &&
          t <= HORIZON - 90
        ) {
          startHeat(t);
          continue;
        }
        return;
      }
      if (t < phaseEnd) return;
      const h = cur!;
      switch (phase) {
        case "charging": {
          const d = delayFor.get(h.index) ?? 0;
          h.delay = d;
          if (d > 0) {
            phase = "waiting";
            phaseEnd = t + d;
            break;
          }
        }
        // falls through to start the melt when there is no delay
        case "waiting":
          h.powerOn = t;
          h.emptyMin = t - lastTapEnd;
          h.kwhRestart = restartKwh(h.emptyMin, th);
          melt = meltPlan(heatDraws(seed, h.index).kwh + h.kwhRestart);
          h.meltMin = melt.minutes;
          phase = "melting";
          phaseEnd = t + h.meltMin;
          break;
        case "melting":
          h.meltEnd = t;
          temp = h.tempMeltEnd;
          phase = "holding";
          phaseEnd = Math.max(t + h.chemMin, h.mouldReady);
          break;
        case "holding":
          if (temp < TEMP.reheatBelow) {
            const r = reheatPlan(temp);
            reheatStep = (TEMP.reheatTo - temp) / r.minutes;
            reheatLeft = r.kwh;
            phase = "reheat";
            phaseEnd = t + r.minutes;
          } else startTap(t);
          break;
        case "reheat":
          temp = TEMP.reheatTo;
          startTap(t);
          break;
        case "tapping":
          h.tapEnd = t;
          lastTapEnd = t;
          h.kwh = h.kwhMelt + h.kwhHold + h.reheatKwh + h.kwhStandby;
          cur = null;
          temp = NaN;
          phase = "idle";
          break;
      }
    }
  };

  let pi = 0;
  for (let t = 0; t < HORIZON; t++) {
    pending.sort((a, b) => a.at - b.at);
    for (pi = 0; pi < pending.length; pi++) {
      const p = pending[pi];
      if (!p.done && p.at <= t) {
        p.done = true;
        p.run();
      }
    }
    for (const ev of dis) {
      if (ev.at !== t) continue;
      switch (ev.kind) {
        case "urgent_order": {
          const n = Math.max(0, Math.round(ev.magnitude ?? 1));
          for (let i = 0; i < n; i++) {
            const finite = plan.filter(Number.isFinite);
            const last = finite.length ? Math.max(...finite) : t;
            plan.push(Math.max(t, last + PLAN.cadenceMin));
          }
          target += n;
          if (act) schedule(t + 1, () => doReplan(ev, t + 1));
          break;
        }
        case "charge_delay":
          unavailableUntil = Math.max(unavailableUntil, t + (ev.durationMin ?? 30));
          if (act) schedule(t + 1, () => doReplan(ev, t + 1));
          break;
        case "tariff":
          if (act) schedule(t + 1, () => doReplan(ev, t + 1));
          break;
        case "compressor_idle":
          c2On = true;
          c2OffAt = Infinity;
          if (act)
            schedule(t + 10, () => {
              if (!c2On) return;
              raise(
                {
                  id: `c2-${ev.id}`,
                  kind: "compressor_idle",
                  at: t + 10,
                  deadline: t + 25,
                  triggerId: ev.id,
                  facts: { kw: COMPRESSOR.unloadedKw },
                },
                (r, at) => {
                  c2OffAt = at + LATENCY.compressorWalkMin;
                  actions.push({
                    id: `act-c2-${ev.id}`,
                    advisoryId: `c2-${ev.id}`,
                    kind: "compressor_idle",
                    decision: r.decision,
                    respondedAt: at,
                    effectFrom: c2OffAt,
                    channel: "compressor",
                    summary: `C2 switched off by hand at ${hhmm(c2OffAt)}`,
                  });
                },
              );
            });
          break;
        case "air_leak": {
          const leak = { at: t, m3: ev.magnitude ?? 1.5, isolatedAt: Infinity };
          leaks.set(ev.id, leak);
          if (act)
            schedule(t + 30, () => {
              const base = c1Kw(COMPRESSOR.demandLineRunning);
              const kw = c1Kw(COMPRESSOR.demandLineRunning + leak.m3 / COMPRESSOR.fadM3PerMin) - base;
              raise(
                {
                  id: `leak-${ev.id}`,
                  kind: "air_leak",
                  at: t + 30,
                  deadline: t + 60,
                  triggerId: ev.id,
                  facts: { m3: leak.m3, kw, pct: (kw / base) * 100 },
                },
                (r, at) => {
                  leak.isolatedAt = at + LATENCY.leakIsolationMin;
                  actions.push({
                    id: `act-leak-${ev.id}`,
                    advisoryId: `leak-${ev.id}`,
                    kind: "air_leak",
                    decision: r.decision,
                    respondedAt: at,
                    effectFrom: leak.isolatedAt,
                    channel: "compressor",
                    summary: `Header branch isolated at ${hhmm(leak.isolatedAt)}; ${Math.round((1 - COMPRESSOR.leakAfterIsolation) * 100)}% of the leak stopped`,
                  });
                },
              );
            });
          break;
        }
        case "meter_loss": {
          const dur = ev.durationMin ?? 30;
          if (act && dur > 5)
            schedule(t + 5, () =>
              raise(
                {
                  id: `meter-${ev.id}`,
                  kind: "meter_loss",
                  at: t + 5,
                  deadline: t + 20,
                  triggerId: ev.id,
                  facts: { since: t, until: t + dur, incomer: ev.meter === "incomer" ? 1 : 0 },
                },
                (r, at) =>
                  actions.push({
                    id: `act-meter-${ev.id}`,
                    advisoryId: `meter-${ev.id}`,
                    kind: "meter_loss",
                    decision: r.decision,
                    respondedAt: at,
                    effectFrom: at,
                    channel: null,
                    summary: `Manual panel readings every 15 min until ${hhmm(t + dur)}`,
                    manualWindow: [at, t + dur],
                  }),
              ),
            );
          break;
        }
        case "solar_dip":
          if (act)
            schedule(t + 5, () =>
              raise(
                {
                  id: `solar-${ev.id}`,
                  kind: "solar_dip",
                  at: t + 5,
                  deadline: t + 35,
                  triggerId: ev.id,
                  facts: { pct: (ev.magnitude ?? 0.7) * 100, until: t + (ev.durationMin ?? 120) },
                },
                (r, at) =>
                  actions.push({
                    id: `act-solar-${ev.id}`,
                    advisoryId: `solar-${ev.id}`,
                    kind: "solar_dip",
                    decision: r.decision,
                    respondedAt: at,
                    effectFrom: at,
                    channel: null,
                    summary: "Acknowledged: no schedule change",
                  }),
              ),
            );
          break;
        case "mould_delay":
          break;
      }
    }

    step(t);

    // Power for minute t. Closures mutate these, so widen the narrowed types.
    const ph = phase as Phase;
    let fkw = 0;
    const h = cur as HeatRec | null;
    // The shop stays on past 22:00 while a heat is running or still to start.
    const shopOpen =
      t < SHIFT_END ||
      h !== null ||
      (heats.length < target && Number.isFinite(plan[heats.length]) && t <= HORIZON - 90);
    switch (ph) {
      case "melting": {
        const e = t - h!.powerOn;
        fkw = meltKwAt(melt!, e);
        h!.kwhMelt += fkw / 60;
        series.temp[t] = 1150 + ((h!.tempMeltEnd - 1150) * (e + 1)) / h!.meltMin;
        break;
      }
      case "holding":
        fkw = th.holdKw;
        h!.kwhHold += fkw / 60;
        series.temp[t] = temp;
        temp -= TEMP.driftPerMin;
        break;
      case "reheat":
        // Only the energy still needed, so a part-used minute has a lower mean power.
        fkw = Math.min(FURNACE.meltKw, reheatLeft * 60);
        reheatLeft -= fkw / 60;
        h!.reheatKwh += fkw / 60;
        temp += reheatStep;
        series.temp[t] = temp;
        break;
      case "charging":
      case "waiting":
      case "tapping":
        fkw = FURNACE.standbyKw;
        h!.kwhStandby += fkw / 60;
        if (ph === "tapping") series.temp[t] = temp;
        break;
      case "idle":
        fkw = shopOpen ? FURNACE.standbyKw : 0;
        break;
    }
    if (h) h.costRs += (fkw / 60) * sh.price[t];

    const auxOn = shopOpen;
    const lineRun = auxOn && !inStops(t, sh.lineStops);
    let leakM3 = 0;
    for (const l of leaks.values())
      if (t >= l.at) leakM3 += t >= l.isolatedAt ? l.m3 * COMPRESSOR.leakAfterIsolation : l.m3;
    if (c2On && t >= c2OffAt) c2On = false;
    const c1 = auxOn
      ? c1Kw(
          (lineRun ? COMPRESSOR.demandLineRunning : COMPRESSOR.demandLineStopped) +
            leakM3 / COMPRESSOR.fadM3PerMin,
        )
      : 0;
    const c2 = c2On ? COMPRESSOR.unloadedKw : 0;
    const energised = ph === "melting" || ph === "holding" || ph === "reheat";
    const aux =
      (auxOn ? (lineRun ? AUX.sandRunKw : AUX.sandStopKw) : 0) +
      (auxOn ? AUX.fettlingKw + AUX.dustKw + AUX.lightingKw : AUX.nightLightingKw) +
      (energised ? AUX.coolingOnKw : auxOn ? AUX.coolingIdleKw : 0) +
      c1 +
      c2;
    const solar = sh.solar[t];
    const incomer = Math.max(0, fkw + aux - solar);
    series.furnace[t] = fkw;
    series.compressor[t] = c1 + c2;
    series.aux[t] = aux;
    series.solar[t] = solar;
    series.incomer[t] = incomer;
    series.cost[t] = (incomer / 60) * sh.price[t];
    series.co2[t] = (incomer / 60) * GRID_EF_KG_PER_KWH;
    series.phase[t] = PHASES.indexOf(ph);
    series.c2On[t] = c2On ? 1 : 0;
    series.leak[t] = auxOn ? leakM3 : 0;
  }
  return { mode, heats, series, advisories, actions, plan: [...plan], targetHeats: target };
}

export function simulate(sc: Scenario): SimResult {
  const shared = buildShared(sc);
  return { shared, none: runBranch("none", sc, shared), act: runBranch("act", sc, shared) };
}
