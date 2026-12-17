import { createMarketResolver, normalizeWhitespace } from '../lib/market-matching.js';

const RESOURCE_ID = '9ef84268-d588-465a-a308-a864a43d0070';
export const HISTORICAL_AGMARKNET_RESOURCE_ID = '35985678-0d79-46b4-9ed6-6f13308a1d24';
export function agmarknetSourceLabel(resourceId = RESOURCE_ID) {
  return `AGMARKNET via data.gov.in (${resourceId}); prices converted from INR/quintal to INR/kg`;
}
export const AGMARKNET_SOURCE = agmarknetSourceLabel(RESOURCE_ID);
const ENDPOINT_BASE = 'https://api.data.gov.in/resource';

function parsePrice(value) {
  const input = String(value ?? '').replaceAll(',', '').trim();
  if (!input) return null;
  const price = Number(input);
  return Number.isFinite(price) && price >= 0 ? price : null;
}

function parseDate(value) {
  const input = String(value ?? '').trim();
  const match = input.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  const iso = match ? `${match[3]}-${match[2]}-${match[1]}` : input;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const date = new Date(`${iso}T00:00:00.000Z`);
  return Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== iso ? null : iso;
}

function validateDateRange(startDate, endDate) {
  if ((startDate && !endDate) || (!startDate && endDate)) {
    throw new Error('Provide both startDate and endDate for a historical AGMARKNET import.');
  }
  if (!startDate) return null;
  const start = parseDate(startDate);
  const end = parseDate(endDate);
  if (start !== startDate || end !== endDate || start > end) {
    throw new Error('AGMARKNET startDate and endDate must be valid ISO dates in ascending order.');
  }
  return { start, end };
}

function eachDate(start, end) {
  const dates = [];
  for (let cursor = new Date(`${start}T00:00:00.000Z`); cursor <= new Date(`${end}T00:00:00.000Z`); cursor.setUTCDate(cursor.getUTCDate() + 1)) {
    dates.push(cursor.toISOString().slice(0, 10));
  }
  return dates;
}

function retryDelay(response, attempt) {
  const retryAfter = response?.headers?.get?.('retry-after');
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds)) return Math.min(seconds * 1000, 30000);
    const retryAt = Date.parse(retryAfter);
    if (Number.isFinite(retryAt)) return Math.min(Math.max(0, retryAt - Date.now()), 30000);
  }
  return Math.min(250 * (2 ** attempt), 4000);
}

export function normalizeAgmarknetRecord(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return null;
  const market = normalizeWhitespace(record.market ?? record.Market);
  const district = normalizeWhitespace(record.district ?? record.District);
  const state = normalizeWhitespace(record.state ?? record.State);
  const crop = normalizeWhitespace(record.commodity ?? record.Commodity);
  const variety = normalizeWhitespace(record.variety ?? record.Variety) || 'General';
  const grade = normalizeWhitespace(record.grade ?? record.Grade) || 'General';
  const recordedOn = parseDate(record.arrival_date ?? record.Arrival_Date);
  const prices = [
    record.min_price ?? record.Min_Price,
    record.max_price ?? record.Max_Price,
    record.modal_price ?? record.Modal_Price,
  ].map(parsePrice);
  if (!market || !district || !state || !crop || !recordedOn || prices.some((price) => price === null)) return null;

  const [minPrice, maxPrice, modalPrice] = prices.map((price) => Number((price / 100).toFixed(4)));
  if (maxPrice < minPrice || modalPrice < minPrice || modalPrice > maxPrice) return null;
  return { market, district, state, crop, variety, grade, recordedOn, minPrice, maxPrice, modalPrice };
}

async function fetchPage({ resourceId = RESOURCE_ID, apiKey, state, commodity, recordedOn, limit, offset, fetchImpl, sleepImpl, maxRetries }) {
  const url = new URL(`${ENDPOINT_BASE}/${resourceId}`);
  const titleCaseFilters = resourceId === HISTORICAL_AGMARKNET_RESOURCE_ID;
  url.searchParams.set('api-key', apiKey);
  url.searchParams.set('format', 'json');
  url.searchParams.set('limit', String(limit));
  url.searchParams.set('offset', String(offset));
  if (state) url.searchParams.set(titleCaseFilters ? 'filters[State]' : 'filters[state]', state);
  if (commodity) url.searchParams.set(titleCaseFilters ? 'filters[Commodity]' : 'filters[commodity]', commodity);
  if (recordedOn) {
    const [year, month, day] = recordedOn.split('-');
    url.searchParams.set(titleCaseFilters ? 'filters[Arrival_Date]' : 'filters[arrival_date]', `${day}/${month}/${year}`);
  }

  let response;
  for (let attempt = 0; ; attempt += 1) {
    response = undefined;
    try {
      response = await fetchImpl(url, { signal: AbortSignal.timeout(30000) });
      if (response.ok) break;
      const retryable = response.status === 429 || response.status >= 500;
      if (!retryable || attempt >= maxRetries) {
        throw new Error(`Data.gov.in AGMARKNET request failed (${response.status} ${response.statusText}).`);
      }
    } catch (error) {
      if (error.message.startsWith('Data.gov.in AGMARKNET request failed')) throw error;
      if (attempt >= maxRetries) throw new Error(`Data.gov.in AGMARKNET request failed: ${error.message}`);
    }

    await sleepImpl(retryDelay(response, attempt));
  }

  const payload = await response.json();
  if (!Array.isArray(payload.records)) {
    throw new Error('Data.gov.in response did not contain a records array.');
  }
  const total = payload.total === undefined || payload.total === null || payload.total === ''
    ? null
    : Number(payload.total);
  return { records: payload.records, total: Number.isFinite(total) ? total : null };
}

