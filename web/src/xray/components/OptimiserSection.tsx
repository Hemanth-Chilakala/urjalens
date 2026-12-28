import { useMemo, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  GitBranch,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
} from "lucide-react";
import { fmtMonths, fmtNum, fmtRs } from "../format.ts";
import { computeMeasureCo2, optimiseRetrofits } from "../optimiser.ts";
import { CashFlowChart } from "./XrayCharts.tsx";
import type {
  MeasureCategory,
  OptimiserAssumptions,
  OptimiserObjective,
  OverlapRule,
  RetrofitMeasure,
} from "../types.ts";

interface OptimiserSectionProps {
  measures: RetrofitMeasure[];
  onChangeMeasures: (next: RetrofitMeasure[]) => void;
  overlapRules: OverlapRule[];
  assumptions: OptimiserAssumptions;
  onChangeAssumptions: (next: OptimiserAssumptions) => void;
  onResetDefaults: () => void;
}

const BUDGET_PRESETS = [
  { label: "₹0 Zero-cost", value: 0 },
  { label: "₹3 lakh", value: 300000 },
  { label: "₹5 lakh", value: 500000 },
  { label: "₹10 lakh", value: 1000000 },
  { label: "₹15 lakh", value: 1500000 },
  { label: "₹32 lakh All-in", value: 3200000 },
];

const CATEGORY_LABELS: Record<MeasureCategory, string> = {
  zero_cost: "Zero-cost SOP",
  retrofit: "Retrofit",
  metering: "Metering kit",
  compliance: "Compliance",
  owner_lever: "Owner lever",
  renewables: "Renewables",
};

