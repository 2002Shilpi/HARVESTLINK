import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pool from './database.js';

const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
const USER_AGENT = 'HarvestLink/1.0 (Phase2-Legacy-Market-Coordinate-Verification)';

const DISTRICT_SYNONYMS = {
  ahilyanagar: ['ahilyanagar', 'ahmednagar', 'ahmadnagar'],
  amarawati: ['amarawati', 'amravati'],
  'chattrapati sambhajinagar': ['chattrapati sambhajinagar', 'chhatrapati sambhajinagar', 'aurangabad'],
  dharashiv: ['dharashiv', 'osmanabad'],
  gondiya: ['gondiya', 'gondia'],
  mumbai: ['mumbai', 'navi mumbai', 'thane', 'vashi', 'turbhe'],
  palghar: ['palghar', 'thane'],
  raigad: ['raigad', 'raigarh'],
  buldhana: ['buldhana', 'buldana'],
  yavatmal: ['yavatmal', 'yeotmal'],
};

const MARKET_YARD_KEYWORDS = [
  'apmc',
  'market yard',
  'marketyard',
  'krishi utpanna',
  'krushi utpanna',
  'bazar samiti',
  'bazaar samiti',
  'krishi bazar',
  'krushna krishi',
  'agricultural produce market',
  'fruit market',
  'onion & potato',
  'onion and potato',
  'bhajipala',
  'phale',
  'mandi',
  'vegetable market',
];

const REJECTED_CATEGORIES = new Set(['place', 'boundary', 'highway', 'railway', 'waterway', 'natural']);
const REJECTED_TYPES = new Set(['fuel', 'bank', 'school', 'college', 'hospital', 'police', 'post_office', 'atm', 'restaurant', 'cafe', 'works', 'government']);

function normalizeText(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractCoreTokens(marketName) {
  const cleaned = marketName
    .replace(/\bapmc\b/gi, ' ')
    .replace(/\bmarket\b/gi, ' ')
    .replace(/\bkrishi\b|\bkrushi\b|\bbazar\b/gi, ' ');
  const parts = normalizeText(cleaned).split(' ').filter((token) => token.length >= 3);
  const parenMatch = [...marketName.matchAll(/\(([^)]+)\)/g)].map((m) => normalizeText(m[1]));
  return {
    parts: [...new Set(parts)],
    parenTokens: parenMatch.flatMap((p) => p.split(' ').filter((t) => t.length >= 3)),
  };
}

function districtMatches(candidate, marketDistrict) {
  // Strictly inspect structured administrative address fields — never road/highway names in display_name!
  const adminFields = [
    candidate.address?.state_district,
    candidate.address?.county,
    candidate.address?.city,
  ].filter(Boolean).map(normalizeText).join(' ');
  const key = marketDistrict.toLowerCase().trim();
  const aliases = DISTRICT_SYNONYMS[key] || [normalizeText(key)];
  return aliases.some((alias) => adminFields.includes(alias));
}

function isValidMaharashtraBox(lat, lng) {
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= 15.5 && lat <= 22.2 && lng >= 72.5 && lng <= 81.0;
}

