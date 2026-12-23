import { Plus, RotateCcw, Trash2 } from "lucide-react";
import { createCustomTariff, getTariffPreset, validateTariff } from "../tariff.ts";
import { fmtHourWindow } from "../format.ts";
import type { BandName, TariffConfig, TariffPresetId, TodWindow } from "../types.ts";

interface TariffEditorProps {
  tariff: TariffConfig;
  onChange: (next: TariffConfig) => void;
}

const PRESETS: Array<{ id: TariffPresetId; label: string; desc: string }> = [
  {
    id: "tn_ht_2025_26",
    label: "TNERC HT Tariff I (T.O. 7 of 2026)",
    desc: "In force from 1 Jul 2026: ₹7.50/kWh, ₹608/kVA, 90% floor",
  },
  {
    id: "tn_ht_proposed",
    label: "Proposed Peak Hours (Scenario)",
    desc: "Reported proposal (06–08, 17–24 peak) — NOT ordered",
  },
  {
    id: "custom",
    label: "Manual Custom Tariff",
    desc: "Enter your own utility rates, bands, floor & PF rules",
  },
];

export function TariffEditor({ tariff, onChange }: TariffEditorProps) {
  const errors = validateTariff(tariff);
  const isCustom = tariff.id === "custom";

  const switchPreset = (id: TariffPresetId) => {
    if (id === "custom") {
      onChange(createCustomTariff(tariff));
    } else {
      onChange(getTariffPreset(id));
    }
  };

  const updateWindow = (idx: number, patch: Partial<TodWindow>) => {
    const next = tariff.todWindows.map((w, i) =>
      i === idx ? { ...w, ...patch } : w,
    );
    onChange({ ...tariff, id: "custom", todWindows: next });
  };

  const addWindow = () => {
    const next: TodWindow = {
      id: `custom_${Date.now()}`,
      label: "Custom window",
      band: "solar",
      startHour: 10,
      endHour: 16,
      multiplier: 0.9,
    };
    onChange({ ...tariff, id: "custom", todWindows: [...tariff.todWindows, next] });
  };

  const removeWindow = (idx: number) => {
    onChange({
      ...tariff,
      id: "custom",
      todWindows: tariff.todWindows.filter((_, i) => i !== idx),
    });
  };

  const updatePfTier = (idx: number, pctPerPoint: number) => {
    const next = tariff.pfTiers.map((t, i) =>
      i === idx ? { ...t, pctPerPoint: Math.max(0, pctPerPoint) } : t,
    );
    onChange({ ...tariff, id: "custom", pfTiers: next });
  };

  return (
    <div className="xray-tariff-panel">
      <div className="xray-preset-grid" role="group" aria-label="Tariff preset selection">
        {PRESETS.map((p) => {
          const active = tariff.id === p.id;
          return (
            <button
              key={p.id}
              type="button"
              className={`xray-preset-btn${active ? " active" : ""}`}
              aria-pressed={active}
              onClick={() => switchPreset(p.id)}
            >
              <strong>{p.label}</strong>
              <span>{p.desc}</span>
            </button>
          );
        })}
      </div>

      {tariff.warning && (
        <div className="xray-banner warning" role="note">
          <strong>Scenario warning:</strong> {tariff.warning}
        </div>
      )}

      {errors.length > 0 && (
        <div className="xray-banner error" role="alert">
          <strong>Tariff validation error:</strong> {errors.join(" ")}
        </div>
      )}

      <p className="small xray-source-note">{tariff.sourceNote}</p>

      {!isCustom ? (
        <div className="xray-tod-summary">
          {tariff.todWindows.map((w) => (
            <span key={w.id} className={`xray-band-pill band-${w.band}`}>
              <strong>{w.label}</strong> · {fmtHourWindow(w.startHour, w.endHour)} · ×
              {w.multiplier.toFixed(2)}
            </span>
          ))}
          <span className="xray-band-pill band-normal">
            <strong>Normal hours</strong> · other slots · ×1.00
          </span>
          <button
            type="button"
            className="xray-inline-btn"
            onClick={() => switchPreset("custom")}
          >
            Customise these rates
          </button>
        </div>
      ) : (
        <div className="xray-custom-tariff">
          <div className="xray-form-grid">
            <label className="xray-field">
              <span>Tariff name</span>
              <input
                type="text"
                value={tariff.name}
                onChange={(e) => onChange({ ...tariff, name: e.target.value })}
              />
            </label>
            <label className="xray-field">
              <span>Billing unit</span>
              <select
                value={tariff.billingUnit}
                onChange={(e) =>
                  onChange({
                    ...tariff,
                    billingUnit: e.target.value === "kVAh" ? "kVAh" : "kWh",
                  })
                }
              >
                <option value="kWh">kWh (active energy, TN HT I)</option>
                <option value="kVAh">kVAh (apparent energy)</option>
              </select>
            </label>
            <label className="xray-field">
              <span>Base energy rate (₹/{tariff.billingUnit})</span>
              <input
                type="number"
                step="0.05"
                min="0"
                value={tariff.energyRateRsPerUnit}
                onChange={(e) =>
                  onChange({
                    ...tariff,
                    energyRateRsPerUnit: Number(e.target.value) || 0,
                  })
                }
              />
            </label>
            <label className="xray-field">
              <span>Demand rate (₹/kVA/mo)</span>
              <input
                type="number"
                step="1"
                min="0"
                value={tariff.demandRateRsPerKvaMonth}
                onChange={(e) =>
                  onChange({
                    ...tariff,
                    demandRateRsPerKvaMonth: Number(e.target.value) || 0,
                  })
                }
              />
            </label>
            <label className="xray-field">
              <span>Billable demand floor (%)</span>
              <input
                type="number"
                step="1"
                min="0"
                max="100"
                value={Math.round(tariff.demandFloorShare * 100)}
                onChange={(e) =>
                  onChange({
                    ...tariff,
                    demandFloorShare: Math.max(0, Math.min(100, Number(e.target.value) || 0)) / 100,
                  })
                }
              />
            </label>
            <label className="xray-field">
              <span>Grid EF (t CO₂/MWh)</span>
              <input
                type="number"
                step="0.005"
                min="0"
                value={tariff.gridEfTonPerMwh}
                onChange={(e) =>
                  onChange({
                    ...tariff,
                    gridEfTonPerMwh: Math.max(0, Number(e.target.value) || 0),
                  })
                }
              />
            </label>
          </div>

          <div className="xray-subpanel">
            <div className="xray-subpanel-head">
              <h3>Time-of-day (ToD) windows (IST)</h3>
              <div className="button-row">
                <button type="button" onClick={addWindow}>
                  <Plus size={14} /> Add band
                </button>
                <button type="button" onClick={() => switchPreset("tn_ht_2025_26")}>
                  <RotateCcw size={14} /> Reset to T.O. 7 of 2026
                </button>
              </div>
            </div>
            <p className="small">
              Unassigned hours automatically fall into <strong>Normal (×1.00)</strong>. Midnight wrap is supported (e.g., 22 to 5).
            </p>
            <div className="table-scroll">
              <table className="xray-compact-table">
                <thead>
                  <tr>
                    <th>Label</th>
                    <th>Band</th>
                    <th>Start (h)</th>
                    <th>End (h)</th>
                    <th>Multiplier</th>
                    <th>Effective rate</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {tariff.todWindows.map((w, idx) => (
                    <tr key={w.id}>
                      <td>
                        <input
                          type="text"
                          aria-label={`Band ${idx + 1} label`}
                          value={w.label}
                          onChange={(e) => updateWindow(idx, { label: e.target.value })}
                        />
                      </td>
                      <td>
                        <select
                          aria-label={`Band ${idx + 1} type`}
                          value={w.band}
                          onChange={(e) =>
                            updateWindow(idx, { band: e.target.value as BandName })
                          }
                        >
                          <option value="peak">Peak</option>
                          <option value="night">Night</option>
                          <option value="solar">Solar</option>
                          <option value="normal">Normal</option>
                        </select>
                      </td>
                      <td>
                        <input
                          type="number"
                          step="0.5"
                          min="0"
                          max="23.5"
                          aria-label={`Band ${idx + 1} start hour`}
                          value={w.startHour}
                          onChange={(e) =>
                            updateWindow(idx, { startHour: Number(e.target.value) })
                          }
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          step="0.5"
                          min="0.5"
                          max="24"
                          aria-label={`Band ${idx + 1} end hour`}
                          value={w.endHour}
                          onChange={(e) =>
                            updateWindow(idx, { endHour: Number(e.target.value) })
                          }
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          aria-label={`Band ${idx + 1} multiplier`}
                          value={w.multiplier}
                          onChange={(e) =>
                            updateWindow(idx, { multiplier: Number(e.target.value) })
                          }
                        />
                      </td>
                      <td>
                        ₹{(tariff.energyRateRsPerUnit * w.multiplier).toFixed(2)}/
                        {tariff.billingUnit}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="icon-button"
                          aria-label={`Remove ${w.label}`}
                          onClick={() => removeWindow(idx)}
                        >
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="xray-subpanel">
            <label className="xray-checkbox-row">
              <input
                type="checkbox"
                checked={tariff.pfPenaltyEnabled}
                onChange={(e) =>
                  onChange({ ...tariff, pfPenaltyEnabled: e.target.checked })
                }
              />
              <span>Apply low-PF compensation tiers below threshold</span>
            </label>
            {tariff.pfPenaltyEnabled && (
              <div className="xray-form-grid xray-pf-grid">
                <label className="xray-field">
                  <span>PF threshold</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0.5"
                    max="1"
                    value={tariff.pfPenaltyBelow}
                    onChange={(e) =>
                      onChange({
                        ...tariff,
                        pfPenaltyBelow: Math.min(1, Math.max(0.5, Number(e.target.value) || 0.9)),
                      })
                    }
                  />
                </label>
                {tariff.pfTiers.map((t, idx) => (
                  <label className="xray-field" key={`${t.minPf}-${t.maxPf}`}>
                    <span>
                      Tier {t.minPf.toFixed(2)}–{t.maxPf.toFixed(2)} (%/0.01 pt)
                    </span>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      value={t.pctPerPoint}
                      onChange={(e) =>
                        updatePfTier(idx, Number(e.target.value) || 0)
                      }
                    />
                  </label>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
