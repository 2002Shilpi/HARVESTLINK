import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { newDb } from 'pg-mem';
import fs from 'node:fs';
import path from 'node:path';
import { normalizeAgmarknetRecord, syncAgmarknetPrices } from '../server/services/agmarknet.js';
import { importAgmarknetCsv, parseAgmarknetCsv } from '../server/services/agmarknet-csv.js';
import { migrateMandiPriceGrade } from '../server/db/migrations/mandi-price-grade.js';
import { migratePhase2MarketIntelligence } from '../server/db/migrations/phase2-market-intelligence.js';
import { getMarketCoordinateReport } from '../server/services/market-coordinate-report.js';
import { applyVerifiedMarketCoordinates } from '../server/services/market-coordinates.js';
import { getDrivingRoute } from '../server/services/road-routing.js';
import { formatDateOnly } from '../server/lib/date.js';
import { formatOfficialMarketPrices, summarizeOfficialMarketPrices } from '../src/lib/market-chat.js';

process.env.JWT_SECRET = 'phase1-verification-secret-123456789';
process.env.NODE_ENV = 'test';
process.env.VERCEL = '1';
process.env.DATABASE_SSL = 'false';
process.env.TRANSPORT_COST_PER_KM_INR = '8';

const mem = newDb({ autoCreateForeignKeyIndices: true });
mem.public.registerFunction({ name: 'NOW', returns: 'timestamptz', implementation: () => new Date() });
const adapter = mem.adapters.createPg();
const memPool = new adapter.Pool();

const { default: app } = await import('../server/index.js');
const { default: pool } = await import('../server/db/database.js');
pool.query = memPool.query.bind(memPool);
pool.connect = memPool.connect.bind(memPool);

const schemaPath = path.resolve('server/db/schema.sql');
await pool.query(fs.readFileSync(schemaPath, 'utf8'));

async function createIsolatedPool() {
  const isolatedDb = newDb({ autoCreateForeignKeyIndices: true });
  isolatedDb.public.registerFunction({ name: 'NOW', returns: 'timestamptz', implementation: () => new Date() });
  const isolatedAdapter = isolatedDb.adapters.createPg();
  const isolatedPool = new isolatedAdapter.Pool();
  await isolatedPool.query(fs.readFileSync(schemaPath, 'utf8'));
  return isolatedPool;
}

async function register(email, role, name = role) {
  const response = await request(app).post('/api/auth/register').send({
    name,
    email,
    password: 'TestPass123!',
    role,
    lat: 20,
    lng: 73,
  });
  assert.equal(response.status, 201);
  return response.body;
}

async function login(email) {
  const response = await request(app).post('/api/auth/login').send({
    email,
    password: 'TestPass123!',
  });
  assert.equal(response.status, 200);
  return response.body;
}

function auth(token) {
  return { Authorization: `Bearer ${token}` };
}