function scoreCandidate(candidate, market) {
  if (REJECTED_CATEGORIES.has(candidate.category)) {
    return { valid: false, reason: `Rejected non-yard category ${candidate.category}/${candidate.type}` };
  }
  if (REJECTED_TYPES.has(candidate.type)) {
    return { valid: false, reason: `Rejected non-yard type ${candidate.category}/${candidate.type}` };
  }
  const lat = Number(candidate.lat);
  const lng = Number(candidate.lon);
  if (!isValidMaharashtraBox(lat, lng)) return { valid: false, reason: 'Outside Maharashtra bounds' };
  if (!districtMatches(candidate, market.district)) return { valid: false, reason: 'Administrative district mismatch' };

  const featureName = normalizeText(candidate.name || candidate.display_name?.split(',')[0] || '');
  const localityText = normalizeText([
    candidate.name,
    candidate.address?.town,
    candidate.address?.city,
    candidate.address?.village,
    candidate.address?.suburb,
    candidate.address?.county,
  ].filter(Boolean).join(' '));

  const isMarketplace = candidate.category === 'amenity' && candidate.type === 'marketplace';
  const hasYardKeyword = MARKET_YARD_KEYWORDS.some((kw) => featureName.includes(kw));
  if (!hasYardKeyword && !isMarketplace) {
    return { valid: false, reason: 'Candidate lacks market-yard/APMC/marketplace identity' };
  }

  const { parts, parenTokens } = extractCoreTokens(market.name);
  const primaryTokens = parenTokens.length ? parenTokens : parts;

  if (market.district === 'Mumbai') {
    const isFruit = /fruit/i.test(market.name) && /fruit/i.test(featureName);
    const isOnion = /onion/i.test(market.name) && /onion/i.test(featureName);
    const isMainMumbai = market.name === 'APMC Mumbai' && /apmc/i.test(featureName) && /vashi|turbhe|navi mumbai/i.test(localityText);
    if (!isFruit && !isOnion && !isMainMumbai) {
      return { valid: false, reason: 'Mumbai sub-market keyword mismatch' };
    }
  } else {
    // Check synonyms for renamed cities (e.g. Ahilyanagar <-> Ahmednagar, Sambhajinagar <-> Aurangabad, Amarawati <-> Amravati)
    const tokenAliases = (token) => {
      for (const list of Object.values(DISTRICT_SYNONYMS)) {
        if (list.includes(token)) return list;
      }
      return [token];
    };
    const matchesLocality = primaryTokens.some((token) =>
      tokenAliases(token).some((alias) => featureName.includes(alias) || normalizeText(candidate.address?.town || candidate.address?.city || candidate.address?.village || '').includes(alias))
    );
    if (!matchesLocality) {
      return { valid: false, reason: 'Market locality name mismatch in feature/town' };
    }
  }

  let score = 0;
  if (isMarketplace) score += 50;
  if (['landuse', 'building', 'office', 'amenity'].includes(candidate.category)) score += 20;
  if (hasYardKeyword) score += 30;
  if (candidate.osm_type === 'way' || candidate.osm_type === 'relation') score += 10;
  if (primaryTokens.some((token) => featureName.includes(token))) score += 20;

  return { valid: true, score, lat, lng };
}

function buildSearchQueries(market) {
  const cleanName = market.name.replace(/\s+/g, ' ').trim();
  const core = cleanName.replace(/\bAPMC\b/gi, '').replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim();
  const districtKey = market.district.toLowerCase().trim();
  const districtQuery = (DISTRICT_SYNONYMS[districtKey]?.[0] || market.district).trim();

  if (market.name === 'Mumbai- Fruit Market') {
    return ['APMC Fruit Market Vashi Navi Mumbai Maharashtra India'];
  }
  if (market.name === 'Mumbai-Onion & Potato Market') {
    return ['APMC Onion Potato Market Vashi Navi Mumbai Maharashtra India'];
  }
  if (market.name === 'APMC Mumbai') {
    return ['APMC Spice Market Vashi Navi Mumbai Maharashtra India'];
  }
  if (market.name === 'APMC Pune') {
    return ['Market Yard Gultekdi Pune Maharashtra', 'Shri Chhatrapati Shivaji Market Yard Pune Maharashtra'];
  }
  if (market.name === 'APMC Nagpur') {
    return ['Kalamna Market Nagpur Maharashtra', 'APMC Kalamna Nagpur Maharashtra'];
  }

  const queries = [
    `${cleanName}, ${districtQuery}, Maharashtra`,
    `${core} Market Yard, ${districtQuery}, Maharashtra`,
    `Krishi Utpanna Bazar Samiti ${core}, Maharashtra`,
  ];
  return [...new Set(queries)];
}

async function queryNominatim(q) {
  const url = `${NOMINATIM_URL}?format=jsonv2&addressdetails=1&limit=5&countrycodes=in&q=${encodeURIComponent(q)}`;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(15000),
    });
    if (response.ok) return await response.json();
    if (response.status === 429 || response.status >= 500) {
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
      continue;
    }
    throw new Error(`Nominatim HTTP ${response.status}`);
  }
  return [];
}

