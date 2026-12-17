import { useAppContext, HUB_COORDS, DEST_COORDS } from '../context/AppContext';

function buildCorridorBounds(coordsList) {
  const valid = coordsList.filter((p) => Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)));
  if (!valid.length) {
    return { minLat: 16.3, maxLat: 20.5, minLng: 72.5, maxLng: 76.3 };
  }
  const minLat = Math.min(...valid.map((p) => Number(p.lat)));
  const maxLat = Math.max(...valid.map((p) => Number(p.lat)));
  const minLng = Math.min(...valid.map((p) => Number(p.lng)));
  const maxLng = Math.max(...valid.map((p) => Number(p.lng)));
  const latSpan = Math.max(maxLat - minLat, 1.2);
  const lngSpan = Math.max(maxLng - minLng, 1.2);
  return {
    minLat: minLat - latSpan * 0.16,
    maxLat: maxLat + latSpan * 0.18,
    minLng: minLng - lngSpan * 0.16,
    maxLng: maxLng + lngSpan * 0.16,
  };
}

function projectPoint(lat, lng, bounds) {
  const nLat = Number(lat);
  const nLng = Number(lng);
  if (!Number.isFinite(nLat) || !Number.isFinite(nLng)) return null;
  const rawX = 46 + ((nLng - bounds.minLng) / Math.max(bounds.maxLng - bounds.minLng, 0.01)) * 288;
  const rawY = 30 + ((bounds.maxLat - nLat) / Math.max(bounds.maxLat - bounds.minLat, 0.01)) * 156;
  const outOfBounds = rawX < 18 || rawX > 362 || rawY < 16 || rawY > 202;
  return {
    x: Number(Math.min(342, Math.max(38, rawX)).toFixed(1)),
    y: Number(Math.min(188, Math.max(28, rawY)).toFixed(1)),
    outOfBounds,
  };
}

function reserveLabelSlot(placedBoxes, cx, preferredY, width = 56, height = 13) {
  const candidates = [preferredY, preferredY > 100 ? preferredY - 30 : preferredY + 26, preferredY - 16, preferredY + 16];
  for (const cy of candidates) {
    if (cy < 12 || cy > 206) continue;
    const x1 = cx - width / 2;
    const x2 = cx + width / 2;
    const y1 = cy - height / 2;
    const y2 = cy + height / 2;
    const overlaps = placedBoxes.some((b) => !(x2 < b.x1 || x1 > b.x2 || y2 < b.y1 || y1 > b.y2));
    if (!overlaps) {
      placedBoxes.push({ x1, x2, y1, y2 });
      return cy;
    }
  }
  return preferredY;
}

