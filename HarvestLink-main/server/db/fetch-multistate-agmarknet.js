import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import { HISTORICAL_AGMARKNET_RESOURCE_ID } from '../services/agmarknet.js';

const ENDPOINT = `https://api.data.gov.in/resource/${HISTORICAL_AGMARKNET_RESOURCE_ID}`;
const REQUIRED_HEADERS = [
  'State',
  'District',
  'Market',
  'Commodity',
  'Variety',
  'Grade',
  'Arrival_Date',
  'Min_Price',
  'Max_Price',
  'Modal_Price',
];

function csvEscape(value) {
  const str = String(value ?? '').trim();
  if (/[",\r\n]/.test(str)) {
    return `"${str.replaceAll('"', '""')}"`;
  }
  return str;
}

function buildMonthlySampleDates() {
  // 1st and 15th of every month from 2024-01 to 2026-12 (71 dates across 3 full years)
  const dates = [];
  for (let year = 2024; year <= 2026; year += 1) {
    for (let month = 1; month <= 12; month += 1) {
      for (const day of [1, 15]) {
        const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        if (iso <= '2026-12-16') dates.push(iso);
      }
    }
  }
  return dates;
}

async function fetchJsonWithRetry(url, maxRetries = 4) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(25000) });
      if (response.ok) return await response.json();
      if ((response.status === 429 || response.status >= 500) && attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 500 * (2 ** attempt)));
        continue;
      }
      throw new Error(`HTTP ${response.status} ${response.statusText}`);
    } catch (error) {
      if (attempt >= maxRetries) throw error;
      await new Promise((r) => setTimeout(r, 500 * (2 ** attempt)));
    }
  }
}

async function fetchDateRecords(apiKey, state, isoDate) {
  const [year, month, day] = isoDate.split('-');
  const arrivalDate = `${day}/${month}/${year}`;
  const allRecords = [];
  let offset = 0;
  const limit = 1000;
  while (true) {
    const url = new URL(ENDPOINT);
    url.searchParams.set('api-key', apiKey);
    url.searchParams.set('format', 'json');
    url.searchParams.set('limit', String(limit));
    url.searchParams.set('offset', String(offset));
    url.searchParams.set('filters[State]', state);
    url.searchParams.set('filters[Arrival_Date]', arrivalDate);
    const payload = await fetchJsonWithRetry(url);
    const records = Array.isArray(payload.records) ? payload.records : [];
    for (const rec of records) {
      if (String(rec.Arrival_Date ?? '').trim() === arrivalDate) {
        allRecords.push(rec);
      }
    }
    const total = payload.total ? Number(payload.total) : null;
    offset += records.length;
    if (!records.length || records.length < limit || (total !== null && offset >= total)) break;
  }
  return allRecords;
}

async function main() {
  const apiKey = process.env.DATA_GOV_IN_API_KEY;
  if (!apiKey) throw new Error('DATA_GOV_IN_API_KEY is required.');

  const states = (process.argv.slice(2).length
    ? process.argv.slice(2)
    : ['Gujarat', 'Madhya Pradesh', 'Karnataka', 'Tamil Nadu', 'Punjab', 'Uttar Pradesh']);

  const dates = buildMonthlySampleDates();
  const importsDir = path.resolve('server/db/imports');
  await fs.mkdir(importsDir, { recursive: true });
  const summary = [];

  for (const state of states) {
    const records = [];
    let index = 0;
    let completed = 0;

    async function worker() {
      while (index < dates.length) {
        const isoDate = dates[index++];
        const dayRecords = await fetchDateRecords(apiKey, state, isoDate);
        records.push(...dayRecords);
        completed += 1;
        if (completed % 24 === 0 || completed === dates.length) {
          console.log(`[${state}] ${completed}/${dates.length} dates fetched (total rows: ${records.length})`);
        }
      }
    }

    await Promise.all(Array.from({ length: 4 }, () => worker()));
    const slug = state.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const fileName = `agmarknet-${HISTORICAL_AGMARKNET_RESOURCE_ID}-${slug}-2024-2026.csv`;
    const filePath = path.join(importsDir, fileName);
    const lines = [REQUIRED_HEADERS.join(',')];
    for (const rec of records) {
      lines.push(REQUIRED_HEADERS.map((col) => csvEscape(rec[col])).join(','));
    }
    await fs.writeFile(filePath, `${lines.join('\n')}\n`, 'utf8');
    summary.push({ state, fileName, records: records.length });
  }

  console.log('Multi-state historical export completed:', JSON.stringify(summary, null, 2));
}

main().catch((error) => {
  console.error('Multi-state fetch failed:', error.message);
  process.exitCode = 1;
});
