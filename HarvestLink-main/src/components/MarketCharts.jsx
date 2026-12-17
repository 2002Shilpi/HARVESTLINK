import { useState } from 'react';

const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function fmtInr(val) {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return 'N/A';
  return `₹${Number(val).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function niceTicks(minVal, maxVal, count = 4) {
  if (!Number.isFinite(minVal) || !Number.isFinite(maxVal)) return [0];
  if (minVal === maxVal) {
    const base = minVal;
    return [Math.max(0, base * 0.85), base, base * 1.15];
  }
  const span = maxVal - minVal;
  const pad = span * 0.1;
  const lo = Math.max(0, minVal - pad);
  const hi = maxVal + pad;
  const step = (hi - lo) / (count - 1);
  return Array.from({ length: count }, (_, i) => lo + i * step);
}

/**
 * Horizontal stacked breakdown comparing Net Return vs Transport Cost for top verified markets.
 */
export function NetReturnComparisonChart({ markets = [], quantity = 100 }) {
  const [hoveredId, setHoveredId] = useState(null);
  const rows = markets.slice(0, 6);
  if (!rows.length) return null;

  const enriched = rows.map((m, idx) => {
    const net = Math.max(0, Number(m.estimatedNetReturn || 0));
    const transport = Math.max(0, Number(m.transportCost || 0));
    const gross = Number(m.modalPrice || 0) * Number(quantity || 0);
    return {
      ...m,
      rank: idx + 1,
      net,
      transport,
      gross: gross > 0 ? gross : net + transport,
    };
  });

  const maxGross = Math.max(...enriched.map((r) => r.gross), 1);
  const active = enriched.find((r) => r.marketId === hoveredId) ?? enriched[0];

  return (
    <div className="mb-5 rounded-2xl border border-emerald-200/80 bg-gradient-to-br from-emerald-50/50 via-white to-slate-50/60 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div>
          <p className="text-xs font-extrabold text-slate-900">
            Net Return vs. Transport Deduction (Top {enriched.length} Mandis)
          </p>
          <p className="text-[11px] text-slate-500">
            Gross value = Est. Net Return (emerald) + Est. Transport Cost (amber)
          </p>
        </div>
        {active && (
          <span className="rounded-full border border-emerald-200 bg-white px-3 py-1 text-[11px] font-bold text-slate-800 tabular-nums shadow-xs">
            #{active.rank} {active.market}: <span className="text-[#0D7A51]">{fmtInr(active.net)}</span> net
            <span className="text-slate-400"> · </span>
            <span className="text-amber-700">−{fmtInr(active.transport)}</span> ({active.distanceKm} km)
          </span>
        )}
      </div>

      <div className="space-y-2.5">
        {enriched.map((row) => {
          const netPct = Math.max(2, (row.net / maxGross) * 100);
          const transPct = Math.max(0, (row.transport / maxGross) * 100);
          const isSelected = active?.marketId === row.marketId;
          return (
            <div
              key={row.marketId}
              onMouseEnter={() => setHoveredId(row.marketId)}
              onClick={() => setHoveredId(row.marketId)}
              className={`cursor-pointer rounded-xl px-2.5 py-1.5 transition-colors ${
                isSelected ? 'bg-emerald-50/80' : 'hover:bg-slate-50'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-[11px] mb-1">
                <span className="font-bold text-slate-800 truncate">
                  {row.rank}. {row.market} <span className="font-normal text-slate-500">({row.district})</span>
                </span>
                <span className="font-extrabold text-[#0D7A51] tabular-nums shrink-0">
                  {fmtInr(row.estimatedNetReturn)}
                </span>
              </div>
              <div className="h-3.5 w-full rounded-full bg-slate-100 overflow-hidden flex">
                <div
                  className="h-full bg-gradient-to-r from-[#0F9361] to-[#0D7A51] transition-all duration-500"
                  style={{ width: `${Math.min(100, netPct)}%` }}
                  title={`Est. Net Return: ${fmtInr(row.estimatedNetReturn)}`}
                />
                {transPct > 0.5 && (
                  <div
                    className="h-full bg-amber-400/90 border-l border-white/70 transition-all duration-500"
                    style={{ width: `${Math.min(Math.max(0, 100 - netPct), transPct)}%` }}
                    title={`Est. Transport Cost: ${fmtInr(row.transportCost)}`}
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-3 pt-2.5 border-t border-slate-200/70 flex flex-wrap items-center gap-4 text-[11px] font-semibold text-slate-600">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm bg-[#0D7A51]" /> Est. Net Return
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm bg-amber-400" /> Est. Transport Cost
        </span>
      </div>
    </div>
  );
}

/**
 * Interactive SVG line & area chart for historical official price series.
 */
export function PriceHistoryChart({ crop, points = [], interval = 'daily' }) {
  const [hoverIdx, setHoverIdx] = useState(null);
  if (!points.length) return null;

  const W = 680;
  const H = 200;
  const pad = { left: 52, right: 18, top: 18, bottom: 30 };
  const innerW = W - pad.left - pad.right;
  const innerH = H - pad.top - pad.bottom;

  const values = points.map((p) => Number(p.average));
  const minVal = Math.min(...values);
  const maxVal = Math.max(...values);
  const ticks = niceTicks(minVal, maxVal, 4);
  const yMin = ticks[0];
  const yMax = ticks[ticks.length - 1];
  const ySpan = Math.max(yMax - yMin, 0.5);

  const coords = points.map((p, i) => {
    const x = points.length === 1 ? pad.left + innerW / 2 : pad.left + (i / (points.length - 1)) * innerW;
    const y = pad.top + ((yMax - Number(p.average)) / ySpan) * innerH;
    return { ...p, x, y };
  });

  const linePath = coords.map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L${coords[coords.length - 1].x.toFixed(1)},${(pad.top + innerH).toFixed(1)} L${coords[0].x.toFixed(1)},${(pad.top + innerH).toFixed(1)} Z`;

  const active = hoverIdx !== null ? coords[hoverIdx] : coords[coords.length - 1];

  return (
    <div className="rounded-2xl border border-emerald-200/80 bg-gradient-to-b from-emerald-50/60 to-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
        <p className="text-xs font-extrabold text-emerald-950">
          {interval[0].toUpperCase() + interval.slice(1)} Modal Price Trajectory · {crop} (latest {points.length} periods)
        </p>
        {active && (
          <span className="text-xs font-bold text-[#0D7A51] tabular-nums">
            {active.date} · ₹{Number(active.average).toFixed(2)}/kg
          </span>
        )}
      </div>

      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto overflow-visible" role="img" aria-label={`${crop} official ${interval} modal price chart`}>
        <defs>
          <linearGradient id="hlHistArea" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#10B981" stopOpacity="0.30" />
            <stop offset="100%" stopColor="#10B981" stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {/* Horizontal gridlines + Y ticks */}
        {ticks.map((tick, idx) => {
          const y = pad.top + ((yMax - tick) / ySpan) * innerH;
          return (
            <g key={idx}>
              <line x1={pad.left} y1={y} x2={W - pad.right} y2={y} stroke="#e2e8f0" strokeDasharray="3 3" />
              <text x={pad.left - 8} y={y + 3.5} textAnchor="end" fontSize="10" fill="#64748b" fontFamily="Inter,sans-serif">
                ₹{tick.toFixed(1)}
              </text>
            </g>
          );
        })}

        {/* Area & Line */}
        {coords.length > 1 && <path d={areaPath} fill="url(#hlHistArea)" />}
        {coords.length > 1 && <path d={linePath} fill="none" stroke="#0D7A51" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />}

        {/* Vertical Hover Guide */}
        {active && (
          <line x1={active.x} y1={pad.top} x2={active.x} y2={pad.top + innerH} stroke="#0D7A51" strokeWidth="1" strokeDasharray="3 3" opacity="0.5" />
        )}

        {/* Data points & hit zones */}
        {coords.map((pt, i) => {
          const isHovered = active === pt;
          return (
            <g key={pt.date} onMouseEnter={() => setHoverIdx(i)} onMouseLeave={() => setHoverIdx(null)} className="cursor-pointer">
              <rect x={pt.x - innerW / Math.max(coords.length * 2, 2)} y={pad.top} width={innerW / Math.max(coords.length, 1)} height={innerH} fill="transparent" />
              <circle
                cx={pt.x}
                cy={pt.y}
                r={isHovered ? 5 : 2.6}
                fill={isHovered ? '#F59E0B' : '#0D7A51'}
                stroke="#ffffff"
                strokeWidth="1.5"
              />
            </g>
          );
        })}

        {/* X axis boundary labels */}
        <text x={pad.left} y={H - 6} textAnchor="start" fontSize="10" fill="#64748b">{coords[0]?.date}</text>
        {coords.length > 2 && (
          <text x={coords[Math.floor(coords.length / 2)].x} y={H - 6} textAnchor="middle" fontSize="10" fill="#94a3b8">
            {coords[Math.floor(coords.length / 2)]?.date}
          </text>
        )}
        <text x={W - pad.right} y={H - 6} textAnchor="end" fontSize="10" fill="#64748b">{coords[coords.length - 1]?.date}</text>
      </svg>
    </div>
  );
}

/**
 * Combined recent official trend + multi-step Python ML forecast line + shaded uncertainty band.
 */
export function ForecastFanChart({ crop, historyPoints = [], trajectory = [], modelLabel }) {
  const [hoverKey, setHoverKey] = useState(null);
  if (!trajectory.length) return null;

  const recentActuals = historyPoints.slice(-12).map((p) => ({
    key: `act-${p.date}`,
    kind: 'actual',
    date: p.date,
    value: Number(p.average),
    lower: Number(p.average),
    upper: Number(p.average),
  }));

  const futurePoints = trajectory.map((step) => ({
    key: `fc-${step.step}`,
    kind: 'forecast',
    step: step.step,
    date: step.targetDate,
    value: Number(step.estimate),
    lower: Number(step.lower),
    upper: Number(step.upper),
  }));

  const combined = [...recentActuals, ...futurePoints];
  const W = 680;
  const H = 215;
  const pad = { left: 52, right: 20, top: 20, bottom: 32 };
  const innerW = W - pad.left - pad.right;
  const innerH = H - pad.top - pad.bottom;

  const allVals = combined.flatMap((p) => [p.value, p.lower, p.upper]).filter(Number.isFinite);
  const ticks = niceTicks(Math.min(...allVals), Math.max(...allVals), 4);
  const yMin = ticks[0];
  const yMax = ticks[ticks.length - 1];
  const ySpan = Math.max(yMax - yMin, 0.5);

  const projectY = (v) => pad.top + ((yMax - v) / ySpan) * innerH;
  const pts = combined.map((p, i) => ({
    ...p,
    x: combined.length === 1 ? pad.left + innerW / 2 : pad.left + (i / (combined.length - 1)) * innerW,
    y: projectY(p.value),
    yLow: projectY(p.lower),
    yHigh: projectY(p.upper),
  }));

  const actualPts = pts.filter((p) => p.kind === 'actual');
  const fcPts = pts.filter((p) => p.kind === 'forecast');
  const bridgePts = actualPts.length ? [actualPts[actualPts.length - 1], ...fcPts] : fcPts;

  const actualLine = actualPts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const fcLine = bridgePts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

  // Confidence polygon from upper bounds forward, lower bounds backward
  const bandPts = actualPts.length ? [actualPts[actualPts.length - 1], ...fcPts] : fcPts;
  const bandPolygon = [
    ...bandPts.map((p) => `${p.x.toFixed(1)},${p.yHigh.toFixed(1)}`),
    ...[...bandPts].reverse().map((p) => `${p.x.toFixed(1)},${p.yLow.toFixed(1)}`),
  ].join(' ');

  const dividerX = actualPts.length && fcPts.length ? (actualPts[actualPts.length - 1].x + fcPts[0].x) / 2 : null;
  const active = pts.find((p) => p.key === hoverKey) ?? fcPts[fcPts.length - 1];

  return (
    <div className="rounded-2xl border border-violet-200/80 bg-gradient-to-b from-violet-50/50 via-white to-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
        <div>
          <p className="text-xs font-extrabold text-slate-900">
            Actual Trend + Predicted Price Cone ({crop})
          </p>
          <p className="text-[11px] text-slate-500">
            Solid green = recent official modal averages · Dashed violet + shaded band = {modelLabel || 'ML forecast'} uncertainty range
          </p>
        </div>
        {active && (
          <span className="rounded-full border border-violet-200 bg-white px-3 py-1 text-[11px] font-bold text-slate-900 tabular-nums">
            {active.kind === 'forecast' ? `Step +${active.step} (${active.date})` : active.date}:{' '}
            <span className={active.kind === 'forecast' ? 'text-violet-700' : 'text-[#0D7A51]'}>
              {fmtInr(active.value)}/kg
            </span>
            {active.kind === 'forecast' && (
              <span className="text-slate-500 font-semibold"> ({fmtInr(active.lower)}–{fmtInr(active.upper)})</span>
            )}
          </span>
        )}
      </div>

      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto overflow-visible" role="img" aria-label={`${crop} ML price forecast chart with uncertainty range`}>
        {ticks.map((tick, idx) => {
          const y = projectY(tick);
          return (
            <g key={idx}>
              <line x1={pad.left} y1={y} x2={W - pad.right} y2={y} stroke="#e2e8f0" strokeDasharray="3 3" />
              <text x={pad.left - 8} y={y + 3.5} textAnchor="end" fontSize="10" fill="#64748b">
                ₹{tick.toFixed(1)}
              </text>
            </g>
          );
        })}

        {dividerX !== null && (
          <g>
            <line x1={dividerX} y1={pad.top} x2={dividerX} y2={pad.top + innerH} stroke="#8b5cf6" strokeWidth="1.2" strokeDasharray="4 4" opacity="0.65" />
            <text x={dividerX + 6} y={pad.top + 10} fontSize="9.5" fontWeight="700" fill="#6d28d9">Forecast →</text>
          </g>
        )}

        {bandPts.length > 1 && (
          <polygon points={bandPolygon} fill="#8b5cf6" opacity="0.16" />
        )}
        {actualPts.length > 1 && (
          <path d={actualLine} fill="none" stroke="#0D7A51" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        )}
        {bridgePts.length > 1 && (
          <path d={fcLine} fill="none" stroke="#7C3AED" strokeWidth="2.6" strokeDasharray="6 4" strokeLinecap="round" strokeLinejoin="round" />
        )}

        {pts.map((p) => {
          const isHovered = active?.key === p.key;
          const color = p.kind === 'forecast' ? '#7C3AED' : '#0D7A51';
          return (
            <g key={p.key} onMouseEnter={() => setHoverKey(p.key)} onMouseLeave={() => setHoverKey(null)} className="cursor-pointer">
              <circle cx={p.x} cy={p.y} r="10" fill="transparent" />
              <circle
                cx={p.x}
                cy={p.y}
                r={isHovered ? 5.5 : p.kind === 'forecast' ? 4 : 3}
                fill={isHovered ? '#F59E0B' : color}
                stroke="#ffffff"
                strokeWidth="1.6"
              />
            </g>
          );
        })}

        <text x={pad.left} y={H - 6} textAnchor="start" fontSize="10" fill="#64748b">{pts[0]?.date}</text>
        {fcPts[0] && (
          <text x={fcPts[0].x} y={H - 6} textAnchor="middle" fontSize="9.5" fontWeight="600" fill="#6d28d9">{fcPts[0].date}</text>
        )}
        <text x={W - pad.right} y={H - 6} textAnchor="end" fontSize="10" fontWeight="600" fill="#6d28d9">{pts[pts.length - 1]?.date}</text>
      </svg>
    </div>
  );
}

/**
 * 12-Month seasonal price curve highlighting peak and low months.
 */
export function SeasonalProfileChart({ monthly = [] }) {
  const [hoverMonth, setHoverMonth] = useState(null);
  if (!monthly.length) return null;

  const sorted = [...monthly].sort((a, b) => Number(a.month) - Number(b.month));
  const W = 680;
  const H = 185;
  const pad = { left: 52, right: 20, top: 18, bottom: 28 };
  const innerW = W - pad.left - pad.right;
  const innerH = H - pad.top - pad.bottom;

  const vals = sorted.map((m) => Number(m.averageModalPrice));
  const minVal = Math.min(...vals);
  const maxVal = Math.max(...vals);
  const ticks = niceTicks(minVal, maxVal, 4);
  const yMin = ticks[0];
  const yMax = ticks[ticks.length - 1];
  const ySpan = Math.max(yMax - yMin, 0.5);

  const pts = sorted.map((m, i) => ({
    ...m,
    label: MONTH_LABELS[Number(m.month) - 1] || `M${m.month}`,
    x: sorted.length === 1 ? pad.left + innerW / 2 : pad.left + (i / (sorted.length - 1)) * innerW,
    y: pad.top + ((yMax - Number(m.averageModalPrice)) / ySpan) * innerH,
  }));

  const linePath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L${pts[pts.length - 1].x.toFixed(1)},${(pad.top + innerH).toFixed(1)} L${pts[0].x.toFixed(1)},${(pad.top + innerH).toFixed(1)} Z`;

  const peakPt = pts.reduce((best, p) => (Number(p.averageModalPrice) > Number(best.averageModalPrice) ? p : best), pts[0]);
  const lowPt = pts.reduce((best, p) => (Number(p.averageModalPrice) < Number(best.averageModalPrice) ? p : best), pts[0]);
  const active = pts.find((p) => p.month === hoverMonth) ?? peakPt;

  return (
    <div className="mb-4 rounded-2xl border border-blue-200/80 bg-gradient-to-b from-blue-50/50 to-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
        <p className="text-xs font-extrabold text-blue-950">
          12-Month Seasonal Price Curve (Official Monthly Averages)
        </p>
        {active && (
          <span className="text-xs font-bold text-blue-700 tabular-nums">
            {active.label}: {fmtInr(active.averageModalPrice)}/kg
            <span className="text-slate-400 font-normal"> · Peak {peakPt.label} ({fmtInr(peakPt.averageModalPrice)}) / Low {lowPt.label} ({fmtInr(lowPt.averageModalPrice)})</span>
          </span>
        )}
      </div>

      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto overflow-visible" role="img" aria-label="12-month seasonal modal price curve">
        <defs>
          <linearGradient id="hlSeasonArea" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#3B82F6" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#3B82F6" stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {ticks.map((tick, idx) => {
          const y = pad.top + ((yMax - tick) / ySpan) * innerH;
          return (
            <g key={idx}>
              <line x1={pad.left} y1={y} x2={W - pad.right} y2={y} stroke="#e2e8f0" strokeDasharray="3 3" />
              <text x={pad.left - 8} y={y + 3.5} textAnchor="end" fontSize="10" fill="#64748b">₹{tick.toFixed(1)}</text>
            </g>
          );
        })}

        {pts.length > 1 && <path d={areaPath} fill="url(#hlSeasonArea)" />}
        {pts.length > 1 && <path d={linePath} fill="none" stroke="#2563EB" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />}

        {pts.map((p) => {
          const isPeak = p.month === peakPt.month;
          const isLow = p.month === lowPt.month;
          const isHovered = active?.month === p.month;
          return (
            <g key={p.month} onMouseEnter={() => setHoverMonth(p.month)} onMouseLeave={() => setHoverMonth(null)} className="cursor-pointer">
              <circle cx={p.x} cy={p.y} r="10" fill="transparent" />
              <circle
                cx={p.x}
                cy={p.y}
                r={isHovered ? 5.5 : isPeak || isLow ? 4.2 : 3}
                fill={isPeak ? '#0D7A51' : isLow ? '#F59E0B' : '#2563EB'}
                stroke="#ffffff"
                strokeWidth="1.6"
              />
              <text x={p.x} y={H - 6} textAnchor="middle" fontSize="9.5" fontWeight={isHovered ? '700' : '500'} fill="#64748b">
                {p.label}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