export function OptimiserSection({
  measures,
  onChangeMeasures,
  overlapRules,
  assumptions,
  onChangeAssumptions,
  onResetDefaults,
}: OptimiserSectionProps) {
  const [showAddForm, setShowAddForm] = useState(false);
  const [customName, setCustomName] = useState("");
  const [customCategory, setCustomCategory] = useState<MeasureCategory>("retrofit");
  const [customCapex, setCustomCapex] = useState(250000);
  const [customKwh, setCustomKwh] = useState(40000);
  const [customRs, setCustomRs] = useState(300000);
  const [customOm, setCustomOm] = useState(5000);
  const [customNote, setCustomNote] = useState("");

  const result = useMemo(
    () => optimiseRetrofits(measures, overlapRules, assumptions),
    [measures, overlapRules, assumptions],
  );

  const { best, greedyBaseline, zeroCostOnly, alternatives, cashFlow, sensitivity } =
    result;
  const beatGreedy =
    best.objectiveScore > greedyBaseline.objectiveScore + 1 &&
    JSON.stringify([...best.selectedIds].sort()) !==
      JSON.stringify([...greedyBaseline.selectedIds].sort());

  const updateMeasure = (id: string, patch: Partial<RetrofitMeasure>) => {
    onChangeMeasures(
      measures.map((m) => (m.id === id ? { ...m, ...patch } : m)),
    );
  };

  const deleteMeasure = (id: string) => {
    onChangeMeasures(measures.filter((m) => m.id !== id));
  };

  const addCustomMeasure = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = customName.trim();
    if (!trimmed) return;
    const item: RetrofitMeasure = {
      id: `custom_${Date.now()}`,
      name: trimmed,
      category: customCategory,
      capexRs: Math.max(0, customCapex),
      annualKwhSaved: Math.max(0, customKwh),
      annualRsSaved: Math.max(0, customRs),
      annualOmRs: Math.max(0, customOm),
      annualCo2TonOverride: null,
      requires: [],
      requiresAny: [],
      excludes: [],
      creditedToSavings: customCategory !== "compliance",
      note: customNote.trim() || "User-added custom measure.",
      enabled: true,
      sourceLabel: "user input",
      pinned: "auto",
    };
    onChangeMeasures([...measures, item]);
    setCustomName("");
    setCustomNote("");
    setShowAddForm(false);
  };

  const selectedSet = new Set(best.selectedIds);
  const zeroCostMeasures = measures.filter(
    (m) => m.enabled && m.capexRs === 0 && m.category === "zero_cost",
  );

  return (
    <div className="xray-optimiser">
      {/* Budget & Objective Controls */}
      <div className="card xray-opt-controls">
        <div className="card-header">
          <div>
            <h2>Planning values: retrofit budget</h2>
            <p>
              True subset selection ({result.solver === "exact" ? "exact branch-and-bound" : "heuristic local search"} ·{" "}
              {fmtNum(result.feasibleSubsets)} feasible / {fmtNum(result.evaluatedSubsets)} evaluated subsets) with dependencies, exclusions, and overlap deductions.
            </p>
          </div>
          <div className="header-meta">
            <span className="provenance assumption">
              <span />
              Planning assumptions
            </span>
            <button type="button" onClick={onResetDefaults}>
              <RotateCcw size={14} /> Reset defaults
            </button>
          </div>
        </div>
        <div className="card-body">
          <div className="xray-budget-bar">
            <div className="xray-budget-input-group">
              <label htmlFor="xray-budget-num">
                <strong>Capital budget ceiling</strong>
              </label>
              <div className="xray-budget-row">
                <input
                  id="xray-budget-range"
                  type="range"
                  min={0}
                  max={4000000}
                  step={50000}
                  aria-label="Capital budget slider"
                  value={Math.min(4000000, assumptions.budgetRs)}
                  onChange={(e) =>
                    onChangeAssumptions({
                      ...assumptions,
                      budgetRs: Number(e.target.value),
                    })
                  }
                />
                <input
                  id="xray-budget-num"
                  type="number"
                  min={0}
                  step={25000}
                  value={assumptions.budgetRs}
                  onChange={(e) =>
                    onChangeAssumptions({
                      ...assumptions,
                      budgetRs: Math.max(0, Number(e.target.value) || 0),
                    })
                  }
                />
              </div>
              <div className="button-row xray-budget-presets">
                {BUDGET_PRESETS.map((p) => (
                  <button
                    key={p.value}
                    type="button"
                    className={assumptions.budgetRs === p.value ? "primary" : ""}
                    onClick={() =>
                      onChangeAssumptions({ ...assumptions, budgetRs: p.value })
                    }
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="xray-objective-group">
              <label className="xray-field">
                <span>Optimise for</span>
                <select
                  value={assumptions.objective}
                  onChange={(e) =>
                    onChangeAssumptions({
                      ...assumptions,
                      objective: e.target.value as OptimiserObjective,
                    })
                  }
                >
                  <option value="npv">Maximum NPV ({assumptions.horizonYears}-yr)</option>
                  <option value="annual_rs">Maximum annual net ₹ saving</option>
                  <option value="co2">Maximum annual CO₂ abated</option>
                  <option value="payback">Fastest portfolio payback</option>
                </select>
              </label>
            </div>
          </div>

          <div className="xray-form-grid xray-assumptions-grid">
            <label className="xray-field">
              <span>Horizon (years)</span>
              <input
                type="number"
                min={1}
                max={20}
                value={assumptions.horizonYears}
                onChange={(e) =>
                  onChangeAssumptions({
                    ...assumptions,
                    horizonYears: Math.max(1, Math.min(20, Number(e.target.value) || 5)),
                  })
                }
              />
            </label>
            <label className="xray-field">
              <span>Discount rate (%)</span>
              <input
                type="number"
                min={0}
                max={30}
                step={0.5}
                value={assumptions.discountRatePct}
                onChange={(e) =>
                  onChangeAssumptions({
                    ...assumptions,
                    discountRatePct: Math.max(0, Number(e.target.value) || 0),
                  })
                }
              />
            </label>
            <label className="xray-field">
              <span>Tariff escalation (%/yr)</span>
              <input
                type="number"
                min={0}
                max={15}
                step={0.5}
                value={assumptions.tariffEscalationPct}
                onChange={(e) =>
                  onChangeAssumptions({
                    ...assumptions,
                    tariffEscalationPct: Math.max(0, Number(e.target.value) || 0),
                  })
                }
              />
            </label>
            <label className="xray-field">
              <span>Realisation factor (%)</span>
              <input
                type="number"
                min={25}
                max={150}
                step={5}
                value={assumptions.realisationPct}
                onChange={(e) =>
                  onChangeAssumptions({
                    ...assumptions,
                    realisationPct: Math.max(25, Math.min(150, Number(e.target.value) || 100)),
                  })
                }
              />
            </label>
            <label className="xray-field">
              <span>Grid EF (t CO₂/MWh)</span>
              <input
                type="number"
                min={0}
                max={2}
                step={0.005}
                value={assumptions.gridEfTonPerMwh}
                onChange={(e) =>
                  onChangeAssumptions({
                    ...assumptions,
                    gridEfTonPerMwh: Math.max(0, Number(e.target.value) || 0),
                  })
                }
              />
            </label>
          </div>

          <div className="xray-toggle-row">
            <label className="xray-checkbox-row">
              <input
                type="checkbox"
                checked={assumptions.enforceDependencies}
                onChange={(e) =>
                  onChangeAssumptions({
                    ...assumptions,
                    enforceDependencies: e.target.checked,
                  })
                }
              />
              <span>Enforce prerequisites (e.g. filters/APFC require metering kit first)</span>
            </label>
            <label className="xray-checkbox-row">
              <input
                type="checkbox"
                checked={assumptions.includeCompliance}
                onChange={(e) =>
                  onChangeAssumptions({
                    ...assumptions,
                    includeCompliance: e.target.checked,
                  })
                }
              />
              <span>Include compliance items (APFC, harmonic filter)</span>
            </label>
            <label className="xray-checkbox-row">
              <input
                type="checkbox"
                checked={assumptions.includeOwnerLevers}
                onChange={(e) =>
                  onChangeAssumptions({
                    ...assumptions,
                    includeOwnerLevers: e.target.checked,
                  })
                }
              />
              <span>Include owner tariff levers (CD right-sizing)</span>
            </label>
          </div>
        </div>
      </div>

      {/* Warnings & Solver Highlights */}
      {result.warnings.length > 0 && (
        <div className="xray-warnings-stack" role="status">
          {result.warnings.map((w, i) => (
            <div
              key={i}
              className={`xray-banner ${w.includes("conflict") || w.includes("exceeding") ? "error" : "info"}`}
            >
              <AlertTriangle size={15} />
              <span>{w}</span>
            </div>
          ))}
        </div>
      )}

      <div className="xray-banner info section-gap" role="note">
        <AlertTriangle size={15} />
        <span>
          <strong>Planning assumptions:</strong> Portfolio capex, savings, payback, NPV, and CO₂ impacts below are planning assumptions with no vendor quote until replaced with verified site estimates and bids.
        </span>
      </div>

      {/* Optimal Portfolio KPIs */}
      <div className="metric-grid four section-gap">
        <section className="card metric">
          <div className="metric-label">
            Capex selected
            <span className="provenance assumption"><span />Planning assumption</span>
          </div>
          <div className="metric-value">{fmtRs(best.totalCapexRs)}</div>
          <div className="metric-note">
            {fmtRs(Math.max(0, best.remainingBudgetRs))} unspent of {fmtRs(assumptions.budgetRs)} ·{" "}
            {best.measures.length} action(s) ({best.zeroCostCount} zero-cost)
          </div>
        </section>

        <section className="card metric">
          <div className="metric-label">
            Net annual saving
            <span className="provenance assumption"><span />Planning assumption</span>
          </div>
          <div className="metric-value">{fmtRs(best.netAnnualRsSaved)}</div>
          <div className="metric-note">
            Gross {fmtRs(best.grossAnnualRsSaved)} − overlap {fmtRs(best.overlapRsDeduction)} − O&M{" "}
            {fmtRs(best.totalOmRs)}
          </div>
        </section>

        <section className="card metric">
          <div className="metric-label">
            Payback & NPV
            <span className="provenance assumption"><span />Planning assumption</span>
          </div>
          <div className="metric-value">
            {fmtMonths(best.simplePaybackMonths, 1)}
          </div>
          <div className="metric-note">
            On {fmtRs(best.totalCapexRs)} of selected spend, not the whole budget · NPV{" "}
            {fmtRs(best.npvRs)}
          </div>
        </section>

        <section className="card metric">
          <div className="metric-label">
            Net CO₂ abated
            <span className="provenance assumption"><span />Planning assumption</span>
          </div>
          <div className="metric-value">
            {fmtNum(best.netAnnualCo2Ton, 1)}
            <span>t/yr</span>
          </div>
          <div className="metric-note">
            {fmtNum(best.netAnnualKwhSaved)} kWh/yr net at {assumptions.gridEfTonPerMwh} t/MWh
          </div>
        </section>
      </div>

      {/* Zero-Cost Immediate Actions + Exact vs Greedy */}
      <div className="grid-two section-gap">
        <section className="card">
          <header className="card-header">
            <div>
              <h2>Zero-cost immediate actions</h2>
              <p>No capital approval needed — execute right away alongside capex bids.</p>
            </div>
            <span className="chip good">₹0 capex</span>
          </header>
          <div className="card-body">
            <ul className="xray-zero-list">
              {zeroCostMeasures.map((m) => (
                <li key={m.id}>
                  <div>
                    <strong>{m.name}</strong>
                    <p className="small">{m.note}</p>
                  </div>
                  <span className="xray-zero-val">
                    {m.annualRsSaved > 0 ? `${fmtRs(m.annualRsSaved)}/yr` : "Risk control"}
                  </span>
                </li>
              ))}
            </ul>
            <p className="small xray-zero-total">
              Combined zero-cost portfolio (planning assumption, after overlap):{" "}
              <strong>{fmtRs(zeroCostOnly.netAnnualRsSaved)}/yr</strong> ·{" "}
              {fmtNum(zeroCostOnly.netAnnualCo2Ton, 1)} t CO₂/yr
            </p>
          </div>
        </section>

        <section className="card">
          <header className="card-header">
            <div>
              <h2>Selected vs greedy & overlap trace</h2>
              <p>Why true subset selection matters under budgets and interactions.</p>
            </div>
            <Sparkles size={16} color="#0b5e0b" />
          </header>
          <div className="card-body">
            <div className="table-scroll">
              <table className="xray-compact-table">
                <thead>
                  <tr>
                    <th>Portfolio</th>
                    <th>Capex</th>
                    <th>Net ₹/yr</th>
                    <th>NPV</th>
                    <th>CO₂ t/yr</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="primary-row">
                    <td><strong>Optimal subset</strong></td>
                    <td>{fmtRs(best.totalCapexRs)}</td>
                    <td>{fmtRs(best.netAnnualRsSaved)}</td>
                    <td>{fmtRs(best.npvRs)}</td>
                    <td>{fmtNum(best.netAnnualCo2Ton, 1)}</td>
                  </tr>
                  <tr>
                    <td>Greedy ROI-sorted</td>
                    <td>{fmtRs(greedyBaseline.totalCapexRs)}</td>
                    <td>{fmtRs(greedyBaseline.netAnnualRsSaved)}</td>
                    <td>{fmtRs(greedyBaseline.npvRs)}</td>
                    <td>{fmtNum(greedyBaseline.netAnnualCo2Ton, 1)}</td>
                  </tr>
                  <tr>
                    <td>Zero-cost only</td>
                    <td>₹0</td>
                    <td>{fmtRs(zeroCostOnly.netAnnualRsSaved)}</td>
                    <td>{fmtRs(zeroCostOnly.npvRs)}</td>
                    <td>{fmtNum(zeroCostOnly.netAnnualCo2Ton, 1)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            {beatGreedy && (
              <p className="small xray-good-note">
                <CheckCircle2 size={13} /> Exact search beat greedy sorting by{" "}
                <strong>{fmtRs(best.npvRs - greedyBaseline.npvRs, false)}</strong> NPV.
              </p>
            )}

            {best.appliedOverlaps.length > 0 ? (
              <div className="xray-overlap-list">
                <h3>
                  <GitBranch size={13} /> Applied overlap / synergy adjustments
                </h3>
                <ul>
                  {best.appliedOverlaps.map((ov) => (
                    <li key={ov.ruleId}>
                      <strong>
                        {ov.rsDeduction >= 0
                          ? `−${fmtRs(ov.rsDeduction, false)}/yr`
                          : `+${fmtRs(Math.abs(ov.rsDeduction), false)}/yr synergy`}
                      </strong>{" "}
                      ({ov.labelA.split("(")[0].trim()} + {ov.labelB.split("(")[0].trim()}) —{" "}
                      <span className="small">{ov.reason}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <p className="small" style={{ marginTop: 10 }}>
                No overlapping pairs are jointly selected in the current bundle.
              </p>
            )}
          </div>
        </section>
      </div>

      {/* Cash Flow & Payback Sensitivity */}
      <div className="grid-two section-gap">
        <section className="card">
          <header className="card-header">
            <div>
              <h2>Cumulative net cash flow</h2>
              <p>{assumptions.horizonYears}-year planning-assumption projection with low/high realisation bands</p>
            </div>
          </header>
          <div className="card-body">
            <CashFlowChart cashFlow={cashFlow} />
          </div>
        </section>

        <section className="card">
          <header className="card-header">
            <div>
              <h2>Payback & NPV sensitivity</h2>
              <p>Planning-assumption capex variance vs annual saving realisation (months / NPV)</p>
            </div>
          </header>
          <div className="card-body">
            <div className="table-scroll">
              <table className="xray-sens-table">
                <thead>
                  <tr>
                    <th>Capex \ Saving</th>
                    {sensitivity.savingFactors.map((sf) => (
                      <th key={sf}>{Math.round(sf * 100)}%</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sensitivity.capexFactors.map((cf) => (
                    <tr key={cf}>
                      <td>
                        <strong>
                          {cf === 1
                            ? "Base capex"
                            : cf < 1
                              ? `−${Math.round((1 - cf) * 100)}%`
                              : `+${Math.round((cf - 1) * 100)}%`}
                        </strong>
                      </td>
                      {sensitivity.savingFactors.map((sf) => {
                        const cell = sensitivity.cells.find(
                          (c) => c.capexFactor === cf && c.savingFactor === sf,
                        );
                        const isBase = cf === 1 && sf === 1;
                        return (
                          <td
                            key={sf}
                            className={isBase ? "xray-sens-base" : undefined}
                          >
                            <strong>
                              {cell ? fmtMonths(cell.paybackMonths, 1) : "—"}
                            </strong>
                            <small className="cell-sub">
                              NPV {cell ? fmtRs(cell.npvRs) : "—"}
                            </small>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {alternatives.length > 0 && (
              <div className="xray-alts">
                <h3>Next-best feasible bundles</h3>
                <ul>
                  {alternatives.map((alt, i) => (
                    <li key={i}>
                      <span>
                        <strong>#{i + 2}</strong> · {alt.measures.length} actions ·{" "}
                        {fmtRs(alt.totalCapexRs)} capex
                      </span>
                      <span>
                        {fmtRs(alt.netAnnualRsSaved)}/yr · NPV {fmtRs(alt.npvRs)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Editable Measures Library */}
      <section className="card section-gap">
        <header className="card-header">
          <div>
            <h2>Editable retrofit & action library</h2>
            <p>
              All costs and savings are planning assumptions with no vendor quote unless replaced with your own bids. Pin items In/Out to test what-if scenarios.
            </p>
          </div>
          <div className="header-meta">
            <button type="button" onClick={() => setShowAddForm(!showAddForm)}>
              <Plus size={14} /> {showAddForm ? "Close form" : "Add custom measure"}
            </button>
          </div>
        </header>
        <div className="card-body">
          {showAddForm && (
            <form className="xray-add-form" onSubmit={addCustomMeasure}>
              <div className="xray-form-grid">
                <label className="xray-field">
                  <span>Measure name</span>
                  <input
                    required
                    placeholder="e.g. Variable-speed air compressor"
                    value={customName}
                    onChange={(e) => setCustomName(e.target.value)}
                  />
                </label>
                <label className="xray-field">
                  <span>Category</span>
                  <select
                    value={customCategory}
                    onChange={(e) =>
                      setCustomCategory(e.target.value as MeasureCategory)
                    }
                  >
                    <option value="zero_cost">Zero-cost SOP</option>
                    <option value="retrofit">Retrofit</option>
                    <option value="metering">Metering kit</option>
                    <option value="compliance">Compliance</option>
                    <option value="owner_lever">Owner lever</option>
                    <option value="renewables">Renewables</option>
                  </select>
                </label>
                <label className="xray-field">
                  <span>Capex (₹)</span>
                  <input
                    type="number"
                    min={0}
                    step={10000}
                    value={customCapex}
                    onChange={(e) => setCustomCapex(Number(e.target.value) || 0)}
                  />
                </label>
                <label className="xray-field">
                  <span>Annual kWh saved</span>
                  <input
                    type="number"
                    min={0}
                    step={1000}
                    value={customKwh}
                    onChange={(e) => setCustomKwh(Number(e.target.value) || 0)}
                  />
                </label>
                <label className="xray-field">
                  <span>Annual ₹ saved</span>
                  <input
                    type="number"
                    min={0}
                    step={5000}
                    value={customRs}
                    onChange={(e) => setCustomRs(Number(e.target.value) || 0)}
                  />
                </label>
                <label className="xray-field">
                  <span>Annual O&M (₹/yr)</span>
                  <input
                    type="number"
                    min={0}
                    step={1000}
                    value={customOm}
                    onChange={(e) => setCustomOm(Number(e.target.value) || 0)}
                  />
                </label>
              </div>
              <label className="xray-field" style={{ marginTop: 10 }}>
                <span>Note / assumption</span>
                <input
                  placeholder="Optional engineering caveat or vendor quote reference"
                  value={customNote}
                  onChange={(e) => setCustomNote(e.target.value)}
                />
              </label>
              <div className="button-row" style={{ marginTop: 12 }}>
                <button type="submit" className="primary">
                  <Plus size={14} /> Add to optimiser pool
                </button>
              </div>
            </form>
          )}

          <div className="table-scroll">
            <table className="xray-measures-table">
              <thead>
                <tr>
                  <th>Status</th>
                  <th>Measure & constraints</th>
                  <th>Category</th>
                  <th>Capex (₹)</th>
                  <th>kWh/yr</th>
                  <th>₹/yr gross</th>
                  <th>O&M ₹/yr</th>
                  <th>CO₂ t/yr</th>
                  <th>Pin</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {measures.map((m) => {
                  const isSel = selectedSet.has(m.id);
                  const co2 = computeMeasureCo2(m, assumptions.gridEfTonPerMwh);
                  const hiddenByToggle =
                    (!assumptions.includeCompliance && m.category === "compliance") ||
                    (!assumptions.includeOwnerLevers && m.category === "owner_lever");
                  return (
                    <tr
                      key={m.id}
                      className={isSel ? "xray-row-selected" : hiddenByToggle ? "xray-row-muted" : undefined}
                    >
                      <td>
                        <span
                          className={`chip ${
                            isSel ? "good" : hiddenByToggle ? "neutral" : "info"
                          }`}
                        >
                          {isSel ? "Selected" : hiddenByToggle ? "Hidden" : "Skip"}
                        </span>
                      </td>
                      <td className="xray-measure-name-cell">
                        <strong>{m.name}</strong>
                        <small className="cell-sub">{m.note}</small>
                        <div className="xray-constraint-chips">
                          <span className="xray-mini-tag">{m.sourceLabel}</span>
                          {m.requiresAny.length > 0 && (
                            <span className="xray-mini-tag warn">
                              Requires one of: {m.requiresAny.join(", ")}
                            </span>
                          )}
                          {m.excludes.length > 0 && (
                            <span className="xray-mini-tag warn">
                              Excludes: {m.excludes.join(", ")}
                            </span>
                          )}
                        </div>
                      </td>
                      <td>
                        <span className="xray-cat-label">{CATEGORY_LABELS[m.category]}</span>
                      </td>
                      <td>
                        <input
                          type="number"
                          min={0}
                          step={10000}
                          aria-label={`${m.name} capex`}
                          value={m.capexRs}
                          onChange={(e) =>
                            updateMeasure(m.id, {
                              capexRs: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          min={0}
                          step={1000}
                          aria-label={`${m.name} kWh saved`}
                          value={m.annualKwhSaved}
                          onChange={(e) =>
                            updateMeasure(m.id, {
                              annualKwhSaved: Math.max(0, Number(e.target.value) || 0),
                              annualCo2TonOverride: null,
                            })
                          }
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          min={0}
                          step={5000}
                          aria-label={`${m.name} rupees saved`}
                          value={m.annualRsSaved}
                          onChange={(e) =>
                            updateMeasure(m.id, {
                              annualRsSaved: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          min={0}
                          step={1000}
                          aria-label={`${m.name} annual O&M`}
                          value={m.annualOmRs}
                          onChange={(e) =>
                            updateMeasure(m.id, {
                              annualOmRs: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                        />
                      </td>
                      <td>{fmtNum(co2, 1)}</td>
                      <td>
                        <select
                          aria-label={`Pin ${m.name}`}
                          value={m.pinned ?? "auto"}
                          onChange={(e) =>
                            updateMeasure(m.id, {
                              pinned: e.target.value as "auto" | "in" | "out",
                            })
                          }
                        >
                          <option value="auto">Auto</option>
                          <option value="in">Force In</option>
                          <option value="out">Lock Out</option>
                        </select>
                      </td>
                      <td>
                        {m.id.startsWith("custom_") && (
                          <button
                            type="button"
                            className="icon-button"
                            aria-label={`Delete ${m.name}`}
                            onClick={() => deleteMeasure(m.id)}
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </div>
  );
}
