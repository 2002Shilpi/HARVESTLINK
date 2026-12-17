const DISTRICT_ALIASES = new Map([
  ['ahmednagar', 'ahilyanagar'],
  ['aurangabad', 'chattrapati sambhajinagar'],
  ['chhatrapati sambhajinagar', 'chattrapati sambhajinagar'],
  ['osmanabad', 'dharashiv'],
  ['dharashiv(usmanabad)', 'dharashiv'],
  ['amravati', 'amarawati'],
  ['nasik', 'nashik'],
  ['sholapur', 'solapur'],
  ['jalana', 'jalna'],
  ['vashim', 'washim'],
  ['raigarh', 'raigad'],
  ['gondia', 'gondiya'],
  ['buldana', 'buldhana'],
  ['yeotmal', 'yavatmal'],
]);

const MARKET_CORE_ALIASES = new Map([
  ['ahmednagar', 'ahilyanagar'],
  ['aurangabad', 'chattrapati sambhajinagar'],
  ['chhatrapati sambhajinagar', 'chattrapati sambhajinagar'],
  ['osmanabad', 'dharashiv'],
  ['nasik', 'nashik'],
  ['jalana', 'jalna'],
  ['chopada', 'chopda'],
  ['mangrulpeer', 'mangrulpir'],
  ['sangli(phale, bhajipura market)', 'sangli(phale, bhajipala market)'],
]);

export function normalizeWhitespace(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ');
}

function normalizeDistrictKey(district) {
  const normalized = normalizeWhitespace(district).toLowerCase();
  return DISTRICT_ALIASES.get(normalized) || normalized;
}

function normalizeMarketCoreKey(market) {
  const normalized = normalizeWhitespace(market)
    .toLowerCase()
    .replace(/^apmc[\s-]+/i, '')
    .replace(/[\s-]+apmc$/i, '')
    .trim();
  return MARKET_CORE_ALIASES.get(normalized) || normalized;
}

function addToIndex(index, key, market) {
  const list = index.get(key);
  if (list) list.push(market);
  else index.set(key, [market]);
}

/**
 * Builds an in-memory resolver over existing rows in `markets` for fast,
 * deterministic market identity resolution across PostgreSQL and pg-mem.
 */
export async function createMarketResolver(client) {
  const { rows } = await client.query('SELECT id, name, district, state FROM markets');
  const exactIndex = new Map();
  const normalizedIndex = new Map();
  const aliasIndex = new Map();

  const indexRow = (row) => {
    const exactKey = `${row.name}\u0000${row.district}\u0000${row.state}`;
    addToIndex(exactIndex, exactKey, row);

    const normKey = [
      normalizeWhitespace(row.name).toLowerCase(),
      normalizeWhitespace(row.district).toLowerCase(),
      normalizeWhitespace(row.state).toLowerCase(),
    ].join('\u0000');
    addToIndex(normalizedIndex, normKey, row);

    const aliasKey = [
      normalizeMarketCoreKey(row.name),
      normalizeDistrictKey(row.district),
      normalizeWhitespace(row.state).toLowerCase(),
    ].join('\u0000');
    addToIndex(aliasIndex, aliasKey, row);
  };

  for (const row of rows) indexRow(row);

  return {
    async resolve(record, { createMarkets = false } = {}) {
      const rawName = String(record.market ?? '').trim();
      const rawDistrict = String(record.district ?? '').trim();
      const rawState = String(record.state ?? '').trim();
      const market = normalizeWhitespace(rawName);
      const district = normalizeWhitespace(rawDistrict);
      const state = normalizeWhitespace(rawState);
      if (!market || !district || !state) return null;

      const exactMatches = exactIndex.get(`${rawName}\u0000${rawDistrict}\u0000${rawState}`);
      if (exactMatches?.length === 1) return exactMatches[0].id;

      const normMatches = normalizedIndex.get([
        market.toLowerCase(),
        district.toLowerCase(),
        state.toLowerCase(),
      ].join('\u0000'));
      if (normMatches?.length === 1) return normMatches[0].id;

      const aliasMatches = aliasIndex.get([
        normalizeMarketCoreKey(market),
        normalizeDistrictKey(district),
        state.toLowerCase(),
      ].join('\u0000'));
      if (aliasMatches?.length === 1) return aliasMatches[0].id;

      if (!createMarkets) return null;

      const { rows: inserted } = await client.query(
        `INSERT INTO markets (name, district, state)
         VALUES ($1, $2, $3)
         ON CONFLICT (name, district, state) DO NOTHING
         RETURNING id, name, district, state`,
        [market, district, state]
      );
      if (inserted.length === 1) {
        indexRow(inserted[0]);
        return inserted[0].id;
      }

      const { rows: refetched } = await client.query(
        'SELECT id, name, district, state FROM markets WHERE name = $1 AND district = $2 AND state = $3',
        [market, district, state]
      );
      if (refetched.length === 1) {
        indexRow(refetched[0]);
        return refetched[0].id;
      }
      return null;
    },
  };
}

export async function resolveMarketId(client, record, options = {}) {
  const resolver = await createMarketResolver(client);
  return resolver.resolve(record, options);
}
