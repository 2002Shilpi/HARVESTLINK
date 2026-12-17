import { useMemo, useCallback, useState, useEffect } from 'react';
import RouteMap from './RouteMap';
import { useAppContext } from '../context/AppContext';
import { useAuth } from '../context/AuthContext';

const MAX_CAPACITY = 2000;

const STATUS_BADGE = {
  in_transit: { label: 'In Transit', cls: 'border-orange-200 bg-orange-50 text-orange-700' },
  picked_up:  { label: 'Picked Up',  cls: 'border-blue-200 bg-blue-50 text-blue-700' },
  assigned:   { label: 'Assigned',   cls: 'border-purple-200 bg-purple-50 text-purple-700' },
  delivered:  { label: 'Delivered',  cls: 'border-[#0D7A51]/25 bg-[#E6F4EF] text-[#0D7A51]' },
  pending:    { label: 'Pending',    cls: 'border-slate-200 bg-slate-50 text-slate-600' },
  failed:     { label: 'Failed',     cls: 'border-red-200 bg-red-50 text-red-700' },
};

function formatPingAge(iso) {
  if (!iso) return 'No GPS ping';
  const diffMins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  if (diffMins < 1) return 'Just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  const hrs = Math.floor(diffMins / 60);
  return `${hrs}h ${diffMins % 60}m ago`;
}