export async function persistAgmarknetRecords(
  pool,
  records,
  { importBatchId = null, createMarkets = true, skipUnmatchedMarkets = false, source = AGMARKNET_SOURCE } = {}
) {
  const client = await pool.connect();
  const stats = { imported: 0, unmatchedMarketsSkipped: 0, unmatchedMarkets: [] };
  const unmatchedSeen = new Set();
  try {
    await client.query('BEGIN');
    const resolver = await createMarketResolver(client);
    for (const record of records) {
      const marketId = await resolver.resolve(record, { createMarkets });
      if (!marketId) {
        if (!skipUnmatchedMarkets) {
          throw new Error(`Could not resolve exact market identity for ${record.market}, ${record.district}, ${record.state}.`);
        }
        stats.unmatchedMarketsSkipped += 1;
        const label = `${record.market} | ${record.district} | ${record.state}`;
        if (!unmatchedSeen.has(label)) {
          unmatchedSeen.add(label);
          stats.unmatchedMarkets.push(label);
        }
        continue;
      }
      await client.query(
        `INSERT INTO mandi_prices
           (market_id, crop, variety, grade, recorded_on, min_price, max_price, modal_price, source, is_sample, price_unit, import_batch_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, FALSE, 'INR/kg', $10)
         ON CONFLICT (market_id, crop, variety, grade, recorded_on, source)
         DO UPDATE SET min_price = EXCLUDED.min_price, max_price = EXCLUDED.max_price,
                       modal_price = EXCLUDED.modal_price, is_sample = FALSE,
                       price_unit = EXCLUDED.price_unit,
                       import_batch_id = COALESCE(EXCLUDED.import_batch_id, mandi_prices.import_batch_id)`,
        [marketId, record.crop, record.variety, record.grade, record.recordedOn, record.minPrice, record.maxPrice, record.modalPrice, source, importBatchId]
      );
      stats.imported += 1;
    }
    await client.query('COMMIT');
    return stats;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function syncAgmarknetPrices({
  pool,
  resourceId = RESOURCE_ID,
  apiKey = process.env.DATA_GOV_IN_API_KEY,
  state = process.env.AGMARKNET_STATE || '',
  commodity = '',
  startDate,
  endDate,
  pageSize = 1000,
  maxRetries = 3,
  createMarkets = true,
  skipUnmatchedMarkets = false,
  fetchImpl = globalThis.fetch,
  sleepImpl = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
}) {
  if (!apiKey) throw new Error('Set DATA_GOV_IN_API_KEY before syncing official mandi prices.');
  const normalizedState = state.trim();
  const normalizedCommodity = commodity.trim();
  const source = agmarknetSourceLabel(resourceId);
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 1000) {
    throw new Error('AGMARKNET page size must be an integer from 1 to 1000.');
  }
  if (!Number.isInteger(maxRetries) || maxRetries < 0 || maxRetries > 10) {
    throw new Error('AGMARKNET maxRetries must be an integer from 0 to 10.');
  }
  if (typeof fetchImpl !== 'function') throw new Error('This Node.js runtime does not provide fetch().');
  const dateRange = validateDateRange(startDate, endDate);
  const requestedDates = dateRange ? eachDate(dateRange.start, dateRange.end) : [null];
  const stats = { fetched: 0, imported: 0, skipped: 0, unmatchedMarketsSkipped: 0, pages: 0, datesRequested: dateRange ? requestedDates.length : null };

  for (const recordedOn of requestedDates) {
    let offset = 0;
    let total = null;
    try {
      do {
        const page = await fetchPage({
          resourceId,
          apiKey,
          state: normalizedState,
          commodity: normalizedCommodity,
          recordedOn,
          limit: pageSize,
          offset,
          fetchImpl,
          sleepImpl,
          maxRetries,
        });
        const normalized = page.records.map(normalizeAgmarknetRecord);
        const validRecords = normalized.filter((record) => record
          && (!recordedOn || record.recordedOn === recordedOn)
          && (!normalizedState || record.state.toLocaleLowerCase() === normalizedState.toLocaleLowerCase())
          && (!normalizedCommodity || record.crop.toLocaleLowerCase() === normalizedCommodity.toLocaleLowerCase()));
        stats.fetched += page.records.length;
        stats.skipped += normalized.length - validRecords.length;
        stats.pages += 1;
        total = page.total ?? total;

        if (
          page.records.length
          && normalized.some(Boolean)
          && !validRecords.length
          && (recordedOn || normalizedState || normalizedCommodity)
        ) {
          throw new Error('Data.gov.in returned records outside the requested date/state filter; refusing to import unfiltered results.');
        }

        if (validRecords.length) {
          const persisted = await persistAgmarknetRecords(pool, validRecords, { createMarkets, skipUnmatchedMarkets, source });
          stats.imported += persisted.imported;
          stats.unmatchedMarketsSkipped += persisted.unmatchedMarketsSkipped;
        }

        offset += page.records.length;
        if (!page.records.length || (total !== null && offset >= total) || page.records.length < pageSize) break;
      } while (true);
    } catch (error) {
      const dateLabel = recordedOn ? ` on ${recordedOn}` : '';
      throw new Error(`AGMARKNET import stopped${dateLabel}; ${stats.imported} valid records were committed before failure. ${error.message}`, { cause: error });
    }
  }

  return {
    resourceId,
    state: normalizedState || null,
    commodity: normalizedCommodity || null,
    startDate: dateRange?.start ?? null,
    endDate: dateRange?.end ?? null,
    ...stats,
    source,
    dateFilter: dateRange ? 'Exact arrival-date equality requested per calendar day; returned records are locally validated' : null,
  };
}