export default function RouteMap() {
  const { produceListings, fleetTelemetry, routeBadge, isSolving } = useAppContext();

  // Group farm listings by ~1 km grid cell so identical farms do not stack
  const farmClusters = [];
  const clusterIndex = new Map();
  for (const listing of produceListings || []) {
    const lat = Number(listing.lat);
    const lng = Number(listing.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const key = `${lat.toFixed(2)},${lng.toFixed(2)}`;
    if (clusterIndex.has(key)) {
      const idx = clusterIndex.get(key);
      farmClusters[idx].count += 1;
      farmClusters[idx].crops.add(listing.crop);
    } else {
      clusterIndex.set(key, farmClusters.length);
      farmClusters.push({
        id: listing.id || key,
        lat,
        lng,
        label: listing.farmerName ? listing.farmerName.split(' ')[0] : listing.crop,
        count: 1,
        crops: new Set([listing.crop].filter(Boolean)),
      });
    }
  }

  // Fit bounds around active corridor nodes (hubs, farms, order origins & buyer drop points)
  // so distant out-of-corridor pings do not compress Maharashtra markers.
  const corridorPoints = [
    { lat: HUB_COORDS.lat, lng: HUB_COORDS.lng },
    { lat: DEST_COORDS.lat, lng: DEST_COORDS.lng },
    ...farmClusters,
  ];
  for (const item of fleetTelemetry || []) {
    if (Number.isFinite(Number(item.farmerLat)) && Number.isFinite(Number(item.farmerLng))) {
      corridorPoints.push({ lat: Number(item.farmerLat), lng: Number(item.farmerLng) });
    }
    if (Number.isFinite(Number(item.buyerLat)) && Number.isFinite(Number(item.buyerLng))) {
      corridorPoints.push({ lat: Number(item.buyerLat), lng: Number(item.buyerLng) });
    }
  }

  const bounds = buildCorridorBounds(corridorPoints);
  const hubPt = projectPoint(HUB_COORDS.lat, HUB_COORDS.lng, bounds) || { x: HUB_COORDS.x, y: HUB_COORDS.y, outOfBounds: false };
  const destPt = projectPoint(DEST_COORDS.lat, DEST_COORDS.lng, bounds) || { x: DEST_COORDS.x, y: DEST_COORDS.y, outOfBounds: false };

  const mappedFarms = farmClusters
    .map((cluster) => {
      const pt = projectPoint(cluster.lat, cluster.lng, bounds);
      return pt ? { ...cluster, x: pt.x, y: pt.y } : null;
    })
    .filter(Boolean);

  const trackedVehicles = (fleetTelemetry || [])
    .map((item) => {
      const cur = projectPoint(item.currentLat, item.currentLng, bounds);
      const origin = projectPoint(item.farmerLat, item.farmerLng, bounds);
      const dest = projectPoint(item.buyerLat, item.buyerLng, bounds);
      const trailPoints = [...(item.recentPings || [])]
        .reverse()
        .map((p) => projectPoint(p.lat, p.lng, bounds))
        .filter((p) => p && !p.outOfBounds);
      return cur ? { ...item, ...cur, origin, dest, trailPoints } : null;
    })
    .filter(Boolean);

  // Reserve label boxes cleanly: Vehicles -> Hub/Dest -> Farms (skip overlapping duplicates)
  const placedLabels = [];
  const vehicleLayouts = trackedVehicles.map((v, idx) => {
    const labelCenterX = Math.min(312, Math.max(66, v.x));
    const badgeCenterY = reserveLabelSlot(
      placedLabels,
      labelCenterX,
      v.y < 42 ? v.y + 20 : v.y - 20,
      74,
      22
    );
    return { v, idx, labelCenterX, badgeCenterY };
  });

  const hubLabelY = reserveLabelSlot(placedLabels, hubPt.x, hubPt.y + 18, 56, 12);
  const destLabelY = reserveLabelSlot(placedLabels, destPt.x, destPt.y + 18, 52, 12);
  const farmLayouts = mappedFarms.map((farm) => {
    const nearHubOrVehicle = Math.hypot(farm.x - hubPt.x, farm.y - hubPt.y) < 16
      || trackedVehicles.some((v) => !v.outOfBounds && Math.hypot(farm.x - v.x, farm.y - v.y) < 18);
    if (nearHubOrVehicle) {
      return { farm, showLabel: false, labelY: farm.y + 15 };
    }
    const labelY = reserveLabelSlot(placedLabels, farm.x, farm.y + 15, 50, 12);
    return { farm, showLabel: true, labelY };
  });

  const isOptimized = routeBadge === 'optimized' || trackedVehicles.length > 0;

  return (
    <div className="rounded-2xl overflow-hidden border border-slate-200 flex flex-col"
      style={{ background:'linear-gradient(160deg,#f8fafc 0%,#f0f9f4 42%,#eff6ff 100%)' }}>
      <div className="p-3">
        <svg viewBox="0 0 380 218" fill="none" xmlns="http://www.w3.org/2000/svg" className="w-full h-auto block">
          {/* Terrain blobs */}
          <ellipse cx="90"  cy="66"  rx="64" ry="38" fill="#E6F4EF" opacity="0.55"/>
          <ellipse cx="275" cy="148" rx="70" ry="44" fill="#EFF6FF" opacity="0.55"/>
          <ellipse cx="190" cy="110" rx="90" ry="55" fill="#F0FDF4" opacity="0.35"/>

          {/* Grid dots */}
          {[36,90,144,198,252,306,348].map(x =>
            [30,78,126,174].map(y =>
              <circle key={`${x}-${y}`} cx={x} cy={y} r="1.4" fill="#64748b" opacity="0.14"/>
            )
          )}

          {/* Schematic connectors from clustered farm zones to Hub */}
          {mappedFarms.map((farm, i) => {
            const pathD = `M${farm.x} ${farm.y} Q${(farm.x + hubPt.x) / 2} ${(farm.y + hubPt.y) / 2} ${hubPt.x} ${hubPt.y}`;
            return (
              <path
                key={farm.id}
                d={pathD}
                stroke={isOptimized ? '#0D7A51' : isSolving ? '#F97316' : '#cbd5e1'}
                strokeWidth="1.4"
                strokeLinecap="round"
                strokeDasharray="5 4"
                opacity="0.35"
                className={isSolving ? 'route-dash' : ''}
                style={{ animationDelay: `${i * 0.15}s` }}
              />
            );
          })}

          {/* Tracked vehicle origin-to-destination corridors & GPS ping trails */}
          {trackedVehicles.map((v) => {
            const isMoving = v.deliveryStatus === 'in_transit' || v.deliveryStatus === 'picked_up';
            return (
              <g key={`corridor-${v.orderId}`}>
                {v.origin && v.dest && (
                  <line
                    x1={v.origin.x}
                    y1={v.origin.y}
                    x2={v.dest.x}
                    y2={v.dest.y}
                    stroke={isMoving ? '#7C3AED' : '#94a3b8'}
                    strokeWidth="1.8"
                    strokeDasharray="4 4"
                    opacity="0.65"
                  />
                )}
                {v.trailPoints.length > 1 && (
                  <polyline
                    points={v.trailPoints.map((pt) => `${pt.x},${pt.y}`).join(' ')}
                    fill="none"
                    stroke={isMoving ? '#0D7A51' : '#64748b'}
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}
                {v.outOfBounds && v.dest && (
                  <line
                    x1={v.dest.x}
                    y1={v.dest.y}
                    x2={v.x}
                    y2={v.y}
                    stroke="#F97316"
                    strokeWidth="1.5"
                    strokeDasharray="3 3"
                    opacity="0.6"
                  />
                )}
                {v.dest && (
                  <circle cx={v.dest.x} cy={v.dest.y} r="4" fill="#2563EB" stroke="white" strokeWidth="1.4" />
                )}
              </g>
            );
          })}

          {/* Central Hub pin */}
          <g className="map-pin" transform={`translate(${hubPt.x},${hubPt.y})`}>
            <circle r="10.5" fill="white" filter="url(#ps)"/>
            <circle r="7.5" fill="#FEF3C7"/>
            <circle r="4" fill="#D97706"/>
            <text y={hubLabelY - hubPt.y} textAnchor="middle" fontSize="6" fontFamily="Inter,sans-serif" fontWeight="800" fill="#92400e">
              {HUB_COORDS.name}
            </text>
          </g>

          {/* Destination pin (Mumbai) */}
          <g className="map-pin" transform={`translate(${destPt.x},${destPt.y})`}>
            <circle r="10.5" fill="white" filter="url(#ps)"/>
            <circle r="7.5" fill="#EFF6FF"/>
            <circle r="4" fill="#2563EB"/>
            <text y={destLabelY - destPt.y} textAnchor="middle" fontSize="6" fontFamily="Inter,sans-serif" fontWeight="800" fill="#1e40af">
              {DEST_COORDS.name}
            </text>
          </g>

          {/* Clustered Farm Zone Pins */}
          {farmLayouts.map(({ farm, showLabel, labelY }) => (
            <g key={farm.id} className="map-pin transition-all duration-500" transform={`translate(${farm.x},${farm.y})`}>
              <circle r="7.5" fill="white" filter="url(#ps)"/>
              <circle r="5" fill="#E6F4EF"/>
              <circle r="3" fill="#0D7A51"/>
              {showLabel && (
                <text y={labelY - farm.y} textAnchor="middle" fontSize="5.8" fontFamily="Inter,sans-serif" fontWeight="700" fill="#334155">
                  {farm.label}{farm.count > 1 ? ` (${farm.count})` : ''}
                </text>
              )}
            </g>
          ))}

          {/* Live Vehicle GPS Markers */}
          {vehicleLayouts.map(({ v, idx, labelCenterX, badgeCenterY }) => {
            const isMoving = v.deliveryStatus === 'in_transit' || v.deliveryStatus === 'picked_up';
            const fill = v.deliveryStatus === 'delivered' ? '#0D7A51' : isMoving ? '#F97316' : '#7C3AED';
            const relLabelX = labelCenterX - v.x;
            const relBadgeY = badgeCenterY - v.y;
            const subLine = v.outOfBounds
              ? `${Number(v.currentLat).toFixed(2)}°N, ${Number(v.currentLng).toFixed(2)}°E`
              : `${v.speedKmph !== null && v.speedKmph !== undefined ? `${Number(v.speedKmph).toFixed(0)} km/h` : 'GPS'}${v.remainingKm !== null && v.remainingKm !== undefined ? ` · ${v.remainingKm} km` : ''}`;
            return (
              <g key={`veh-${v.orderId}-${idx}`} className="map-pin transition-all duration-500" transform={`translate(${v.x},${v.y})`}>
                {isMoving && (
                  <circle r="14" fill="#F97316" opacity="0.2">
                    <animate attributeName="r" values="9;16;9" dur="2.2s" repeatCount="indefinite" />
                    <animate attributeName="opacity" values="0.35;0.05;0.35" dur="2.2s" repeatCount="indefinite" />
                  </circle>
                )}
                <circle r="10.5" fill="white" filter="url(#ps)"/>
                <circle r="7.5" fill={fill}/>
                <text y="3" textAnchor="middle" fontSize="8">🚚</text>
                <rect x={relLabelX - 31} y={relBadgeY - 10} width="62" height="11" rx="3.5" fill="#0f172a" opacity="0.92" />
                <text x={relLabelX} y={relBadgeY - 2.2} textAnchor="middle" fontSize="5.6" fontFamily="monospace" fontWeight="700" fill="#ffffff">
                  {v.vehicleNumber || `ORD-${v.orderId}`}{v.outOfBounds ? ' ↗' : ''}
                </text>
                <rect x={relLabelX - 32} y={relBadgeY + 2} width="64" height="9" rx="2.5" fill="white" opacity="0.88" />
                <text x={relLabelX} y={relBadgeY + 8.5} textAnchor="middle" fontSize="5.4" fontFamily="Inter,sans-serif" fontWeight="700" fill="#0f172a">
                  {subLine}
                </text>
              </g>
            );
          })}

          <defs>
            <filter id="ps" x="-30%" y="-30%" width="160%" height="160%">
              <feDropShadow dx="0" dy="2" stdDeviation="2.5" floodColor="rgba(0,0,0,0.14)"/>
            </filter>
          </defs>
        </svg>
      </div>

      {/* Clean Dedicated Legend & Caption Footer (never overlaps map pins) */}
      <div className="border-t border-slate-200/80 bg-white/90 px-3.5 py-2.5 flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[0.68rem]">
          <span className="font-mono font-bold text-[#0D7A51]">
            📡 Live GPS · {trackedVehicles.length} Tracked · {mappedFarms.length} Farm Zones
          </span>
          <div className="flex flex-wrap items-center gap-3 font-semibold text-slate-600">
            {[
              { color: '#F97316', label: 'In Transit' },
              { color: '#7C3AED', label: 'Assigned' },
              { color: '#0D7A51', label: 'Delivered / Farms' },
              { color: '#2563EB', label: 'Drop Point' },
            ].map((l) => (
              <span key={l.label} className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full shrink-0" style={{ background: l.color }} />
                {l.label}
              </span>
            ))}
          </div>
        </div>
        <p className="text-[0.65rem] text-slate-500">
          Corridor-fitted projection (out-of-corridor pings pinned at border direction ↗). Route distances use OSRM.
        </p>
      </div>
    </div>
  );
}