async function main() {
  const { rows: targets } = await pool.query(`
    SELECT m.id, m.name, m.district, m.state, m.coordinate_status
    FROM phase2_legacy_market_targets t
    JOIN markets m ON m.id = t.market_id
    ORDER BY m.state, m.district, m.name
  `);

  const verified = [];
  const needsReview = [];
  const nowIso = new Date().toISOString();

  for (let i = 0; i < targets.length; i += 1) {
    const market = targets[i];
    const queries = buildSearchQueries(market);
    const allCandidates = [];

    for (const q of queries) {
      const results = await queryNominatim(q);
      for (const candidate of results) {
        const evaluation = scoreCandidate(candidate, market);
        allCandidates.push({ candidate, evaluation, query: q });
      }
      await new Promise((r) => setTimeout(r, 1100));
      if (allCandidates.some((item) => item.evaluation.valid && item.evaluation.score >= 100)) break;
    }

    const validCandidates = allCandidates
      .filter((item) => item.evaluation.valid)
      .sort((a, b) => b.evaluation.score - a.evaluation.score);

    const uniqueValid = [];
    const seenOsm = new Set();
    for (const item of validCandidates) {
      const key = `${item.candidate.osm_type}/${item.candidate.osm_id}`;
      if (!seenOsm.has(key)) {
        seenOsm.add(key);
        uniqueValid.push(item);
      }
    }

    if (uniqueValid.length >= 1) {
      const best = uniqueValid[0];
      let ambiguous = false;
      if (uniqueValid.length > 1) {
        const second = uniqueValid[1];
        const dLat = Math.abs(best.evaluation.lat - second.evaluation.lat);
        const dLng = Math.abs(best.evaluation.lng - second.evaluation.lng);
        if ((dLat > 0.025 || dLng > 0.025) && best.evaluation.score - second.evaluation.score < 20) {
          ambiguous = true;
        }
      }

      if (!ambiguous) {
        verified.push({
          name: market.name,
          district: market.district,
          state: market.state,
          address: best.candidate.display_name,
          lat: Number(best.evaluation.lat.toFixed(7)),
          lng: Number(best.evaluation.lng.toFixed(7)),
          source: 'OpenStreetMap Nominatim (verified APMC/market-yard feature)',
          sourceUrl: `https://www.openstreetmap.org/${best.candidate.osm_type}/${best.candidate.osm_id}`,
          verifiedAt: nowIso,
          verifiedBy: 'Automated OSM Nominatim yard verifier (strict district & non-city-center check)',
        });
        console.log(`[${i + 1}/${targets.length}] VERIFIED: ${market.name} (${market.district}) -> ${best.candidate.osm_type}/${best.candidate.osm_id}`);
        continue;
      }

      needsReview.push({
        name: market.name,
        district: market.district,
        state: market.state,
        reason: 'Ambiguous multiple OSM yard candidates (>2km apart); requires manual confirmation',
        source: 'OpenStreetMap Nominatim',
        sourceUrl: `https://www.openstreetmap.org/${best.candidate.osm_type}/${best.candidate.osm_id}`,
        reviewedAt: nowIso,
        reviewedBy: 'Automated OSM Nominatim yard verifier',
      });
      console.log(`[${i + 1}/${targets.length}] NEEDS_REVIEW (ambiguous): ${market.name} (${market.district})`);
      continue;
    }

    const fallbackCandidate = allCandidates.find((c) => c.candidate?.osm_type && c.candidate?.osm_id);
    needsReview.push({
      name: market.name,
      district: market.district,
      state: market.state,
      reason: fallbackCandidate
        ? `No exact APMC market-yard polygon/node verified on OSM (rejected ${fallbackCandidate.candidate.category}/${fallbackCandidate.candidate.type}: ${fallbackCandidate.evaluation.reason}); city-center coordinates excluded`
        : 'No APMC market-yard feature returned by OpenStreetMap Nominatim; requires manual yard verification',
      source: 'OpenStreetMap Nominatim',
      sourceUrl: fallbackCandidate
        ? `https://www.openstreetmap.org/${fallbackCandidate.candidate.osm_type}/${fallbackCandidate.candidate.osm_id}`
        : '',
      reviewedAt: nowIso,
      reviewedBy: 'Automated OSM Nominatim yard verifier',
    });
    console.log(`[${i + 1}/${targets.length}] NEEDS_REVIEW: ${market.name} (${market.district})`);
  }

  const directory = path.dirname(fileURLToPath(import.meta.url));
  await fs.writeFile(path.join(directory, 'market-coordinates.verified.json'), `${JSON.stringify(verified, null, 2)}\n`, 'utf8');
  await fs.writeFile(path.join(directory, 'market-coordinates.needs-review.json'), `${JSON.stringify(needsReview, null, 2)}\n`, 'utf8');

  console.log('Verification finished:', JSON.stringify({ total: targets.length, verified: verified.length, needsReview: needsReview.length }));
}

main()
  .catch((error) => {
    console.error('Coordinate verification failed:', error);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