export default function LogisticsPane() {
  const { user } = useAuth();
  const {
    routeBadge,
    isSolving,
    runSolver,
    routePlan,
    fleetTelemetry,
    postVehicleLocation,
    assignDeliveryVehicle,
    addToast,
  } = useAppContext();

  const [selectedOrderId, setSelectedOrderId] = useState('');
  const [vehicleNumber, setVehicleNumber] = useState('');
  const [driverName, setDriverName] = useState('');
  const [driverPhone, setDriverPhone] = useState('');
  const [gpsLat, setGpsLat] = useState('');
  const [gpsLng, setGpsLng] = useState('');
  const [gpsSpeed, setGpsSpeed] = useState('');
  const [isSendingGps, setIsSendingGps] = useState(false);

  useEffect(() => {
    if (!fleetTelemetry?.length) return;
    const current = fleetTelemetry.find((f) => String(f.orderId) === String(selectedOrderId))
      || fleetTelemetry.find((f) => f.deliveryStatus === 'in_transit')
      || fleetTelemetry[0];
    if (current && String(current.orderId) !== String(selectedOrderId)) {
      setSelectedOrderId(String(current.orderId));
      setVehicleNumber(current.vehicleNumber || '');
      setDriverName(current.driverName || '');
      setDriverPhone(current.driverPhone || '');
      setGpsLat(current.currentLat !== null && current.currentLat !== undefined ? String(current.currentLat) : '');
      setGpsLng(current.currentLng !== null && current.currentLng !== undefined ? String(current.currentLng) : '');
      setGpsSpeed(current.speedKmph !== null && current.speedKmph !== undefined ? String(current.speedKmph) : '0');
    }
  }, [fleetTelemetry, selectedOrderId]);

  const handleSelectOrder = (orderId) => {
    setSelectedOrderId(String(orderId));
    const item = fleetTelemetry.find((f) => String(f.orderId) === String(orderId));
    if (!item) return;
    setVehicleNumber(item.vehicleNumber || '');
    setDriverName(item.driverName || '');
    setDriverPhone(item.driverPhone || '');
    setGpsLat(item.currentLat !== null && item.currentLat !== undefined ? String(item.currentLat) : '');
    setGpsLng(item.currentLng !== null && item.currentLng !== undefined ? String(item.currentLng) : '');
    setGpsSpeed(item.speedKmph !== null && item.speedKmph !== undefined ? String(item.speedKmph) : '0');
  };

  const handleAssignVehicle = async (e) => {
    e.preventDefault();
    if (!selectedOrderId) return;
    setIsSendingGps(true);
    try {
      await assignDeliveryVehicle(selectedOrderId, { vehicleNumber, driverName, driverPhone });
    } catch (err) {
      addToast(`⚠️ ${err.message}`, 'error');
    } finally {
      setIsSendingGps(false);
    }
  };

  const handleManualPing = async (e) => {
    e.preventDefault();
    if (!selectedOrderId) return;
    setIsSendingGps(true);
    try {
      await postVehicleLocation(selectedOrderId, {
        lat: Number(gpsLat),
        lng: Number(gpsLng),
        speedKmph: gpsSpeed !== '' ? Number(gpsSpeed) : null,
        source: 'manual',
        vehicleNumber: vehicleNumber || undefined,
        driverName: driverName || undefined,
      });
    } catch (err) {
      addToast(`⚠️ ${err.message}`, 'error');
    } finally {
      setIsSendingGps(false);
    }
  };

  const handleDeviceGpsPing = () => {
    if (!selectedOrderId) return;
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      addToast('⚠️ Device Geolocation API is unavailable in this browser.', 'error');
      return;
    }
    setIsSendingGps(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const lat = Number(pos.coords.latitude.toFixed(6));
          const lng = Number(pos.coords.longitude.toFixed(6));
          const speedKmph = pos.coords.speed !== null && Number.isFinite(pos.coords.speed)
            ? Number((pos.coords.speed * 3.6).toFixed(1))
            : (gpsSpeed !== '' ? Number(gpsSpeed) : 0);
          setGpsLat(String(lat));
          setGpsLng(String(lng));
          setGpsSpeed(String(speedKmph));
          await postVehicleLocation(selectedOrderId, {
            lat,
            lng,
            speedKmph,
            headingDeg: pos.coords.heading !== null && Number.isFinite(pos.coords.heading) ? pos.coords.heading : undefined,
            source: 'gps_browser',
            vehicleNumber: vehicleNumber || undefined,
            driverName: driverName || undefined,
          });
        } catch (err) {
          addToast(`⚠️ ${err.message}`, 'error');
        } finally {
          setIsSendingGps(false);
        }
      },
      (err) => {
        setIsSendingGps(false);
        addToast(`⚠️ GPS permission failed: ${err.message}`, 'error');
      },
      { enableHighAccuracy: true, timeout: 10_000 }
    );
  };

  const planned = useMemo(() => {
    if (routePlan?.planned?.length > 0) return routePlan.planned;
    const active = (fleetTelemetry || []).filter((f) => f.deliveryStatus !== 'delivered');
    const source = active.length ? active : (fleetTelemetry || []);
    return source
      .filter((f) => f.routeDistanceKm !== null && f.routeDistanceKm !== undefined)
      .map((f) => ({
        orderId: f.orderId,
        quantity: Number(f.quantity || 0),
        estimatedRoadKm: Number(f.routeDistanceKm || 0),
        estimatedMinutes: Number(f.estimatedMinutes || 0),
      }));
  }, [routePlan, fleetTelemetry]);

  const selectedVehicle = useMemo(
    () => (fleetTelemetry || []).find((f) => String(f.orderId) === String(selectedOrderId)) || null,
    [fleetTelemetry, selectedOrderId]
  );

  const effectiveBadge = routePlan?.planned?.length > 0 || planned.length > 0 ? (isSolving ? 'solving' : 'optimized') : routeBadge;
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
        <span id="route-badge" className={`text-[0.68rem] font-bold uppercase tracking-wider px-3 py-1 rounded-full border ${badgeStyles[effectiveBadge] || badgeStyles.idle}`}>
          {badgeLabel[effectiveBadge] || 'Idle'}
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

          {/* Live Vehicle GPS Feed */}
          <div className="rounded-xl border border-amber-200/80 bg-amber-50/70 p-3 text-xs text-amber-900 leading-relaxed">
            Route distances and travel times come from OSRM road routing; vehicle positions reflect verified dispatch and GPS updates.
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <p className="text-[0.68rem] font-semibold text-slate-500 uppercase tracking-wider">
                Live Vehicle GPS Feed ({fleetTelemetry?.length || 0} active orders)
              </p>
              <span className="text-[0.65rem] font-semibold text-[#0D7A51]">Auto-polls every 12s</span>
            </div>

            {!fleetTelemetry?.length ? (
              <p className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-500">
                No confirmed orders awaiting dispatch telemetry yet.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {fleetTelemetry.map((v) => {
                  const badge = STATUS_BADGE[v.deliveryStatus] || STATUS_BADGE.pending;
                  const isSelected = String(v.orderId) === String(selectedOrderId);
                  return (
                    <button
                      type="button"
                      key={v.orderId}
                      onClick={() => handleSelectOrder(v.orderId)}
                      className={`text-left border rounded-xl p-3 text-xs transition-all ${
                        isSelected ? 'ring-2 ring-purple-500 border-purple-300 bg-purple-50/40' : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-extrabold text-slate-900">
                          🚚 {v.vehicleNumber || `Order #${v.orderId}`}
                        </span>
                        <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${badge.cls}`}>
                          {badge.label}
                        </span>
                      </div>
                      <p className="mt-1 font-semibold text-slate-700 truncate">
                        Order #{v.orderId} · {v.crop} ({v.quantity} kg)
                      </p>
                      <p className="text-[11px] text-slate-500 truncate">
                        {v.driverName ? `${v.driverName}${v.driverPhone ? ` · ${v.driverPhone}` : ''}` : `${v.farmerName} → ${v.buyerName}`}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1 text-[10px] font-mono text-slate-600 tabular-nums">
                        <span>
                          {v.currentLat !== null && v.currentLat !== undefined
                            ? `${Number(v.currentLat).toFixed(4)}, ${Number(v.currentLng).toFixed(4)}`
                            : 'Awaiting first ping'}
                        </span>
                        <span className="font-semibold text-slate-700">
                          {v.speedKmph !== null && v.speedKmph !== undefined ? `${Number(v.speedKmph).toFixed(0)} km/h` : ''}
                          {v.remainingKm !== null && v.remainingKm !== undefined ? ` · ${v.remainingKm} km left` : ''}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center justify-between text-[10px] text-slate-400">
                        <span>Source: {v.telemetrySource || 'manual'}</span>
                        <span>{formatPingAge(v.lastPingAt)}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {user?.role === 'logistics' && fleetTelemetry?.length > 0 && (
            <div className="rounded-2xl border border-slate-200 bg-slate-50/80 p-3.5 flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-extrabold text-slate-900">Dispatch &amp; Driver GPS Broadcast</p>
                <select
                  value={selectedOrderId}
                  onChange={(e) => handleSelectOrder(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800"
                >
                  {fleetTelemetry.map((v) => (
                    <option key={v.orderId} value={v.orderId}>
                      Order #{v.orderId} · {v.crop} ({v.vehicleNumber || 'Unassigned'})
                    </option>
                  ))}
                </select>
              </div>

              <form onSubmit={handleAssignVehicle} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="text"
                  required
                  value={vehicleNumber}
                  onChange={(e) => setVehicleNumber(e.target.value.toUpperCase())}
                  placeholder="Vehicle (MH12-8924)"
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono"
                />
                <input
                  type="text"
                  value={driverName}
                  onChange={(e) => setDriverName(e.target.value)}
                  placeholder="Driver name"
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                />
                <button
                  type="submit"
                  disabled={isSendingGps}
                  className="rounded-lg border border-purple-200 bg-purple-600 hover:bg-purple-700 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"
                >
                  Assign Vehicle
                </button>
              </form>

              <form onSubmit={handleManualPing} className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-slate-200/80">
                <input
                  type="number"
                  step="any"
                  required
                  value={gpsLat}
                  onChange={(e) => setGpsLat(e.target.value)}
                  placeholder="Lat (18.6380)"
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono"
                />
                <input
                  type="number"
                  step="any"
                  required
                  value={gpsLng}
                  onChange={(e) => setGpsLng(e.target.value)}
                  placeholder="Lng (73.8540)"
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono"
                />
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={gpsSpeed}
                  onChange={(e) => setGpsSpeed(e.target.value)}
                  placeholder="Speed km/h"
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono"
                />
                <button
                  type="submit"
                  disabled={isSendingGps}
                  className="rounded-lg bg-slate-800 hover:bg-slate-900 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"
                >
                  Post GPS Ping
                </button>
              </form>

              <button
                type="button"
                disabled={isSendingGps}
                onClick={handleDeviceGpsPing}
                className="w-full rounded-xl border border-[#0D7A51]/25 bg-[#E6F4EF] hover:bg-[#d5efe5] py-2 text-xs font-bold text-[#0D7A51] transition-colors disabled:opacity-50"
              >
                📡 Broadcast Live Device GPS (Browser Geolocation)
              </button>

              {selectedVehicle && (selectedVehicle.farmerLat || selectedVehicle.buyerLat || selectedVehicle.recentPings?.length > 0) && (
                <div className="pt-2 border-t border-slate-200/80 flex flex-col gap-2">
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="font-semibold text-slate-500">Load route coordinates into inputs:</span>
                    {selectedVehicle.farmerLat !== null && selectedVehicle.farmerLat !== undefined && (
                      <button
                        type="button"
                        onClick={() => {
                          setGpsLat(String(selectedVehicle.farmerLat));
                          setGpsLng(String(selectedVehicle.farmerLng));
                          setGpsSpeed('18');
                        }}
                        className="rounded-md border border-slate-200 bg-white hover:bg-slate-100 px-2 py-0.5 font-semibold text-slate-700"
                      >
                        Pickup ({selectedVehicle.farmerName?.split(' ')[0] || 'Origin'})
                      </button>
                    )}
                    {selectedVehicle.farmerLat !== null && selectedVehicle.buyerLat !== null && (
                      <button
                        type="button"
                        onClick={() => {
                          setGpsLat(((Number(selectedVehicle.farmerLat) + Number(selectedVehicle.buyerLat)) / 2).toFixed(4));
                          setGpsLng(((Number(selectedVehicle.farmerLng) + Number(selectedVehicle.buyerLng)) / 2).toFixed(4));
                          setGpsSpeed('46');
                        }}
                        className="rounded-md border border-slate-200 bg-white hover:bg-slate-100 px-2 py-0.5 font-semibold text-slate-700"
                      >
                        Mid-Route
                      </button>
                    )}
                    {selectedVehicle.buyerLat !== null && selectedVehicle.buyerLat !== undefined && (
                      <button
                        type="button"
                        onClick={() => {
                          setGpsLat(String(selectedVehicle.buyerLat));
                          setGpsLng(String(selectedVehicle.buyerLng));
                          setGpsSpeed('0');
                        }}
                        className="rounded-md border border-slate-200 bg-white hover:bg-slate-100 px-2 py-0.5 font-semibold text-slate-700"
                      >
                        Drop ({selectedVehicle.buyerName?.split(' ')[0] || 'Dest'})
                      </button>
                    )}
                  </div>

                  {selectedVehicle.recentPings?.length > 0 && (
                    <div className="rounded-lg bg-white border border-slate-200/80 p-2 text-[10px] font-mono text-slate-600 max-h-24 overflow-y-auto space-y-1">
                      <p className="font-sans font-bold text-slate-500 uppercase tracking-wider text-[9px]">
                        Recent GPS Breadcrumbs ({selectedVehicle.recentPings.length})
                      </p>
                      {selectedVehicle.recentPings.slice(0, 5).map((p, idx) => (
                        <div key={`${p.recordedAt}-${idx}`} className="flex items-center justify-between gap-2 tabular-nums">
                          <span>{Number(p.lat).toFixed(4)}, {Number(p.lng).toFixed(4)}</span>
                          <span>{p.speedKmph !== null && p.speedKmph !== undefined ? `${Number(p.speedKmph).toFixed(0)} km/h` : '—'} · {p.source}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

    </div>
  );
}
