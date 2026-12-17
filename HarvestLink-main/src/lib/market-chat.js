function officialPricesOnly(prices) {
  return (Array.isArray(prices) ? prices : [])
    .filter((price) => !price.isSample && Number.isFinite(Number(price.modalPrice)));
}

export function extractCropFromQuery(query = '') {
  const lower = String(query).toLowerCase();
  const cropAliases = [
    ['green chilli', 'Green Chilli'],
    ['chilli', 'Green Chilli'],
    ['tomato', 'Tomato'],
    ['onion', 'Onion'],
    ['potato', 'Potato'],
    ['wheat', 'Wheat'],
    ['brinjal', 'Brinjal'],
    ['soyabean', 'Soyabean'],
    ['soybean', 'Soyabean'],
    ['cabbage', 'Cabbage'],
  ];
  const hit = cropAliases.find(([alias]) => lower.includes(alias));
  return hit ? hit[1] : '';
}

export function extractQuantityFromQuery(query = '', fallback = 100) {
  const match = String(query).match(/(\d+(?:\.\d+)?)\s*(?:kg|kilograms?|kilos?)\b/i);
  if (!match) return fallback;
  const qty = Number(match[1]);
  return Number.isFinite(qty) && qty > 0 ? qty : fallback;
}

export function summarizeOfficialMarketPrices(prices) {
  const officialPrices = officialPricesOnly(prices);
  if (!officialPrices.length) return null;

  const modalPrices = officialPrices.map((price) => Number(price.modalPrice)).sort((a, b) => a - b);
  const middle = Math.floor(modalPrices.length / 2);
  const median = modalPrices.length % 2
    ? modalPrices[middle]
    : (modalPrices[middle - 1] + modalPrices[middle]) / 2;
  const latestDate = officialPrices.reduce((latest, price) => {
    const date = String(price.recordedOn).slice(0, 10);
    return date > latest ? date : latest;
  }, '');
  return {
    median: Number(median.toFixed(2)),
    count: officialPrices.length,
    latestDate,
    sources: [...new Set(officialPrices.map((price) => price.source).filter(Boolean))],
  };
}

export function formatOfficialMarketPrices(prices, crop = '') {
  const requestedCrop = crop.trim().toLowerCase();
  const officialPrices = officialPricesOnly(prices)
    .filter((price) => !requestedCrop || String(price.crop).toLowerCase() === requestedCrop)
    .sort((a, b) => String(b.recordedOn).localeCompare(String(a.recordedOn)));

  if (!officialPrices.length) {
    return requestedCrop
      ? `No official stored mandi prices are available for ${crop}. Sample records are excluded.`
      : 'No official stored mandi prices are available. Sample records are excluded.';
  }

  const lines = officialPrices.slice(0, 5).map((price) =>
    `• ${price.crop} (${price.variety}) — ${price.market}, ${price.district}, ${price.state}: ₹${Number(price.modalPrice).toFixed(2)}/kg on ${String(price.recordedOn).slice(0, 10)}; source: ${price.source}.`
  );
  return `Official stored mandi price records${requestedCrop ? ` for ${crop}` : ''} (not guaranteed to be today's price):\n${lines.join('\n')}`;
}

export function formatDemandSummary(demands, crop = '') {
  const list = Array.isArray(demands) ? demands : [];
  const requestedCrop = crop.trim().toLowerCase();
  const filtered = requestedCrop
    ? list.filter((item) => String(item.crop ?? '').toLowerCase() === requestedCrop)
    : list;

  if (!filtered.length) {
    return requestedCrop
      ? `No open user-submitted buyer demand requests currently exist for ${crop}.`
      : 'No open user-submitted buyer demand requests are currently active in HarvestLink.';
  }

  const lines = filtered.slice(0, 5).map((item) =>
    `• ${item.crop}: ${Number(item.unmatchedQuantity).toLocaleString('en-IN')} kg unmatched across ${item.openRequests} open request(s) · avg target ₹${Number(item.averageTargetPrice).toFixed(2)}/kg.`
  );
  return `Active HarvestLink buyer demand (user-submitted requests only):\n${lines.join('\n')}`;
}

export function formatMarketRecommendation(payload) {
  if (!payload || typeof payload !== 'object') {
    return 'Market recommendation data is currently unavailable.';
  }
  if (!payload.recommendation) {
    const missing = payload.missingRequirements?.length
      ? ` Missing: ${payload.missingRequirements.join(', ')}.`
      : '';
    return `${payload.warning || 'No verified market recommendation is available.'}${missing}`;
  }
  const best = payload.recommendation;
  const alternatives = (payload.markets || []).slice(1, 3)
    .map((m) => `• ${m.market} (${m.district}): modal ₹${m.modalPrice}/kg, ${m.distanceKm} km, est. net ₹${Number(m.estimatedNetReturn).toLocaleString('en-IN')}`)
    .join('\n');

  return [
    `Best verified market estimate for **${payload.quantity} kg of ${payload.crop}**:`,
    `• **${best.market}, ${best.district}, ${best.state}**`,
    `• Modal price: ₹${best.modalPrice}/kg (data date ${best.recordedOn})`,
    `• Distance: ${best.distanceKm} km (${best.distanceSource}) · Est. transport: ₹${Number(best.transportCost).toLocaleString('en-IN')} at ₹${payload.assumptions?.transportCostPerKm}/km`,
    `• **Estimated net return: ₹${Number(best.estimatedNetReturn).toLocaleString('en-IN')}**`,
    alternatives ? `\nOther verified options:\n${alternatives}` : '',
    `\nWhy recommended: Highest estimated gross minus transport cost among markets with verified yard coordinates and official AGMARKNET prices. ${payload.warning}`,
  ].filter(Boolean).join('\n');
}
