import { useMemo, useCallback } from 'react';
import RouteMap from './RouteMap';
import { useAppContext } from '../context/AppContext';

const FLEET = [
  { id:'TN04-7821', status:'available', label:'En route',  cls:'border-[#0D7A51]/25 bg-[#E6F4EF] text-[#0D7A51]' },
  { id:'MH12-4456', status:'idle',      label:'Available', cls:'border-gray-200 bg-gray-50 text-gray-600'        },
  { id:'GJ05-8823', status:'offline',   label:'Offline',   cls:'border-gray-200 bg-gray-400 text-gray-400'        },
];

const MAX_CAPACITY = 2000;

export default function LogisticsPane() {
  const { routeBadge, isSolving, runSolver, routePlan } = useAppContext();

  const planned = routePlan?.planned ?? [];
  const { totalKg, loadPct, isOverCapacity } = useMemo(() => {
    const total = planned.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
    const largestOrder = planned.reduce((largest, item) => Math.max(largest, Number(item.quantity || 0)), 0);
    const pct = Math.round((largestOrder / MAX_CAPACITY) * 100);
    return {
      totalKg: total,
      loadPct: pct,
      isOverCapacity: (routePlan?.skipped ?? []).some((item) => item.reason.includes('capacity')),
    };
  }, [planned, routePlan]);

  const { nodeCount, estHours, estMins, estDist, stops } = useMemo(() => {
    const count = planned.length;
    const totalMinutes = planned.reduce((sum, item) => sum + Number(item.estimatedMinutes || 0), 0);
    const hours = Math.floor(totalMinutes / 60);
    const mins = totalMinutes % 60;
    const dist = planned.reduce((sum, item) => sum + Number(item.estimatedRoadKm || 0), 0);
    return {
      nodeCount: count,
      estHours: hours,
      estMins: mins,
      estDist: dist.toFixed(1),
      stops: planned.slice(0, 5).map((item) => `Order #${item.orderId}`),
    };
  }, [planned]);

  // ── Optimized: Stable Callback Handler ──
  const handleRunSolverClick = useCallback(() => {
    if (!isSolving) {
      runSolver();
    }
  }, [isSolving, runSolver]);

  const badgeStyles = {
    idle:      'bg-purple-50 text-purple-600 border-purple-100',
    optimized: 'bg-[#E6F4EF] text-[#0D7A51] border-[#0D7A51]/15',
    solving:   'bg-orange-50 text-orange-600 border-orange-100',
  };
  const badgeLabel = { idle:'Idle', optimized:'Plan Ready', solving:'Planning…' };

  return (
    <div className="hl-surface rounded-2xl p-5 sm:p-6 flex flex-col gap-5">

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-purple-600 to-violet-700 flex items-center justify-center shrink-0 shadow-sm">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
              <rect x="1" y="3" width="15" height="13"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/>
            </svg>
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900 leading-tight">Logistics &amp; Route Control</h2>
            <p className="text-xs text-slate-500 mt-0.5">OSRM driving-route estimator · capacity &amp; fleet overview</p>
          </div>
        </div>
        <span id="route-badge" className={`text-[0.68rem] font-bold uppercase tracking-wider px-3 py-1 rounded-full border ${badgeStyles[routeBadge] || badgeStyles.idle}`}>
          {badgeLabel[routeBadge] || 'Idle'}
        </span>
      </div>

      {/* Responsive Split: Map Left, Controls Right */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-6">
          <RouteMap />
        </div>

        <div className="lg:col-span-6 flex flex-col gap-4">
          {/* Dynamic Truck Load Meter */}
          <div className={`border rounded-2xl p-4 flex flex-col gap-2.5 transition-all ${
            isOverCapacity ? 'bg-red-50/70 border-red-200' : 'bg-slate-50 border-slate-200/80'
          }`}>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke={isOverCapacity ? '#DC2626' : '#0D7A51'} strokeWidth="2.4">
                  <rect x="1" y="3" width="15" height="13"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/>
                </svg>
                Largest planned order · {MAX_CAPACITY.toLocaleString('en-IN')} kg capacity
              </div>
              <span className={`text-xl font-extrabold tabular-nums ${isOverCapacity ? 'text-red-600' : 'text-[#0D7A51]'}`}>
                {loadPct}%
              </span>
            </div>

            <div className="h-2.5 bg-slate-200 rounded-full overflow-hidden relative">
              <div
                className={`h-full rounded-full relative overflow-hidden transition-all duration-700 ${
                  isOverCapacity ? 'bg-red-500' : 'bg-gradient-to-r from-[#0F9361] to-[#0D7A51]'
                }`}
                style={{ width: `${Math.min(loadPct, 100)}%` }}
              >
                <div className="shimmer-bar absolute inset-0" />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-600 font-mono tabular-nums">
                {totalKg.toLocaleString()} kg across {planned.length} order(s)
              </span>
              <span className={`font-semibold ${isOverCapacity ? 'text-red-600 font-bold' : 'text-[#0D7A51]'}`}>
                {isOverCapacity ? '⚠️ Exceeds capacity' : `${loadPct}% peak utilization`}
              </span>
            </div>
          </div>

          {/* Route Estimate Summary */}
          <div className="rounded-2xl border p-4 flex flex-col gap-3"
            style={{ background:'linear-gradient(135deg,#faf5ff,#f5f3ff)', borderColor:'rgba(124,58,237,0.18)' }}>
            <div className="flex items-center gap-2 text-xs font-bold text-purple-700">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>
              Route Estimate Summary
              <span className="ml-auto text-[0.68rem] font-bold px-2.5 py-0.5 rounded-full bg-white text-purple-700 border border-purple-200">
                Stops: {nodeCount}
              </span>
            </div>

            <div className="grid grid-cols-2 divide-x divide-purple-200/70">
              {[
                { val:`${estHours}h ${estMins}m`, label:'Estimated transit time' },
                { val:`${estDist} km`, label:'Total route distance' },
              ].map((m) => (
                <div key={m.label} className="px-3 first:pl-0">
                  <p className="text-base font-extrabold text-slate-900 leading-none tabular-nums">{m.val}</p>
                  <p className="text-[0.68rem] text-slate-600 mt-1">{m.label}</p>
                </div>
              ))}
            </div>

            {!!stops.length && (
              <div className="overflow-x-auto pb-1">
                <div className="flex items-center min-w-[260px]">
                  {stops.map((stop, i, arr) => (
                    <div key={`${stop}-${i}`} className="flex items-center flex-1 last:flex-none">
                      <div className={`w-2.5 h-2.5 rounded-full border-2 shrink-0 ${
                        i === 0 ? 'bg-[#0D7A51] border-[#0D7A51]' :
                        i === arr.length - 1 ? 'bg-blue-600 border-blue-600' :
                        'bg-white border-[#0D7A51]'}`} />
                      {i < arr.length - 1 && <div className="flex-1 h-0.5" style={{ background:'linear-gradient(90deg,#0D7A51,#0F9361)' }} />}
                    </div>
                  ))}
                </div>
                <div className="flex justify-between gap-3 mt-1.5 min-w-[260px]">
                  {stops.map((s, i) => (
                    <span key={`${s}-${i}`} className="text-[0.65rem] font-semibold text-slate-600 whitespace-nowrap">{s}</span>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* CTA Button */}
          <button
            id="solver-btn"
            onClick={handleRunSolverClick}
            disabled={isSolving}
            className="w-full rounded-xl py-3.5 text-sm font-bold text-white flex items-center justify-center gap-2 transition-all hover:brightness-105 active:scale-[0.98] disabled:opacity-80 disabled:cursor-not-allowed"
            style={{ background:'linear-gradient(135deg,#7C3AED,#6D28D9)', boxShadow:'0 6px 18px rgba(124,58,237,0.28)' }}
          >
            {isSolving ? (
              <>
                <svg className="solver-ring w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>
                Estimating delivery routes…
              </>
            ) : (
              <>
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/>
                </svg>
                Plan Eligible Delivery Estimates
              </>
            )}
          </button>

          {/* Fleet & Method Notes */}
          <div className="rounded-xl border border-amber-200/80 bg-amber-50/70 p-3 text-xs text-amber-900 leading-relaxed">
            Distances &amp; durations come from the configured OSRM driving router; sequence uses a nearest-next-farm heuristic.
          </div>

          <div className="flex flex-col gap-1.5">
            <p className="text-[0.68rem] font-semibold text-slate-500 uppercase tracking-wider">Fleet status (illustrative placeholders)</p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {FLEET.map(f => (
                <div key={f.id} className={`flex items-center gap-2 border rounded-xl px-3 py-2 text-xs font-medium ${f.cls}`}>
                  <span>🚚</span>
                  <div className="min-w-0">
                    <p className="font-mono font-bold truncate">{f.id}</p>
                    <p className="text-[0.65rem] opacity-85">{f.label}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

    </div>
  );
}