test('HarvestLink MVP API verification', async (t) => {
  await t.test('market price assistant only reports official records with source and date', () => {
    const response = formatOfficialMarketPrices([
      { crop: 'Tomato', variety: 'General', modalPrice: 21, recordedOn: '2026-12-16', market: 'Official Market', district: 'Nashik', state: 'Maharashtra', source: 'AGMARKNET', isSample: false },
      { crop: 'Tomato', variety: 'General', modalPrice: 99, recordedOn: '2026-12-17', market: 'Sample Market', district: 'Nashik', state: 'Maharashtra', source: 'Generated sample', isSample: true },
    ], 'Tomato');
    assert.match(response, /Official Market/);
    assert.match(response, /2026-12-16/);
    assert.match(response, /AGMARKNET/);
    assert.doesNotMatch(response, /Sample Market/);
    assert.match(formatOfficialMarketPrices([], 'Tomato'), /No official stored mandi prices/);
    assert.deepEqual(summarizeOfficialMarketPrices([
      { modalPrice: 20, recordedOn: '2026-12-15', source: 'AGMARKNET', isSample: false },
      { modalPrice: 22, recordedOn: '2026-12-16', source: 'AGMARKNET', isSample: false },
      { modalPrice: 99, recordedOn: '2026-12-17', source: 'Generated sample', isSample: true },
    ]), { median: 21, count: 2, latestDate: '2026-12-16', sources: ['AGMARKNET'] });
    assert.equal(summarizeOfficialMarketPrices([{ modalPrice: 99, isSample: true }]), null);
  });

  await t.test('road routing requires valid coordinates and reports provider failure', async () => {
    await assert.rejects(
      getDrivingRoute({ lat: 91, lng: 73 }, { lat: 20, lng: 73 }, { fetchImpl: async () => assert.fail('Must not fetch invalid coordinates.') }),
      /Valid coordinates/
    );
    await assert.rejects(
      getDrivingRoute({ lat: 20, lng: 73 }, { lat: 21, lng: 74 }, {
        fetchImpl: async () => ({ ok: true, json: async () => ({ code: 'NoRoute', routes: [] }) }),
      }),
      /no usable route/
    );
  });

  await t.test('database dates serialize without shifting calendar day', () => {
    assert.equal(formatDateOnly(new Date(2026, 11, 17)), '2026-12-17');
    assert.equal(formatDateOnly('2026-12-17T00:00:00.000Z'), '2026-12-17');
    assert.equal(normalizeAgmarknetRecord(null), null);
    assert.equal(normalizeAgmarknetRecord({
      state: 'Maharashtra', district: 'District', market: 'Market', commodity: 'Crop',
      arrival_date: '17/12/2026', min_price: '', max_price: '100', modal_price: '50',
    }), null);
  });

  await t.test('schema initialization creates all required tables', async () => {
    await pool.query(`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
    `);
    await pool.query('SELECT * FROM users LIMIT 1');
    await pool.query('SELECT * FROM produce_listings LIMIT 1');
    await pool.query('SELECT * FROM demand_pool LIMIT 1');
    await pool.query('SELECT * FROM demand_allocations LIMIT 1');
    await pool.query('SELECT * FROM crop_matching_locks LIMIT 1');
    await pool.query('SELECT * FROM markets LIMIT 1');
    await pool.query('SELECT * FROM mandi_prices LIMIT 1');
    await pool.query('SELECT * FROM buyer_offers LIMIT 1');
    await pool.query('SELECT * FROM orders LIMIT 1');
    await pool.query('SELECT * FROM deliveries LIMIT 1');
    await pool.query('SELECT state, coordinate_status, coordinate_source, coordinate_source_url, coordinate_verified_at, coordinate_verified_by FROM markets LIMIT 1');
  });

  await t.test('legacy market schema migration makes coordinates nullable without replacing markets', async () => {
    const legacyDb = newDb({ autoCreateForeignKeyIndices: true, noAstCoverageCheck: true });
    legacyDb.public.registerFunction({ name: 'NOW', returns: 'timestamptz', implementation: () => new Date() });
    const legacyAdapter = legacyDb.adapters.createPg();
    const legacyPool = new legacyAdapter.Pool();
    try {
      await legacyPool.query(`
        CREATE TABLE markets (
          id BIGSERIAL PRIMARY KEY,
          name TEXT NOT NULL,
          district TEXT NOT NULL,
          lat DOUBLE PRECISION NOT NULL,
          lng DOUBLE PRECISION NOT NULL,
          UNIQUE (name, district)
        )
      `);
      const { rows: priorMarkets } = await legacyPool.query(
        `INSERT INTO markets (name, district, lat, lng)
         VALUES ('Legacy Market', 'Legacy District', 19.5, 73.5)
         RETURNING id`
      );
      const priorId = priorMarkets[0].id;

      await legacyPool.query(fs.readFileSync(schemaPath, 'utf8'));

      const legacyRow = await legacyPool.query('SELECT id, lat, lng FROM markets WHERE id = $1', [priorId]);
      assert.equal(legacyRow.rows.length, 1);
      assert.equal(Number(legacyRow.rows[0].lat), 19.5);
      assert.equal(Number(legacyRow.rows[0].lng), 73.5);
      const inserted = await legacyPool.query(
        `INSERT INTO markets (name, district, state)
         VALUES ('Market Without Coordinates', 'Legacy District', 'Maharashtra')
         RETURNING id, lat, lng, coordinate_status`
      );
      assert.equal(inserted.rows.length, 1);
      assert.equal(inserted.rows[0].lat, null);
      assert.equal(inserted.rows[0].lng, null);
      assert.equal(inserted.rows[0].coordinate_status, 'unverified');
      const total = await legacyPool.query('SELECT COUNT(*)::int AS count FROM markets');
      assert.equal(total.rows[0].count, 2);
    } finally {
      await legacyPool.end();
    }
  });

  await t.test('verified coordinate updates require exact market identity and never overwrite verified coordinates', async () => {
    const { rows } = await pool.query(
      `INSERT INTO markets (name, district, state)
       VALUES ('Coordinate Match Test', 'Exact District', 'Maharashtra'),
              ('Coordinate Match Test', 'Different District', 'Maharashtra')
       RETURNING id, district`
    );
    const exactId = rows.find((row) => row.district === 'Exact District').id;
    const coordinate = {
      name: 'Coordinate Match Test',
      district: 'Exact District',
      state: 'Maharashtra',
      address: 'Exact APMC yard address, Exact District, Maharashtra',
      lat: 19.9,
      lng: 73.8,
      source: 'Test-only source record',
      sourceUrl: 'https://www.openstreetmap.org/node/123',
      verifiedAt: '2026-12-17T00:00:00.000Z',
      verifiedBy: 'Automated test',
    };
    const updated = await applyVerifiedMarketCoordinates(pool, [coordinate]);
    assert.equal(updated.updated, 1);
    const exact = await pool.query('SELECT id, lat, lng, coordinate_status, coordinate_source_url FROM markets WHERE id = $1', [exactId]);
    assert.equal(exact.rows[0].coordinate_status, 'verified');
    assert.equal(Number(exact.rows[0].lat), 19.9);
    assert.equal(Number(exact.rows[0].lng), 73.8);
    assert.equal(exact.rows[0].coordinate_source_url, coordinate.sourceUrl);
    const similar = await pool.query('SELECT lat, lng, coordinate_status FROM markets WHERE name = $1 AND district = $2', ['Coordinate Match Test', 'Different District']);
    assert.equal(similar.rows[0].lat, null);
    assert.equal(similar.rows[0].lng, null);
    assert.equal(similar.rows[0].coordinate_status, 'unverified');

    const noOverwrite = await applyVerifiedMarketCoordinates(pool, [{ ...coordinate, lat: 20.1, lng: 74.1 }]);
    assert.equal(noOverwrite.updated, 0);
    assert.equal(noOverwrite.alreadyVerified, 1);
    const unchanged = await pool.query('SELECT lat, lng FROM markets WHERE id = $1', [exactId]);
    assert.equal(Number(unchanged.rows[0].lat), 19.9);
    assert.equal(Number(unchanged.rows[0].lng), 73.8);

    await assert.rejects(
      applyVerifiedMarketCoordinates(pool, [{ ...coordinate, name: 'Missing Market', lat: 91 }]),
      /Invalid latitude/
    );
  });

  await t.test('coordinate updater issues rollback after an injected update failure', async () => {
    const rollbackDb = newDb();
    const rollbackAdapter = rollbackDb.adapters.createPg();
    const rollbackPool = new rollbackAdapter.Pool();
    await rollbackPool.query(`
      CREATE TABLE markets (
        id BIGSERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        district TEXT NOT NULL,
        state TEXT NOT NULL,
        lat DOUBLE PRECISION,
        lng DOUBLE PRECISION,
        coordinate_status TEXT NOT NULL DEFAULT 'unverified',
        coordinate_verified_address TEXT,
        coordinate_source TEXT,
        coordinate_source_url TEXT,
        coordinate_verified_at TIMESTAMPTZ,
        coordinate_verified_by TEXT
      )
    `);
    await rollbackPool.query(
      `INSERT INTO markets (name, district, state)
       VALUES ('Rollback Market', 'Rollback District', 'Maharashtra')`
    );
    const originalConnect = rollbackPool.connect.bind(rollbackPool);
    const transactionCommands = [];
    rollbackPool.connect = async () => {
      const client = await originalConnect();
      const originalQuery = client.query.bind(client);
      return {
        query: async (sql, values) => {
          if (typeof sql === 'string') transactionCommands.push(sql.trim().toUpperCase());
          if (typeof sql === 'string' && sql.startsWith('UPDATE markets')) {
            throw new Error('Injected coordinate update failure.');
          }
          return originalQuery(sql, values);
        },
        release: () => client.release(),
      };
    };
    try {
      await assert.rejects(
        applyVerifiedMarketCoordinates(rollbackPool, [{
          name: 'Rollback Market',
          district: 'Rollback District',
          state: 'Maharashtra',
          address: 'Rollback market-yard address',
          lat: 19.5,
          lng: 73.5,
          source: 'Test-only source record',
          sourceUrl: 'https://www.openstreetmap.org/node/124',
          verifiedAt: '2026-12-17T00:00:00.000Z',
          verifiedBy: 'Automated test',
        }]),
        /Injected coordinate update failure/
      );
      assert.ok(transactionCommands.includes('BEGIN'));
      assert.ok(transactionCommands.includes('ROLLBACK'));
      assert.equal(transactionCommands.includes('COMMIT'), false);
    } finally {
      await rollbackPool.end();
    }
  });

  await t.test('official mandi ingestion normalizes units and upserts history', async () => {
    let requestUrl;
    const records = [
      {
        state: 'Maharashtra',
        district: 'Official Test District',
        market: 'Official Test Market',
        commodity: 'Live Test Crop',
        grade: 'FAQ',
        arrival_date: '16/12/2026',
        min_price: '1500',
        max_price: '2500',
        modal_price: '2000',
      },
      {
        state: 'Maharashtra',
        district: 'Official Test District',
        market: 'Official Test Market',
        commodity: 'Live Test Crop',
        grade: 'Local',
        arrival_date: '16/12/2026',
        min_price: '1600',
        max_price: '2600',
        modal_price: '2200',
      },
      {
        state: 'Maharashtra',
        district: 'Official Test District',
        market: 'Invalid Test Market',
        commodity: 'Live Test Crop',
        arrival_date: 'invalid-date',
        min_price: '1500',
        max_price: '2500',
        modal_price: '2000',
      },
    ];
    const fetchImpl = async (url) => {
      requestUrl = new URL(url);
      return { ok: true, status: 200, statusText: 'OK', json: async () => ({ total: 3, records }) };
    };
    const options = {
      pool,
      apiKey: 'test-api-key',
      state: 'Maharashtra',
      pageSize: 3,
      fetchImpl,
    };
    const firstSync = await syncAgmarknetPrices(options);
    assert.equal(requestUrl.searchParams.get('filters[state]'), 'Maharashtra');
    assert.equal(requestUrl.searchParams.get('api-key'), 'test-api-key');
    assert.equal(firstSync.fetched, 3);
    assert.equal(firstSync.imported, 2);
    assert.equal(firstSync.skipped, 1);

    const price = await pool.query(
      `SELECT mp.min_price, mp.max_price, mp.modal_price, mp.price_unit, mp.is_sample, mp.variety, mp.grade,
              m.state, m.lat, m.lng, m.coordinate_status
       FROM mandi_prices mp JOIN markets m ON m.id = mp.market_id WHERE mp.crop = $1 ORDER BY mp.grade`,
      ['Live Test Crop']
    );
    assert.equal(Number(price.rows[0].min_price), 15);
    assert.equal(Number(price.rows[0].max_price), 25);
    assert.equal(Number(price.rows[0].modal_price), 20);
    assert.equal(price.rows[0].price_unit, 'INR/kg');
    assert.equal(price.rows[0].is_sample, false);
    assert.equal(price.rows.length, 2);
    assert.equal(price.rows[0].variety, 'General');
    assert.equal(price.rows[1].variety, 'General');
    assert.deepEqual(price.rows.map((row) => row.grade), ['FAQ', 'Local']);
    assert.equal(price.rows[0].state, 'Maharashtra');
    assert.equal(price.rows[0].lat, null);
    assert.equal(price.rows[0].lng, null);
    assert.equal(price.rows[0].coordinate_status, 'unverified');
    await applyVerifiedMarketCoordinates(pool, [{
      name: 'Official Test Market',
      district: 'Official Test District',
      state: 'Maharashtra',
      address: 'Official Test Market Yard, Official Test District, Maharashtra',
      lat: 19.9,
      lng: 73.8,
      source: 'Test-only market coordinate fixture',
      sourceUrl: 'https://www.openstreetmap.org/node/456',
      verifiedAt: '2026-12-17T00:00:00.000Z',
      verifiedBy: 'Automated test',
    }]);

    await syncAgmarknetPrices(options);
    const duplicateCheck = await pool.query(
      'SELECT COUNT(*)::int AS count FROM mandi_prices WHERE crop = $1',
      ['Live Test Crop']
    );
    assert.equal(duplicateCheck.rows[0].count, 2);
    const retainedCoordinates = await pool.query(
      `SELECT lat, lng, coordinate_status
       FROM markets
       WHERE name = $1 AND district = $2 AND state = $3`,
      ['Official Test Market', 'Official Test District', 'Maharashtra']
    );
    assert.equal(Number(retainedCoordinates.rows[0].lat), 19.9);
    assert.equal(Number(retainedCoordinates.rows[0].lng), 73.8);
    assert.equal(retainedCoordinates.rows[0].coordinate_status, 'verified');
  });

  await t.test('historical AGMARKNET date filtering paginates results and prevents duplicates', async (subtest) => {
    const isolatedPool = await createIsolatedPool();
    subtest.after(() => isolatedPool.end());
    const recordsByDate = {
      '16/12/2026': [
        { state: 'Maharashtra', district: 'History District', market: 'History Market A', commodity: 'History API Crop', variety: 'Red', arrival_date: '16/12/2026', min_price: '1000', max_price: '2000', modal_price: '1500' },
        { state: 'Maharashtra', district: 'History District', market: 'History Market B', commodity: 'History API Crop', variety: 'Yellow', arrival_date: '16/12/2026', min_price: '1100', max_price: '2100', modal_price: '1600' },
        { state: 'Maharashtra', district: 'History District', market: 'History Market A', commodity: 'History API Crop', variety: 'Red', arrival_date: '16/12/2026', min_price: '1000', max_price: '2000', modal_price: '1500' },
      ],
      '17/12/2026': [
        { state: 'Maharashtra', district: 'History District', market: 'History Market A', commodity: 'History API Crop', variety: 'Red', arrival_date: '17/12/2026', min_price: '1200', max_price: '2200', modal_price: '1700' },
      ],
    };
    const requests = [];
    const options = {
      pool: isolatedPool,
      apiKey: 'test-api-key',
      startDate: '2026-12-16',
      endDate: '2026-12-17',
      pageSize: 2,
      fetchImpl: async (url) => {
        const requestUrl = new URL(url);
        requests.push(requestUrl);
        const date = requestUrl.searchParams.get('filters[arrival_date]');
        const records = recordsByDate[date] ?? [];
        const offset = Number(requestUrl.searchParams.get('offset'));
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          json: async () => ({ total: records.length, records: records.slice(offset, offset + 2) }),
        };
      },
    };
    const first = await syncAgmarknetPrices(options);
    assert.equal(first.datesRequested, 2);
    assert.equal(first.pages, 3);
    assert.equal(first.imported, 4);
    assert.deepEqual(requests.map((url) => url.searchParams.get('filters[arrival_date]')), [
      '16/12/2026', '16/12/2026', '17/12/2026',
    ]);
    assert.ok(requests.every((url) => url.searchParams.get('filters[state]') === null));
    assert.deepEqual(requests.map((url) => url.searchParams.get('offset')), ['0', '2', '0']);

    await syncAgmarknetPrices(options);
    const stored = await isolatedPool.query(
      'SELECT recorded_on FROM mandi_prices WHERE crop = $1',
      ['History API Crop']
    );
    assert.equal(stored.rows.length, 3);
    assert.equal(new Set(stored.rows.map((row) => formatDateOnly(row.recorded_on))).size, 2);
  });

  await t.test('historical API retries rate limits and reports committed partial imports on failure', async (subtest) => {
    const isolatedPool = await createIsolatedPool();
    subtest.after(() => isolatedPool.end());
    let attempts = 0;
    const sleepDelays = [];
    const okRecord = {
      state: 'Maharashtra',
      district: 'Partial District',
      market: 'Partial History Market',
      commodity: 'Partial History Crop',
      arrival_date: '16/12/2026',
      min_price: '1000',
      max_price: '2000',
      modal_price: '1500',
    };
    await syncAgmarknetPrices({
      pool: isolatedPool,
      apiKey: 'test-api-key',
      startDate: '2026-12-16',
      endDate: '2026-12-16',
      maxRetries: 1,
      sleepImpl: async (delay) => sleepDelays.push(delay),
      fetchImpl: async () => {
        attempts += 1;
        if (attempts === 1) return { ok: false, status: 429, statusText: 'Too Many Requests', headers: { get: () => '0' } };
        return { ok: true, json: async () => ({ total: 1, records: [okRecord] }) };
      },
    });
    assert.equal(attempts, 2);
    assert.deepEqual(sleepDelays, [0]);

    await assert.rejects(
      syncAgmarknetPrices({
        pool: isolatedPool,
        apiKey: 'test-api-key',
        state: 'Maharashtra',
        startDate: '2026-12-19',
        endDate: '2026-12-19',
        fetchImpl: async () => ({
          ok: true,
          json: async () => ({
            total: 1,
            records: [{ ...okRecord, state: 'Gujarat', arrival_date: '18/12/2026' }],
          }),
        }),
      }),
      /outside the requested date\/state filter/
    );
    const wronglyFiltered = await isolatedPool.query(
      `SELECT COUNT(*)::int AS count FROM mandi_prices mp
       JOIN markets m ON m.id = mp.market_id WHERE mp.crop = $1 AND m.state = 'Gujarat'`,
      ['Partial History Crop']
    );
    assert.equal(wronglyFiltered.rows[0].count, 0);

    await assert.rejects(
      syncAgmarknetPrices({
        pool: isolatedPool,
        apiKey: 'test-api-key',
        startDate: '2026-12-16',
        endDate: '2026-12-17',
        maxRetries: 0,
        fetchImpl: async (url) => {
          if (new URL(url).searchParams.get('filters[arrival_date]') === '17/12/2026') {
            return { ok: false, status: 503, statusText: 'Unavailable' };
          }
          return { ok: true, json: async () => ({ total: 1, records: [okRecord] }) };
        },
      }),
      /stopped on 2026-12-17; 1 valid records were committed/
    );
    const persisted = await isolatedPool.query('SELECT COUNT(*)::int AS count FROM mandi_prices WHERE crop = $1', ['Partial History Crop']);
    assert.equal(persisted.rows[0].count, 1);

    const originalConnect = isolatedPool.connect.bind(isolatedPool);
    const transactionCommands = [];
    isolatedPool.connect = async () => {
      const client = await originalConnect();
      const originalQuery = client.query.bind(client);
      return {
        query: async (sql, values) => {
          if (typeof sql === 'string') transactionCommands.push(sql.trim().toUpperCase());
          if (typeof sql === 'string' && sql.startsWith('INSERT INTO mandi_prices')) {
            throw new Error('Injected historical storage failure.');
          }
          return originalQuery(sql, values);
        },
        release: () => client.release(),
      };
    };
    await assert.rejects(
      syncAgmarknetPrices({
        pool: isolatedPool,
        apiKey: 'test-api-key',
        startDate: '2026-12-18',
        endDate: '2026-12-18',
        fetchImpl: async () => ({ ok: true, json: async () => ({ total: 1, records: [{ ...okRecord, market: 'Rollback History Market', commodity: 'Rollback History Crop', arrival_date: '18/12/2026' }] }) }),
      }),
      /Injected historical storage failure/
    );
    assert.ok(transactionCommands.includes('BEGIN'));
    assert.ok(transactionCommands.includes('ROLLBACK'));
    assert.equal(transactionCommands.includes('COMMIT'), false);
  });

  await t.test('AGMARKNET CSV imports preserve grades and are repeatable', async (subtest) => {
    const isolatedPool = await createIsolatedPool();
    subtest.after(() => isolatedPool.end());
    const csv = [
      'State,District,Market,Commodity,Variety,Grade,Arrival_Date,Min_x0020_Price,Max_x0020_Price,Modal_x0020_Price',
      'Maharashtra,District,Grade Market,Tomato,Red,FAQ,17/12/2026,1000,2000,1500',
      'Maharashtra,District,Grade Market,Tomato,Red,FAQ,17/12/2026,1000,2000,1500',
      'Maharashtra,District,Grade Market,Tomato,Red,Average,17/12/2026,1100,2100,1700',
      'Maharashtra,District,Invalid Market,Tomato,Red,FAQ,not-a-date,1000,2000,1500',
    ].join('\r\n');
    const parsed = parseAgmarknetCsv(csv);
    assert.equal(parsed.inputRows, 4);
    assert.equal(parsed.records.length, 2);
    assert.equal(parsed.duplicateRowsSkipped, 1);
    assert.equal(parsed.invalidRows, 1);
    assert.deepEqual(parsed.records.map((record) => record.grade), ['FAQ', 'Average']);
    assert.equal(parsed.records[0].modalPrice, 15);
    await isolatedPool.query(
      `INSERT INTO markets (name, district, state)
       VALUES ('Grade Market', 'District', 'Maharashtra')`
    );

    const options = {
      pool: isolatedPool,
      filePath: 'fixture.csv',
      readFile: async () => csv,
    };
    const first = await importAgmarknetCsv(options);
    const second = await importAgmarknetCsv(options);
    assert.equal(first.importedRows, 2);
    assert.equal(first.duplicateRowsSkipped, 1);
    assert.equal(first.invalidRows, 1);
    assert.equal(second.importedRows, 2);
    assert.notEqual(first.importBatchId, second.importBatchId);
    const stored = await isolatedPool.query(
      'SELECT grade, modal_price, source, is_sample, import_batch_id FROM mandi_prices WHERE crop = $1 ORDER BY grade',
      ['Tomato']
    );
    assert.equal(stored.rows.length, 2);
    assert.deepEqual(stored.rows.map((row) => row.grade), ['Average', 'FAQ']);
    assert.deepEqual(stored.rows.map((row) => Number(row.modal_price)), [17, 15]);
    assert.ok(stored.rows.every((row) => row.source.includes('AGMARKNET')));
    assert.ok(stored.rows.every((row) => row.is_sample === false));
    assert.ok(stored.rows.every((row) => String(row.import_batch_id) === String(second.importBatchId)));
    const importMetadata = await isolatedPool.query(
      `SELECT file_name, status, input_rows, rows_processed, duplicate_rows_skipped, invalid_rows,
              date_from, date_to
       FROM mandi_price_imports WHERE id = $1`,
      [second.importBatchId]
    );
    const metadataRow = importMetadata.rows[0];
    assert.deepEqual({
      ...metadataRow,
      date_from: new Date(metadataRow.date_from).toISOString().slice(0, 10),
      date_to: new Date(metadataRow.date_to).toISOString().slice(0, 10),
    }, {
      file_name: 'fixture.csv',
      status: 'completed',
      input_rows: 4,
      rows_processed: 2,
      duplicate_rows_skipped: 1,
      invalid_rows: 1,
      date_from: new Date(metadataRow.date_from).toISOString().slice(0, 10),
      date_to: new Date(metadataRow.date_to).toISOString().slice(0, 10),
    });

    const conflictingCsv = `${csv}\r\nMaharashtra,District,Grade Market,Tomato,Red,FAQ,17/12/2026,1000,2000,1600`;
    assert.throws(() => parseAgmarknetCsv(conflictingCsv), /conflicting duplicate prices/);
    assert.throws(
      () => parseAgmarknetCsv('State,District,Market,Commodity,Arrival_Date,Min_Price,Max_Price,Modal_Price\r\n'),
      /missing the required variety column/
    );
    assert.throws(
      () => parseAgmarknetCsv('Commodity,Price on 15 Dec,Price on 14 Dec\r\nTomato,1200,1100\r\n'),
      /missing the required state column/
    );

    await assert.rejects(
      importAgmarknetCsv({
        ...options,
        readFile: async () => csv.replaceAll('Grade Market', 'Unmapped Market'),
      }),
      /Could not resolve exact market identity/
    );
    const unmapped = await isolatedPool.query(
      `SELECT COUNT(*)::int AS count FROM markets WHERE name = 'Unmapped Market'`
    );
    assert.equal(unmapped.rows[0].count, 0);
  });

  await t.test('grade-aware migration preserves legacy prices and allows distinct grades', async (subtest) => {
    const legacyDb = newDb({ autoCreateForeignKeyIndices: true });
    const legacyPool = new (legacyDb.adapters.createPg().Pool)();
    subtest.after(() => legacyPool.end());
    await legacyPool.query(
      `CREATE TABLE mandi_prices (
         id BIGSERIAL PRIMARY KEY,
         market_id BIGINT NOT NULL,
         crop TEXT NOT NULL,
         variety TEXT NOT NULL,
         recorded_on DATE NOT NULL,
         min_price NUMERIC NOT NULL,
         max_price NUMERIC NOT NULL,
         modal_price NUMERIC NOT NULL,
         source TEXT NOT NULL,
         price_unit TEXT NOT NULL DEFAULT 'INR/kg',
         is_sample BOOLEAN NOT NULL DEFAULT FALSE
       )`
    );
    await legacyPool.query(
      `CREATE UNIQUE INDEX idx_mandi_price_record_source_variety
       ON mandi_prices(market_id, crop, variety, recorded_on, source)`
    );
    await legacyPool.query(
      `INSERT INTO mandi_prices (market_id, crop, variety, recorded_on, min_price, max_price, modal_price, source)
       VALUES (7, 'Tomato', 'Red', '2026-12-17', 10, 20, 15, 'AGMARKNET')`
    );

    const client = await legacyPool.connect();
    try {
      await client.query('BEGIN');
      await migrateMandiPriceGrade(client);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    const legacyRows = await legacyPool.query('SELECT id, grade FROM mandi_prices');
    assert.equal(legacyRows.rows.length, 1);
    assert.equal(legacyRows.rows[0].id, 1);
    assert.equal(legacyRows.rows[0].grade, 'General');
    await legacyPool.query(
      `INSERT INTO mandi_prices (market_id, crop, variety, grade, recorded_on, min_price, max_price, modal_price, source)
       VALUES (7, 'Tomato', 'Red', 'FAQ', '2026-12-17', 11, 21, 17, 'AGMARKNET')`
    );
    const allGrades = await legacyPool.query('SELECT grade FROM mandi_prices ORDER BY grade');
    assert.deepEqual(allGrades.rows.map((row) => row.grade), ['FAQ', 'General']);
  });

  await t.test('phase2 migration snapshots legacy markets and reports coordinate review states', async (subtest) => {
    const isolatedPool = await createIsolatedPool();
    subtest.after(() => isolatedPool.end());
    const { rows: markets } = await isolatedPool.query(
      `INSERT INTO markets (name, district, state)
       VALUES ('Legacy Target Market', 'Legacy District', 'Maharashtra') RETURNING id`
    );
    await isolatedPool.query(
      `INSERT INTO mandi_prices (market_id, crop, variety, grade, recorded_on, min_price, max_price, modal_price, source)
       VALUES ($1, 'Tomato', 'General', 'General', '2026-12-17', 10, 20, 15, 'AGMARKNET')`,
      [markets[0].id]
    );

    const client = await isolatedPool.connect();
    try {
      await client.query('BEGIN');
      const originalQuery = client.query.bind(client);
      const migrationClient = {
        query: (sql, values) => {
          if (typeof sql === 'string' && (
            sql.includes('CREATE TABLE IF NOT EXISTS mandi_price_imports')
            || sql.includes('CREATE TABLE IF NOT EXISTS phase2_legacy_market_targets')
            || sql.startsWith('ALTER TABLE markets DROP CONSTRAINT')
            || sql.startsWith('ALTER TABLE markets ADD CONSTRAINT')
          )) {
            return Promise.resolve({ rows: [] });
          }
          return originalQuery(sql, values);
        },
      };
      const migration = await migratePhase2MarketIntelligence(migrationClient);
      assert.equal(migration.legacyTargetsCaptured, 1);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }

    await isolatedPool.query(
      `UPDATE markets SET coordinate_status = 'needs_review' WHERE id = $1`,
      [markets[0].id]
    );
    const needsReview = await getMarketCoordinateReport(isolatedPool);
    assert.equal(needsReview.legacyTargets.total, 1);
    assert.equal(needsReview.legacyTargets.needsReview, 1);

    const updated = await applyVerifiedMarketCoordinates(isolatedPool, [{
      name: 'Legacy Target Market',
      district: 'Legacy District',
      state: 'Maharashtra',
      address: 'Legacy Market Yard, Legacy District, Maharashtra',
      lat: 19.5,
      lng: 73.5,
      source: 'Test-only exact yard feature',
      sourceUrl: 'https://www.openstreetmap.org/node/987',
      verifiedAt: '2026-12-17T00:00:00.000Z',
      verifiedBy: 'Automated test',
    }]);
    assert.equal(updated.updated, 1);
    const verified = await getMarketCoordinateReport(isolatedPool);
    assert.equal(verified.legacyTargets.verified, 1);
    assert.equal(verified.overall.eligibleNetReturnMarkets, 1);
    assert.equal(verified.targetMarkets[0].address, 'Legacy Market Yard, Legacy District, Maharashtra');
  });

  await t.test('registration, duplicate registration and login', async () => {
    await register('farmer1@test.local', 'farmer', 'Farmer One');
    await register('farmer2@test.local', 'farmer', 'Farmer Two');
    await register('buyer1@test.local', 'buyer', 'Buyer One');
    await register('buyer2@test.local', 'buyer', 'Buyer Two');
    await register('logistics@test.local', 'logistics', 'Logistics User');

    const duplicate = await request(app).post('/api/auth/register').send({
      name: 'Duplicate', email: 'farmer1@test.local', password: 'TestPass123!', role: 'farmer',
    });
    assert.equal(duplicate.status, 409);

    const loginResponse = await login('farmer1@test.local');
    assert.ok(loginResponse.token);

    const me = await request(app).get('/api/auth/me').set(auth(loginResponse.token));
    assert.equal(me.status, 200);
    assert.equal(me.body.user.email, 'farmer1@test.local');

    global.__tokens = {
      farmer1: loginResponse.token,
      farmer2: (await login('farmer2@test.local')).token,
      buyer1: (await login('buyer1@test.local')).token,
      buyer2: (await login('buyer2@test.local')).token,
      logistics: (await login('logistics@test.local')).token,
    };
  });

  await t.test('sample market prices, trend, forecast, and net comparison', async () => {
    const { rows: markets } = await pool.query(
      `INSERT INTO markets
       (name, district, state, lat, lng, coordinate_status, coordinate_verified_address, coordinate_source,
          coordinate_source_url, coordinate_verified_at, coordinate_verified_by)
       VALUES
       ('Test Market A', 'Test District', 'Maharashtra', 20, 73, 'verified', 'Test Market A Yard address', 'test fixture', 'https://www.openstreetmap.org/node/789', '2026-12-17T00:00:00.000Z', 'Automated test'),
       ('Test Market B', 'Test District', 'Maharashtra', 20.2, 73.2, 'verified', 'Test Market B Yard address', 'test fixture', 'https://www.openstreetmap.org/node/790', '2026-12-17T00:00:00.000Z', 'Automated test')
       RETURNING id, name`
    );
    const { rows: sameNameDifferentState } = await pool.query(
      `INSERT INTO markets
         (name, district, state, lat, lng, coordinate_status, coordinate_verified_address, coordinate_source,
          coordinate_source_url, coordinate_verified_at, coordinate_verified_by)
       VALUES ('Test Market A', 'Test District', 'Gujarat', 20.4, 73.4, 'verified', 'Different State Test Market Yard',
               'test fixture', 'https://www.openstreetmap.org/node/791',
               '2026-12-17T00:00:00.000Z', 'Automated test')
       RETURNING id, name`
    );
    const { rows: unverifiedMarket } = await pool.query(
      `INSERT INTO markets (name, district, state)
       VALUES ('Test Market C', 'Test District', 'Maharashtra')
       RETURNING id, name`
    );
    markets.push(sameNameDifferentState[0]);
    markets.push(unverifiedMarket[0]);
    for (let day = 0; day < 3; day += 1) {
      for (let marketIndex = 0; marketIndex < markets.length; marketIndex += 1) {
        const modal = 20 + day + marketIndex;
        await pool.query(
          `INSERT INTO mandi_prices (market_id, crop, recorded_on, min_price, max_price, modal_price, source, is_sample)
           VALUES ($1, 'Tomato', $2, $3, $4, $5, 'Test sample dataset', TRUE)`,
          [markets[marketIndex].id, `2026-12-${String(14 + day).padStart(2, '0')}`, modal - 2, modal + 2, modal]
        );
      }
    }

    const prices = await request(app).get('/api/markets/prices?crop=Tomato').set(auth(global.__tokens.buyer1));
    assert.equal(prices.status, 200);
    assert.equal(prices.body.prices.length, 4);
    assert.ok(prices.body.prices.every((price) => price.isSample));
    assert.equal(new Set(prices.body.prices.map((price) => price.marketId)).size, 4);
    assert.equal(prices.body.prices.filter((price) => price.coordinateStatus === 'verified').length, 3);
    assert.equal(prices.body.prices.filter((price) => price.coordinateStatus === 'unverified').length, 1);

    const officialPrices = await request(app).get('/api/markets/prices?crop=Live%20Test%20Crop').set(auth(global.__tokens.buyer1));
    assert.equal(officialPrices.status, 200);
    assert.equal(officialPrices.body.prices.length, 2);
    assert.ok(officialPrices.body.prices.every((price) => !price.isSample && price.priceUnit === 'INR/kg'));
    assert.ok(officialPrices.body.prices.every((price) => price.recordedOn === '2026-12-16'));
    assert.deepEqual(officialPrices.body.prices.map((price) => price.grade), ['FAQ', 'Local']);
    const sourceStatus = await request(app).get('/api/markets/source-status').set(auth(global.__tokens.buyer1));
    assert.equal(sourceStatus.status, 200);
    assert.equal(sourceStatus.body.officialRecords, 2);
    assert.equal(sourceStatus.body.latestOfficialDate, '2026-12-16');
    assert.equal(sourceStatus.body.sampleRecords > 0, true);

    const liveRecommendation = await request(app).get('/api/markets/recommendation?crop=Live%20Test%20Crop&qty=100')
      .set(auth(global.__tokens.farmer1));
    assert.equal(liveRecommendation.status, 200);
    assert.ok(liveRecommendation.body.recommendation, JSON.stringify(liveRecommendation.body));
    assert.equal(liveRecommendation.body.recommendation.market, 'Official Test Market');
    assert.equal(liveRecommendation.body.recommendation.modalPrice, 21);
    assert.equal(liveRecommendation.body.recommendation.isSample, false);

    const trends = await request(app).get('/api/markets/trends?crop=Tomato').set(auth(global.__tokens.buyer1));
    assert.equal(trends.status, 200);
    assert.equal(trends.body.observations.length, 12);
    assert.equal(trends.body.forecast.warning.includes('sample'), true);

    const insufficientSeasonality = await request(app).get('/api/markets/seasonality?crop=Live%20Test%20Crop')
      .set(auth(global.__tokens.buyer1));
    assert.equal(insufficientSeasonality.status, 200);
    assert.equal(insufficientSeasonality.body.available, false);

    for (let year = 2024; year <= 2025; year += 1) {
      for (let month = 0; month < 12; month += 1) {
        const recordedOn = new Date(Date.UTC(year, month, 15)).toISOString().slice(0, 10);
        const modalPrice = 20 + month + (year - 2024);
        await pool.query(
          `INSERT INTO mandi_prices (market_id, crop, recorded_on, min_price, max_price, modal_price, source, is_sample)
           VALUES ($1, 'Seasonality Test Crop', $2, $3, $4, $5, 'Test-only fixture', FALSE)`,
          [markets[0].id, recordedOn, modalPrice - 1, modalPrice + 1, modalPrice]
        );
      }
    }
    const seasonality = await request(app).get('/api/markets/seasonality?crop=Seasonality%20Test%20Crop')
      .set(auth(global.__tokens.buyer1));
    assert.equal(seasonality.status, 200);
    assert.equal(seasonality.body.available, true, JSON.stringify(seasonality.body));
    assert.deepEqual(seasonality.body.years, [2024, 2025]);
    assert.equal(seasonality.body.monthly.length, 12);
    assert.equal(seasonality.body.observationCount, 24);
    assert.equal(seasonality.body.markets[0].available, true);
    assert.equal(seasonality.body.markets[0].highPricePeriod.month, 12);
    assert.equal(seasonality.body.markets[0].lowPricePeriod.month, 1);
    assert.equal(seasonality.body.markets[0].yearOverYearChanges.length, 12);
    assert.match(seasonality.body.warning, /not a crop-growing calendar/);
    const historicalTrend = await request(app).get('/api/markets/trends?crop=Seasonality%20Test%20Crop')
      .set(auth(global.__tokens.buyer1));
    assert.equal(historicalTrend.status, 200);
    assert.equal(historicalTrend.body.trendProjection.observations, 24);
    assert.ok(historicalTrend.body.trendProjection.lower <= historicalTrend.body.trendProjection.estimate);
    assert.ok(historicalTrend.body.trendProjection.estimate <= historicalTrend.body.trendProjection.upper);
    const dailyHistory = await request(app).get('/api/markets/history?crop=Seasonality%20Test%20Crop&interval=daily')
      .set(auth(global.__tokens.buyer1));
    assert.equal(dailyHistory.status, 200);
    assert.equal(dailyHistory.body.available, true);
    assert.equal(dailyHistory.body.distinctDates, 24);
    assert.equal(dailyHistory.body.series.length, 1);
    assert.equal(dailyHistory.body.series[0].statistics.periodCount, 24);
    assert.equal(dailyHistory.body.series[0].statistics.minPrice, 20);
    const weeklyHistory = await request(app).get('/api/markets/history?crop=Seasonality%20Test%20Crop&interval=weekly')
      .set(auth(global.__tokens.buyer1));
    assert.equal(weeklyHistory.status, 200);
    assert.equal(weeklyHistory.body.interval, 'weekly');
    assert.equal(weeklyHistory.body.series[0].statistics.periodCount, 24);
    const monthlyHistory = await request(app).get('/api/markets/history?crop=Seasonality%20Test%20Crop&interval=monthly&startDate=2025-01-01&endDate=2025-12-31')
      .set(auth(global.__tokens.buyer1));
    assert.equal(monthlyHistory.status, 200);
    assert.equal(monthlyHistory.body.series[0].statistics.periodCount, 12);
    assert.equal(monthlyHistory.body.historicalPeriod.startDate, '2025-01-15');
    const badHistoryRange = await request(app).get('/api/markets/history?crop=Seasonality%20Test%20Crop&startDate=2025-12-31&endDate=2025-01-01')
      .set(auth(global.__tokens.buyer1));
    assert.equal(badHistoryRange.status, 400);
    const oneDateHistory = await request(app).get('/api/markets/history?crop=Live%20Test%20Crop')
      .set(auth(global.__tokens.buyer1));
    assert.equal(oneDateHistory.body.available, false);
    assert.equal(oneDateHistory.body.distinctDates, 1);
    const sampleOnlyHistory = await request(app).get('/api/markets/history?crop=Tomato')
      .set(auth(global.__tokens.buyer1));
    assert.equal(sampleOnlyHistory.body.available, false);
    assert.equal(sampleOnlyHistory.body.observationCount, 0);
    const historicalEvaluation = await request(app).get('/api/markets/evaluation?crop=Seasonality%20Test%20Crop')
      .set(auth(global.__tokens.buyer1));
    assert.equal(historicalEvaluation.status, 200);
    assert.ok(Number.isFinite(historicalEvaluation.body.modelComparison.linearTrend.mae));

    const evaluation = await request(app).get('/api/markets/evaluation?crop=Tomato').set(auth(global.__tokens.buyer1));
    assert.equal(evaluation.status, 200);
    assert.equal(evaluation.body.split.trainDays, 2);
    assert.equal(evaluation.body.split.testDays, 1);
    assert.equal(evaluation.body.isSample, true);
    assert.ok(Number.isFinite(evaluation.body.modelComparison.meanBaseline.rmse));
    assert.ok(Number.isFinite(evaluation.body.modelComparison.linearTrend.rmse));

    const marketDemand = await request(app).get('/api/markets/demand').set(auth(global.__tokens.buyer1));
    assert.equal(marketDemand.status, 200);
    assert.match(marketDemand.body.source, /User-submitted/);

    for (let marketIndex = 0; marketIndex < markets.length; marketIndex += 1) {
      const modalPrice = 30 + marketIndex;
      await pool.query(
        `INSERT INTO mandi_prices (market_id, crop, recorded_on, min_price, max_price, modal_price, source, is_sample)
         VALUES ($1, 'Tomato Net Test Crop', '2026-12-17', $2, $3, $4, 'Official test fixture', FALSE)`,
        [markets[marketIndex].id, modalPrice - 1, modalPrice + 1, modalPrice]
      );
    }

    const comparison = await request(app).get('/api/markets/recommendation?crop=Tomato%20Net%20Test%20Crop&qty=100').set(auth(global.__tokens.buyer1));
    assert.equal(comparison.status, 200);
    assert.equal(comparison.body.markets.length, 3);
    assert.equal(comparison.body.recommendation.isSample, false);
    assert.equal(comparison.body.markets.every((market) => market.coordinatesVerified), true);
    assert.ok(comparison.body.markets.every((market) => !market.isSample));
    assert.equal(new Set(comparison.body.markets.map((market) => market.state)).size, 2);
    assert.equal(new Set(comparison.body.markets.map((market) => market.marketId)).size, 3);
    assert.equal(comparison.body.assumptions.transportCostPerKm, 8);
    assert.equal(
      comparison.body.recommendation.estimatedNetReturn,
      Number((comparison.body.recommendation.modalPrice * 100 - comparison.body.recommendation.transportCost).toFixed(2))
    );
    const overriddenRate = await request(app).get('/api/markets/recommendation?crop=Tomato%20Net%20Test%20Crop&qty=100&transportRate=12')
      .set(auth(global.__tokens.buyer1));
    assert.equal(overriddenRate.body.assumptions.transportCostPerKm, 12);
    const sampleOnlyComparison = await request(app).get('/api/markets/recommendation?crop=Tomato&qty=100')
      .set(auth(global.__tokens.buyer1));
    assert.equal(sampleOnlyComparison.body.recommendation, null);
    assert.equal(sampleOnlyComparison.body.markets.length, 0);
    const configuredRate = process.env.TRANSPORT_COST_PER_KM_INR;
    delete process.env.TRANSPORT_COST_PER_KM_INR;
    const missingRate = await request(app).get('/api/markets/recommendation?crop=Tomato%20Net%20Test%20Crop&qty=100')
      .set(auth(global.__tokens.buyer1));
    process.env.TRANSPORT_COST_PER_KM_INR = configuredRate;
    assert.equal(missingRate.status, 200);
    assert.equal(missingRate.body.recommendation, null);
    assert.deepEqual(missingRate.body.missingRequirements, ['transportRate (INR per estimated road kilometre)']);
    assert.match(missingRate.body.warning, /no transport estimate is generated/);
  });

  await t.test('JWT and role authorization', async () => {
    const noToken = await request(app).post('/api/listings').send({ crop: 'Tomato', qty: 10, price: 20 });
    assert.equal(noToken.status, 401);

    const wrongRoleListing = await request(app).post('/api/listings').set(auth(global.__tokens.buyer1)).send({ crop: 'Tomato', qty: 10, price: 20 });
    assert.equal(wrongRoleListing.status, 403);

    const wrongRoleDemand = await request(app).post('/api/demand').set(auth(global.__tokens.farmer1)).send({ crop: 'Tomato', requested_qty: 10, target_price: 20 });
    assert.equal(wrongRoleDemand.status, 403);
  });

  await t.test('farmer listing creation and retrieval', async () => {
    const created = await request(app).post('/api/listings').set(auth(global.__tokens.farmer1)).send({ crop: 'Tomato', qty: 70, price: 24 });
    assert.equal(created.status, 201);
    assert.equal(created.body.listing.crop, 'Tomato');

    const active = await request(app).get('/api/listings/active').set(auth(global.__tokens.buyer1));
    assert.equal(active.status, 200);
    assert.ok(active.body.listings.some((listing) => listing.id === created.body.listing.id));
  });

  await t.test('buyer demand creation and retrieval', async () => {
    const created = await request(app).post('/api/demand').set(auth(global.__tokens.buyer1)).send({ crop: 'Tomato', requested_qty: 100, target_price: 25, deadline: 'tomorrow' });
    assert.equal(created.status, 201);
    assert.equal(created.body.demand.crop, 'Tomato');

    const active = await request(app).get('/api/demand/active').set(auth(global.__tokens.farmer1));
    assert.equal(active.status, 200);
    assert.ok(active.body.demands.some((demand) => demand.id === created.body.demand.id));
    global.__demandOne = created.body.demand.id;
  });

  await t.test('partial quantity allocation and rollback', async () => {
    const secondListing = await request(app).post('/api/listings').set(auth(global.__tokens.farmer2)).send({ crop: 'Tomato', qty: 20, price: 23 });
    assert.equal(secondListing.status, 201);

    const demandState = await pool.query('SELECT matched_qty FROM demand_pool WHERE id = $1', [global.__demandOne]);
    assert.equal(Number(demandState.rows[0].matched_qty), 90);
    const allocations = await pool.query('SELECT SUM(allocated_qty) AS allocated FROM demand_allocations WHERE demand_id = $1', [global.__demandOne]);
    assert.equal(Number(allocations.rows[0].allocated), 90);

    const rollbackListing = await request(app).post('/api/listings').set(auth(global.__tokens.farmer1)).send({
      crop: 'Rollback Test', qty: 20, price: 20, grade: 'processing',
    });
    const rollbackDemand = await request(app).post('/api/demand').set(auth(global.__tokens.buyer2)).send({
      crop: 'Rollback Test', requested_qty: 20, target_price: 25, minGrade: 'A',
    });
    assert.equal(Number(rollbackDemand.body.demand.matchedQty), 0);
    await pool.query('UPDATE produce_listings SET grade = $1 WHERE id = $2', ['A', rollbackListing.body.listing.id]);

    const originalConnect = pool.connect;
    const transactionCommands = [];
    pool.connect = async () => {
      const client = await originalConnect();
      return {
        query: async (sql, values) => {
          if (typeof sql === 'string') transactionCommands.push(sql.trim().toUpperCase());
          if (typeof sql === 'string' && sql.startsWith('UPDATE demand_pool SET matched_qty')) {
            throw new Error('Injected failure to verify allocation rollback.');
          }
          return client.query(sql, values);
        },
        release: () => client.release(),
      };
    };
    try {
      const failedAllocation = await request(app).post(`/api/demand/${rollbackDemand.body.demand.id}/join`)
        .set(auth(global.__tokens.farmer1)).send({});
      assert.equal(failedAllocation.status, 500);
      assert.ok(transactionCommands.includes('BEGIN'));
      assert.ok(transactionCommands.includes('ROLLBACK'));
      assert.equal(transactionCommands.includes('COMMIT'), false);
    } finally {
      pool.connect = originalConnect;
    }

    const noSupply = await request(app).post('/api/demand').set(auth(global.__tokens.buyer2)).send({ crop: 'Wheat', requested_qty: 30, target_price: 30 });
    assert.equal(noSupply.status, 201);
    const insufficient = await request(app).post(`/api/demand/${noSupply.body.demand.id}/join`).set(auth(global.__tokens.buyer2)).send({});
    assert.equal(insufficient.status, 409);

    const demandAfterRollback = await pool.query('SELECT matched_qty FROM demand_pool WHERE id = $1', [noSupply.body.demand.id]);
    assert.equal(Number(demandAfterRollback.rows[0].matched_qty), 0);
  });

  await t.test('multiple farmers and one-farmer/multiple-buyer scenarios', async () => {
    await request(app).post('/api/listings').set(auth(global.__tokens.farmer1)).send({ crop: 'Corn', qty: 40, price: 19 });
    await request(app).post('/api/listings').set(auth(global.__tokens.farmer2)).send({ crop: 'Corn', qty: 60, price: 18 });
    const buyerDemand = await request(app).post('/api/demand').set(auth(global.__tokens.buyer2)).send({ crop: 'Corn', requested_qty: 90, target_price: 20 });
    assert.equal(buyerDemand.status, 201);
    assert.equal(Number(buyerDemand.body.demand.matchedQty), 90);
    const farmers = await pool.query('SELECT COUNT(DISTINCT pl.farmer_id)::int AS count FROM demand_allocations a JOIN produce_listings pl ON pl.id = a.listing_id WHERE a.demand_id = $1', [buyerDemand.body.demand.id]);
    assert.equal(farmers.rows[0].count, 2);

    await request(app).post('/api/listings').set(auth(global.__tokens.farmer1)).send({ crop: 'Peas', qty: 100, price: 20 });
    const buyerDemand1 = await request(app).post('/api/demand').set(auth(global.__tokens.buyer1)).send({ crop: 'Peas', requested_qty: 40, target_price: 20 });
    const buyerDemand2 = await request(app).post('/api/demand').set(auth(global.__tokens.buyer2)).send({ crop: 'Peas', requested_qty: 40, target_price: 20 });
    assert.equal(Number(buyerDemand1.body.demand.matchedQty), 40);
    assert.equal(Number(buyerDemand2.body.demand.matchedQty), 40);
    const peaseAllocations = await pool.query('SELECT COUNT(DISTINCT demand_id)::int AS count FROM demand_allocations WHERE listing_id = (SELECT id FROM produce_listings WHERE crop = $1 LIMIT 1)', ['Peas']);
    assert.equal(peaseAllocations.rows[0].count, 2);
  });

  await t.test('distance-limited demand requires usable coordinates for matching', async () => {
    const buyer = await pool.query('SELECT id, lat, lng FROM users WHERE email = $1', ['buyer2@test.local']);
    const buyerId = buyer.rows[0].id;
    try {
      await pool.query('UPDATE users SET lat = NULL, lng = NULL WHERE id = $1', [buyerId]);
      const missingBuyerLocation = await request(app).post('/api/demand').set(auth(global.__tokens.buyer2)).send({
        crop: 'Radius Missing Location',
        requested_qty: 20,
        target_price: 25,
        maxDistanceKm: 20,
      });
      assert.equal(missingBuyerLocation.status, 400);

      await pool.query('UPDATE users SET lat = $1, lng = $2 WHERE id = $3', [20, 73, buyerId]);
      const demand = await request(app).post('/api/demand').set(auth(global.__tokens.buyer2)).send({
        crop: 'Radius Missing Location',
        requested_qty: 20,
        target_price: 25,
        maxDistanceKm: 20,
      });
      assert.equal(demand.status, 201);

      await pool.query('UPDATE users SET lat = NULL, lng = NULL WHERE id = $1', [buyerId]);
      const listing = await request(app).post('/api/listings').set(auth(global.__tokens.farmer1)).send({
        crop: 'Radius Missing Location',
        qty: 20,
        price: 20,
      });
      assert.equal(listing.status, 201);

      const state = await pool.query('SELECT matched_qty FROM demand_pool WHERE id = $1', [demand.body.demand.id]);
      assert.equal(Number(state.rows[0].matched_qty), 0);
      const join = await request(app).post(`/api/demand/${demand.body.demand.id}/join`)
        .set(auth(global.__tokens.farmer1)).send({});
      assert.equal(join.status, 409);
    } finally {
      await pool.query('UPDATE users SET lat = $1, lng = $2 WHERE id = $3', [buyer.rows[0].lat, buyer.rows[0].lng, buyerId]);
    }
  });

  await t.test('quality grading filters demand supply and supports offer negotiation', async () => {
    const lowGradeListing = await request(app).post('/api/listings').set(auth(global.__tokens.farmer1)).send({
      crop: 'Pumpkin', qty: 30, price: 20, grade: 'processing', harvestDate: '2026-12-16',
    });
    assert.equal(lowGradeListing.status, 201);

    const gradeDemand = await request(app).post('/api/demand').set(auth(global.__tokens.buyer1)).send({
      crop: 'Pumpkin', requested_qty: 50, target_price: 30, minGrade: 'A', maxDistanceKm: 20,
    });
    assert.equal(gradeDemand.status, 201);
    assert.equal(Number(gradeDemand.body.demand.matchedQty), 0);

    const eligibleListing = await request(app).post('/api/listings').set(auth(global.__tokens.farmer2)).send({
      crop: 'Pumpkin', qty: 40, price: 22, grade: 'A',
    });
    assert.equal(eligibleListing.status, 201);
    const refreshedDemand = await request(app).get('/api/demand/active').set(auth(global.__tokens.buyer1));
    const pumpkinDemand = refreshedDemand.body.demands.find((item) => item.id === gradeDemand.body.demand.id);
    assert.equal(Number(pumpkinDemand.matchedQty), 40);

    const offer = await request(app).post('/api/offers').set(auth(global.__tokens.buyer1)).send({
      demandId: gradeDemand.body.demand.id,
      listingId: eligibleListing.body.listing.id,
      quantity: 20,
      unitPrice: 25,
    });
    assert.equal(offer.status, 201);
    const wrongParticipant = await request(app).post(`/api/offers/${offer.body.offer.id}/respond`)
      .set(auth(global.__tokens.farmer1)).send({ action: 'accept' });
    assert.equal(wrongParticipant.status, 403);

    const counter = await request(app).post(`/api/offers/${offer.body.offer.id}/respond`)
      .set(auth(global.__tokens.farmer2)).send({ action: 'counter', quantity: 15, unitPrice: 24 });
    assert.equal(counter.status, 201);
    const accepted = await request(app).post(`/api/offers/${counter.body.offer.id}/respond`)
      .set(auth(global.__tokens.buyer1)).send({ action: 'accept' });
    assert.equal(accepted.status, 200);
    assert.equal(Number(accepted.body.order.quantity), 15);
    const duplicateAcceptance = await request(app).post(`/api/offers/${counter.body.offer.id}/respond`)
      .set(auth(global.__tokens.buyer1)).send({ action: 'accept' });
    assert.equal(duplicateAcceptance.status, 409);
    global.__orderId = accepted.body.order.id;
  });

  await t.test('order visibility, delivery capacity and status tracking', async () => {
    const buyerOrders = await request(app).get('/api/orders').set(auth(global.__tokens.buyer1));
    assert.equal(buyerOrders.status, 200);
    assert.ok(buyerOrders.body.orders.some((order) => order.id === global.__orderId));

    const forbiddenUpdate = await request(app).patch(`/api/orders/${global.__orderId}/status`)
      .set(auth(global.__tokens.buyer1)).send({ paymentStatus: 'paid' });
    assert.equal(forbiddenUpdate.status, 403);

    const capacityLimitedPlan = await request(app).post('/api/orders/optimize-deliveries')
      .set(auth(global.__tokens.logistics)).send({ capacity: 10 });
    assert.equal(capacityLimitedPlan.status, 200);
    assert.ok(capacityLimitedPlan.body.skipped.some((item) => item.orderId === global.__orderId));

    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => ({
      ok: true,
      json: async () => ({ code: 'NoRoute', routes: [] }),
    });
    let failedPlan;
    try {
      failedPlan = await request(app).post('/api/orders/optimize-deliveries')
        .set(auth(global.__tokens.logistics)).send({ capacity: 100 });
    } finally {
      globalThis.fetch = originalFetch;
    }
    assert.equal(failedPlan.status, 500);
    const afterRoutingFailure = await pool.query(
      'SELECT delivery_status FROM orders WHERE id = $1',
      [global.__orderId]
    );
    assert.equal(afterRoutingFailure.rows[0].delivery_status, 'pending');
    const noDelivery = await pool.query('SELECT id FROM deliveries WHERE order_id = $1', [global.__orderId]);
    assert.equal(noDelivery.rows.length, 0);

    const routingRequests = [];
    const transactionStatesAtRouting = [];
    const activeClientsAtRouting = [];
    const originalConnect = pool.connect;
    let transactionOpen = false;
    let activeClients = 0;
    pool.connect = async () => {
      const client = await originalConnect.call(pool);
      activeClients += 1;
      const originalQuery = client.query.bind(client);
      return {
        query: async (sql, values) => {
          if (typeof sql === 'string' && sql.trim().toUpperCase() === 'BEGIN') transactionOpen = true;
          const result = await originalQuery(sql, values);
          if (typeof sql === 'string' && ['COMMIT', 'ROLLBACK'].includes(sql.trim().toUpperCase())) transactionOpen = false;
          return result;
        },
        release: (...args) => {
          activeClients -= 1;
          client.release(...args);
        },
      };
    };
    globalThis.fetch = async (input) => {
      routingRequests.push(new URL(input));
      transactionStatesAtRouting.push(transactionOpen);
      activeClientsAtRouting.push(activeClients);
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => ({ code: 'Ok', routes: [{ distance: 12000, duration: 600 }] }),
      };
    };
    let plan;
    try {
      plan = await request(app).post('/api/orders/optimize-deliveries')
        .set(auth(global.__tokens.logistics)).send({ capacity: 100 });
    } finally {
      globalThis.fetch = originalFetch;
      pool.connect = originalConnect;
    }
    assert.equal(plan.status, 200);
    assert.ok(plan.body.planned.some((item) => item.orderId === global.__orderId));
    assert.match(plan.body.assumptions.distance, /OSRM-compatible/);
    assert.equal(routingRequests.length, 2);
    assert.deepEqual(transactionStatesAtRouting, [false, false]);
    assert.deepEqual(activeClientsAtRouting, [0, 0]);
    assert.equal(routingRequests[0].protocol, 'https:');
    assert.equal(plan.body.planned[0].estimatedRoadKm, 24);
    assert.equal(plan.body.planned[0].estimatedCost, 192);
    assert.equal(plan.body.planned[0].estimatedMinutes, 35);

    const assigned = await request(app).get('/api/orders').set(auth(global.__tokens.logistics));
    const order = assigned.body.orders.find((item) => item.id === global.__orderId);
    assert.equal(order.deliveryStatus, 'assigned');

    const paid = await request(app).patch(`/api/orders/${global.__orderId}/status`)
      .set(auth(global.__tokens.logistics)).send({ paymentStatus: 'paid' });
    assert.equal(paid.status, 200);
    const pickedUp = await request(app).patch(`/api/orders/${global.__orderId}/status`)
      .set(auth(global.__tokens.logistics)).send({ deliveryStatus: 'picked_up' });
    assert.equal(pickedUp.status, 200);
    const inTransit = await request(app).patch(`/api/orders/${global.__orderId}/status`)
      .set(auth(global.__tokens.logistics)).send({ deliveryStatus: 'in_transit' });
    assert.equal(inTransit.status, 200);
    const delivered = await request(app).patch(`/api/orders/${global.__orderId}/status`)
      .set(auth(global.__tokens.logistics)).send({ deliveryStatus: 'delivered' });
    assert.equal(delivered.status, 200);
    const completed = await request(app).get('/api/orders').set(auth(global.__tokens.logistics));
    assert.equal(completed.body.orders.find((item) => item.id === global.__orderId).status, 'delivered');
  });

  await t.test('cross-user modification protections', async () => {
    const putListing = await request(app).put('/api/listings/999').set(auth(global.__tokens.farmer1)).send({ qty: 1 });
    assert.equal(putListing.status, 404);

    const putDemand = await request(app).put('/api/demand/999').set(auth(global.__tokens.buyer1)).send({ requested_qty: 1 });
    assert.equal(putDemand.status, 404);

    const otherFarmerJoin = await request(app).post(`/api/demand/${global.__demandOne}/join`).set(auth(global.__tokens.farmer2)).send({});
    assert.ok([200, 409].includes(otherFarmerJoin.status));

    const otherBuyerJoin = await request(app).post(`/api/demand/${global.__demandOne}/join`).set(auth(global.__tokens.buyer2)).send({});
    assert.equal(otherBuyerJoin.status, 403);
  });

  await t.test('invalid login and invalid coordinates', async () => {
    const badLogin = await request(app).post('/api/auth/login').send({ email: 'farmer1@test.local', password: 'wrong-password' });
    assert.equal(badLogin.status, 401);

    const originalNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const demoLogin = await request(app).post('/api/auth/dev-login').send({ role: 'farmer' });
      assert.equal(demoLogin.status, 404);
    } finally {
      if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = originalNodeEnv;
    }

    const badCoordinates = await request(app).post('/api/auth/register').send({
      name: 'Bad', email: 'bad@test.local', password: 'TestPass123!', role: 'farmer', lat: 200, lng: 73,
    });
    assert.equal(badCoordinates.status, 400);
  });
});
