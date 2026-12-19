import { useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Info } from "lucide-react";
import { num, pct } from "../../lib/format";
import { buildEnergySankey } from "../math";
import type { EnergyBalance, SankeyLink, SankeyNode } from "../types";

interface PositionedNode extends SankeyNode {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface PositionedLink extends SankeyLink {
  d: string;
  thickness: number;
}

const VIEW_W = 860;
const VIEW_H = 340;
const PAD_TOP = 32;
const PAD_BOTTOM = 18;
const NODE_W = 16;
const COL_X: Record<0 | 1 | 2 | 3, number> = {
  0: 150,
  1: 365,
  2: 560,
  3: 710,
};
const NODE_GAP = 10;

function layoutSankey(balance: EnergyBalance) {
  const data = buildEnergySankey(balance);
  if (data.nodes.length === 0 || data.busTotalKwh <= 0) {
    return { data, nodes: [] as PositionedNode[], links: [] as PositionedLink[] };
  }

  const innerH = VIEW_H - PAD_TOP - PAD_BOTTOM;

  // Determine the tightest vertical scale across all columns so ribbons stay proportional.
  const columns: (0 | 1 | 2 | 3)[] = [0, 1, 2, 3];
  let maxGaps = 0;
  for (const col of columns) {
    const count = data.nodes.filter((n) => n.column === col).length;
    if (count - 1 > maxGaps) maxGaps = count - 1;
  }
  const usableH = Math.max(80, innerH - maxGaps * NODE_GAP);
  const scale = usableH / data.busTotalKwh;

  const positionedNodes = new Map<string, PositionedNode>();
  const nodes: PositionedNode[] = [];

  for (const col of columns) {
    const colNodes = data.nodes.filter((n) => n.column === col);
    const totalHeight =
      colNodes.reduce((sum, n) => sum + Math.max(4, n.valueKwh * scale), 0) +
      Math.max(0, colNodes.length - 1) * NODE_GAP;
    let cursorY = PAD_TOP + (innerH - totalHeight) / 2;

    for (const n of colNodes) {
      const h = Math.max(4, n.valueKwh * scale);
      const pn: PositionedNode = {
        ...n,
        x: COL_X[col],
        y: cursorY,
        w: NODE_W,
        h,
      };
      positionedNodes.set(n.id, pn);
      nodes.push(pn);
      cursorY += h + NODE_GAP;
    }
  }

  // Track cumulative source and target offsets per node so ribbons never cross awkwardly.
  const sourceOffset = new Map<string, number>();
  const targetOffset = new Map<string, number>();
  const links: PositionedLink[] = [];

  for (const l of data.links) {
    const src = positionedNodes.get(l.source);
    const tgt = positionedNodes.get(l.target);
    if (!src || !tgt) continue;

    const srcUsed = sourceOffset.get(src.id) ?? 0;
    const tgtUsed = targetOffset.get(tgt.id) ?? 0;
    const srcThick =
      src.valueKwh > 0 ? (l.valueKwh / src.valueKwh) * src.h : 0;
    const tgtThick =
      tgt.valueKwh > 0 ? (l.valueKwh / tgt.valueKwh) * tgt.h : 0;

    const sy0 = src.y + srcUsed;
    const sy1 = sy0 + srcThick;
    const ty0 = tgt.y + tgtUsed;
    const ty1 = ty0 + tgtThick;

    sourceOffset.set(src.id, srcUsed + srcThick);
    targetOffset.set(tgt.id, tgtUsed + tgtThick);

    const x0 = src.x + src.w;
    const x1 = tgt.x;
    const mx = (x0 + x1) / 2;

    const d = [
      `M ${x0.toFixed(1)} ${sy0.toFixed(1)}`,
      `C ${mx.toFixed(1)} ${sy0.toFixed(1)}, ${mx.toFixed(1)} ${ty0.toFixed(1)}, ${x1.toFixed(1)} ${ty0.toFixed(1)}`,
      `L ${x1.toFixed(1)} ${ty1.toFixed(1)}`,
      `C ${mx.toFixed(1)} ${ty1.toFixed(1)}, ${mx.toFixed(1)} ${sy1.toFixed(1)}, ${x0.toFixed(1)} ${sy1.toFixed(1)}`,
      "Z",
    ].join(" ");

    links.push({
      ...l,
      d,
      thickness: Math.min(srcThick, tgtThick),
    });
  }

  return { data, nodes, links };
}

const STATUS_LABEL: Record<EnergyBalance["status"], string> = {
  balanced: "Balanced (≤ 2% residual)",
  minor_gap: "Minor gap (2–5% residual)",
  imbalanced: "Imbalanced — QA fail",
  missing_supply: "Missing supply data",
};

export function EnergySankey({
  balance,
  title,
  compact = false,
}: {
  balance: EnergyBalance;
  title: string;
  compact?: boolean;
}) {
  const { data, nodes, links } = useMemo(() => layoutSankey(balance), [balance]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showTable, setShowTable] = useState(false);

  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedId) ?? null,
    [nodes, selectedId],
  );
  const selectedLink = useMemo(
    () => links.find((l) => l.id === selectedId) ?? null,
    [links, selectedId],
  );

  if (data.nodes.length === 0) {
    return (
      <div className="pf-note-box">
        No supply energy recorded for this selection. Enter grid, solar
        self-consumption, or DG kWh to render the feeder energy flow diagram.
      </div>
    );
  }

  const residualTone =
    balance.status === "balanced"
      ? ""
      : balance.status === "minor_gap"
        ? "warn"
        : "fail";

  return (
    <div>
      {!compact && (
        <dl className="pf-balance-summary">
          <div className="pf-mini-stat">
            <dt>Total supply (boundary)</dt>
            <dd>{num(balance.totalSupplyKwh)} kWh</dd>
          </div>
          <div className="pf-mini-stat">
            <dt>Sub-metered feeders</dt>
            <dd>{num(balance.subMeteredKwh)} kWh</dd>
          </div>
          <div className={`pf-mini-stat ${residualTone}`}>
            <dt>
              {balance.residualKwh < 0
                ? "Over-metered discrepancy"
                : "Unmetered / dist. loss"}
            </dt>
            <dd>
              {balance.residualKwh < 0 ? "−" : ""}
              {num(Math.abs(balance.residualKwh))} kWh
              {balance.absResidualPct !== null
                ? ` (${num(balance.absResidualPct, 1)}%)`
                : ""}
            </dd>
          </div>
          <div className={`pf-mini-stat ${residualTone}`}>
            <dt>Balance closure</dt>
            <dd>
              {balance.closurePct !== null ? `${num(balance.closurePct, 1)}%` : "—"}
            </dd>
          </div>
        </dl>
      )}

      <div
        className="pf-bar-head"
        style={{ marginBottom: 8 }}
      >
        <span className={`pf-badge ${balance.status}`}>
          {balance.status === "balanced" ? (
            <CheckCircle2 size={12} />
          ) : (
            <AlertTriangle size={12} />
          )}
          {STATUS_LABEL[balance.status]}
        </span>
        <span className="pf-cell-sub" style={{ margin: 0 }}>
          {data.conserved
            ? "Flow check passed: every bus node conserves kWh exactly."
            : "Warning: numerical flow conservation check failed."}
        </span>
      </div>

      <div className="pf-sankey-wrap">
        <svg
          className="pf-sankey-svg"
          viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
          role="img"
          aria-label={`Energy flow Sankey diagram for ${title}. Supply ${num(balance.totalSupplyKwh)} kWh, sub-metered ${num(balance.subMeteredKwh)} kWh, status ${STATUS_LABEL[balance.status]}.`}
        >
          <g fill="#6b6e67" fontSize="10" fontWeight="700">
            <text x={COL_X[0] + NODE_W / 2} y="16" textAnchor="middle">
              SUPPLY
            </text>
            <text x={COL_X[1] + NODE_W / 2} y="16" textAnchor="middle">
              PLANT BUS
            </text>
            <text x={COL_X[2] + NODE_W / 2} y="16" textAnchor="middle">
              FEEDERS
            </text>
            <text x={COL_X[3] + NODE_W / 2} y="16" textAnchor="middle">
              END-USE
            </text>
          </g>

          <g>
            {links.map((l) => {
              const isSelected = selectedId === l.id;
              const isConnected =
                selectedNode !== null &&
                (l.source === selectedNode.id || l.target === selectedNode.id);
              const dimmed =
                selectedId !== null && !isSelected && !isConnected;
              return (
                <path
                  key={l.id}
                  d={l.d}
                  fill={l.color}
                  fillOpacity={
                    dimmed ? 0.1 : isSelected || isConnected ? 0.52 : 0.3
                  }
                  stroke={l.isFlagged ? "#a62323" : "none"}
                  strokeDasharray={l.isFlagged ? "4 3" : undefined}
                  strokeWidth={l.isFlagged ? 1 : 0}
                  className="pf-sankey-link"
                  onMouseEnter={() => {
                    if (!compact) setSelectedId(l.id);
                  }}
                  onClick={() => {
                    if (!compact) {
                      setSelectedId(selectedId === l.id ? null : l.id);
                    }
                  }}
                >
                  <title>
                    {num(l.valueKwh)} kWh ({pct(l.shareOfBus, 1)} of bus)
                  </title>
                </path>
              );
            })}
          </g>

          <g>
            {nodes.map((n) => {
              const labelOnLeft = n.column === 0;
              const labelOnRight = n.column === 3;
              const textAnchor = labelOnLeft
                ? "end"
                : labelOnRight
                  ? "start"
                  : "middle";
              const tx = labelOnLeft
                ? n.x - 8
                : labelOnRight
                  ? n.x + n.w + 8
                  : n.x + n.w / 2;
              const ty =
                n.column === 1
                  ? Math.max(PAD_TOP + 12, n.y - 6)
                  : n.y + n.h / 2 - 4;
              const labelY2 = ty + 12;

              // Place feeder labels slightly left of column 2 node for clear breathing room.
              const isFeeder = n.column === 2;
              const fTx = isFeeder ? n.x - 7 : tx;
              const fAnchor = isFeeder ? "end" : textAnchor;
              const fTy = n.y + n.h / 2 - 3;

              return (
                <g
                  key={n.id}
                  className="pf-sankey-node"
                  role={compact ? undefined : "button"}
                  tabIndex={compact ? undefined : 0}
                  aria-label={`${n.label}: ${num(n.valueKwh)} kWh (${pct(n.shareOfBus, 1)} of bus)`}
                  onFocus={() => {
                    if (!compact) setSelectedId(n.id);
                  }}
                  onClick={() => {
                    if (!compact) {
                      setSelectedId(selectedId === n.id ? null : n.id);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (
                      !compact &&
                      (e.key === "Enter" || e.key === " ")
                    ) {
                      e.preventDefault();
                      setSelectedId(selectedId === n.id ? null : n.id);
                    }
                  }}
                >
                  <rect
                    x={n.x}
                    y={n.y}
                    width={n.w}
                    height={n.h}
                    rx={3}
                    fill={n.color}
                    stroke={selectedId === n.id ? "#3dcd58" : "#ffffff"}
                    strokeWidth={selectedId === n.id ? 2.5 : 1}
                  />
                  {n.column === 1 ? (
                    <text
                      x={n.x + n.w / 2}
                      y={n.y + n.h + 14}
                      textAnchor="middle"
                      fontSize="10"
                      fontWeight="650"
                      fill="#1b2a21"
                    >
                      {num(n.valueKwh)} kWh
                    </text>
                  ) : (
                    <>
                      <text
                        x={isFeeder ? fTx : tx}
                        y={isFeeder ? fTy : ty}
                        textAnchor={fAnchor}
                        fontSize="10.5"
                        fontWeight="650"
                        fill={n.role === "gap_in" ? "#a62323" : "#18241d"}
                      >
                        {n.label}
                      </text>
                      <text
                        x={isFeeder ? fTx : tx}
                        y={isFeeder ? fTy + 12 : labelY2}
                        textAnchor={fAnchor}
                        fontSize="9.5"
                        fill="#5d625b"
                      >
                        {num(n.valueKwh)} kWh · {pct(n.shareOfBus, 1)}
                      </text>
                    </>
                  )}
                </g>
              );
            })}
          </g>
        </svg>
      </div>

      {!compact && (
        <>
          <div className="pf-sankey-inspector" aria-live="polite">
            <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
              <Info size={14} />
              {selectedNode ? (
                <span>
                  <strong>{selectedNode.label}</strong>:{" "}
                  {num(selectedNode.valueKwh)} kWh (
                  {pct(selectedNode.shareOfBus, 1)} of balancing bus)
                </span>
              ) : selectedLink ? (
                <span>
                  Flow segment: <strong>{num(selectedLink.valueKwh)} kWh</strong>{" "}
                  ({pct(selectedLink.shareOfBus, 1)} of balancing bus)
                  {selectedLink.isFlagged
                    ? " — flagged reconciliation gap."
                    : ""}
                </span>
              ) : (
                <span>
                  Select or focus any node or ribbon to inspect exact kWh and
                  bus share.
                </span>
              )}
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              {selectedId && (
                <button onClick={() => setSelectedId(null)}>Clear</button>
              )}
              <button
                className="pf-no-print"
                aria-expanded={showTable}
                onClick={() => setShowTable((v) => !v)}
              >
                {showTable ? "Hide flow table" : "View flow table"}
              </button>
            </div>
          </div>

          {balance.residualKwh < 0 && (
            <p className="pf-feedback err" role="alert">
              Sub-metered feeders exceed total supply by{" "}
              {num(Math.abs(balance.residualKwh))} kWh (
              {num(balance.absResidualPct ?? 0, 1)}%). A synthetic red{" "}
              <strong>Over-metered gap (QA)</strong> inflow is shown so energy
              conservation stays honest until CT ratios, solar metering, or
              overlapping feeders are checked.
            </p>
          )}

          {showTable && (
            <div className="pf-table-wrap" style={{ marginTop: 12 }}>
              <table className="pf-table">
                <thead>
                  <tr>
                    <th>Category</th>
                    <th>Stream</th>
                    <th className="num">Energy (kWh)</th>
                    <th className="num">% of bus</th>
                  </tr>
                </thead>
                <tbody>
                  {nodes
                    .filter((n) => n.column === 0 || n.column === 2)
                    .map((n) => (
                      <tr key={n.id}>
                        <td>{n.column === 0 ? "Supply" : "Feeder / loss"}</td>
                        <td>{n.label}</td>
                        <td className="num">{num(n.valueKwh)}</td>
                        <td className="num">{pct(n.shareOfBus, 1)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
