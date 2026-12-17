import 'dotenv/config';
import pool, { testConnection } from './database.js';

const MSWC_LIST_URL = 'https://mswarehousing.com/MSwhs/all-districts-list/';
const MSWC_COLD_URL = 'https://mswarehousing.com/MSwhs/cold-storage-warehouse/';

// Official MSWC basic storage charge per month (51-100 kg bag ~1 quintal, 1-50 units, insurance included)
// verified from https://mswarehousing.com/MSwhs/tariff-{a,b,c,c-plus}/
const TARIFF_INR_PER_QUINTAL_MONTH = {
  A: 10.60,
  B: 10.40,
  'C+': 10.10,
  C: 9.90,
};

function cleanCell(raw) {
  return raw
    .replace(/<[^>]+>/g, ' ')
    .replaceAll('&amp;', '&')
    .replaceAll('&nbsp;', ' ')
    .replaceAll('&#8211;', '-')
    .replace(/\s+/g, ' ')
    .trim();
}

async function main() {
  if (!await testConnection()) throw new Error('Database connection failed.');

  const html = await fetch(MSWC_LIST_URL, { signal: AbortSignal.timeout(20000) }).then((r) => {
    if (!r.ok) throw new Error(`MSWC fetch failed: HTTP ${r.status}`);
    return r.text();
  });

  const rows = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map((tr) =>
    [...tr[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((td) => cleanCell(td[1]))
  );

  const facilities = [];
  for (const cols of rows.slice(1)) {
    if (cols.length < 11) continue;
    const district = cols[2];
    const centerName = cols[3];
    const address = cols[4];
    const capacityMt = Number(String(cols[8]).replaceAll(',', ''));
    const category = cols[10]?.toUpperCase().trim();
    const rate = TARIFF_INR_PER_QUINTAL_MONTH[category];
    if (!district || !centerName || rate === undefined) continue;

    facilities.push({
      name: `MSWC ${centerName}`,
      facilityType: 'warehouse',
      district,
      state: 'Maharashtra',
      address,
      capacityTonnes: Number.isFinite(capacityMt) && capacityMt > 0 ? capacityMt : null,
      costPerQuintalPerMonth: rate,
      source: `Maharashtra State Warehousing Corporation (${MSWC_LIST_URL}) · Tariff Category ${category} (51-100 kg/month)`,
      isVerified: true,
    });
  }

  // Add MSWC Panvel Cold Storage (published on MSWC cold-storage-warehouse page: 5000 MT, Final Plot No. 453, Market Yard, Panvel)
  facilities.push({
    name: 'MSWC Panvel Cold Storage & Packhouse',
    facilityType: 'cold_storage',
    district: 'Raigad',
    state: 'Maharashtra',
    address: 'Maharashtra State Warehousing Corporation, Final Plot No. 453, Market Yard, Panvel, Dist. Raigad, Maharashtra - 410206 (Tel: 022-27455387)',
    capacityTonnes: 5000,
    costPerQuintalPerMonth: TARIFF_INR_PER_QUINTAL_MONTH.A,
    source: `Maharashtra State Warehousing Corporation (${MSWC_COLD_URL})`,
    isVerified: true,
  });

  const client = await pool.connect();
  let upserted = 0;
  try {
    await client.query('BEGIN');
    for (const f of facilities) {
      await client.query(
        `INSERT INTO storage_facilities
           (name, facility_type, district, state, address, capacity_tonnes, cost_per_quintal_per_month, source, is_verified)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (name, district, state) DO UPDATE
         SET facility_type = EXCLUDED.facility_type,
             address = EXCLUDED.address,
             capacity_tonnes = EXCLUDED.capacity_tonnes,
             cost_per_quintal_per_month = EXCLUDED.cost_per_quintal_per_month,
             source = EXCLUDED.source,
             is_verified = EXCLUDED.is_verified`,
        [f.name, f.facilityType, f.district, f.state, f.address, f.capacityTonnes, f.costPerQuintalPerMonth, f.source, f.isVerified]
      );
      upserted += 1;
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }

  console.log('MSWC official storage facilities imported:', upserted);
}

main()
  .catch((error) => {
    console.error('MSWC storage import failed:', error.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
