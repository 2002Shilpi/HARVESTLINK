import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { newDb } from 'pg-mem';
import { importAgmarknetCsv, parseAgmarknetCsv } from '../server/services/agmarknet-csv.js';
import {
  HISTORICAL_AGMARKNET_RESOURCE_ID,
  agmarknetSourceLabel,
  normalizeAgmarknetRecord,
} from '../server/services/agmarknet.js';
import { createMarketResolver } from '../server/lib/market-matching.js';
import {
  applyNeedsReviewMarketStatuses,
  applyVerifiedMarketCoordinates,
} from '../server/services/market-coordinates.js';
import { getMarketCoordinateReport } from '../server/services/market-coordinate-report.js';
import { requestMlSeriesForecast } from '../server/services/ml-forecast.js';
import {
  extractCropFromQuery,
  extractQuantityFromQuery,
  formatDemandSummary,
  formatMarketRecommendation,
} from '../src/lib/market-chat.js';

process.env.JWT_SECRET = 'phase2-verification-secret-123456789';
process.env.NODE_ENV = 'test';
process.env.VERCEL = '1';
process.env.DATABASE_SSL = 'false';
process.env.TRANSPORT_COST_PER_KM_INR = '10';

const mem = newDb({ autoCreateForeignKeyIndices: true });
mem.public.registerFunction({ name: 'NOW', returns: 'timestamptz', implementation: () => new Date() });
const adapter = mem.adapters.createPg();
const memPool = new adapter.Pool();

const { default: app } = await import('../server/index.js');
const { default: pool } = await import('../server/db/database.js');
pool.query = memPool.query.bind(memPool);
pool.connect = memPool.connect.bind(memPool);

const schemaPath = path.resolve('server/db/schema.sql');
const schemaSql = fs.readFileSync(schemaPath, 'utf8');
await pool.query(schemaSql);

async function createIsolatedPool() {
  const isolatedDb = newDb({ autoCreateForeignKeyIndices: true });
  isolatedDb.public.registerFunction({ name: 'NOW', returns: 'timestamptz', implementation: () => new Date() });
  const isolatedAdapter = isolatedDb.adapters.createPg();
  const isolatedPool = new isolatedAdapter.Pool();
  await isolatedPool.query(schemaSql);
  return isolatedPool;
}

async function registerAndLogin(email, role, lat = 19.99, lng = 73.78) {
  const res = await request(app).post('/api/auth/register').send({
    name: `${role} user`,
    email,
    password: 'Phase2Password123!',
    role,
    lat,
    lng,
  });
  assert.equal(res.status, 201);
  return res.body.token;
}

test('HarvestLink Phase 2 Market Intelligence verification', async (t) => {
  await t.test('historical CSV validation rejects malformed files, handles invalid rows, and detects duplicates', async (subtest) => {
    const isolatedPool = await createIsolatedPool();
    subtest.after(() => isolatedPool.end());

    assert.throws(() => parseAgmarknetCsv(''), /CSV is empty/);
    assert.throws(
      () => parseAgmarknetCsv('State,District,Market,Commodity,Variety,Grade,Arrival_Date,Min_Price,Max_Price,Modal_Price\n"Maharashtra'),
      /unterminated quoted field/
    );
    assert.throws(
      () => parseAgmarknetCsv('Commodity,Price\nTomato,1500\n'),
      /missing the required state column/
    );
    assert.throws(
      () => parseAgmarknetCsv(
        'State,District,Market,Commodity,Variety,Grade,Arrival_Date,Min_Price,Max_Price,Modal_Price\n'
        + 'Maharashtra,Pune,APMC Pune,Tomato,Local,FAQ,not-a-date,1000,2000,1500\n'
      ),
      /contains no valid price records/
    );

    const csvWithMixedRows = [
      'State,District,Market,Commodity,Variety,Grade,Arrival_Date,Min_Price,Max_Price,Modal_Price',
      'Maharashtra,Pune,APMC Pune,Tomato,Local,FAQ,15/01/2024,1000,2000,1500',
      'Maharashtra,Pune,APMC Pune,Tomato,Local,FAQ,15/01/2024,1000,2000,1500', // exact duplicate
      'Maharashtra,Pune,APMC Pune,Tomato,Local,FAQ,15/01/2024,1100,2100,1600', // conflicting duplicate
      'Maharashtra,Pune,APMC Pune,Tomato,Local,FAQ,16/01/2024,2000,1000,1500', // invalid: max < min
      'Maharashtra,Pune,APMC Pune,Tomato,Local,FAQ,17/01/2024,-100,1000,500', // invalid: negative price
      'Maharashtra,Pune,APMC Pune,Tomato,Local,FAQ,18/01/2024,0,0,0', // valid genuine zero
    ].join('\n');

    assert.throws(() => parseAgmarknetCsv(csvWithMixedRows), /conflicting duplicate prices/);

    const parsedLatest = parseAgmarknetCsv(csvWithMixedRows, { onConflictingDuplicate: 'latest' });
    assert.equal(parsedLatest.inputRows, 6);
    assert.equal(parsedLatest.duplicateRowsSkipped, 2);
    assert.equal(parsedLatest.invalidRows, 2);
    assert.equal(parsedLatest.records.length, 2);
    assert.equal(parsedLatest.records[0].modalPrice, 16);
    assert.equal(parsedLatest.records[1].modalPrice, 0);

    await isolatedPool.query(
      `INSERT INTO markets (name, district, state) VALUES ('APMC Pune', 'Pune', 'Maharashtra')`
    );
    const importRes = await importAgmarknetCsv({
      pool: isolatedPool,
      filePath: `agmarknet-${HISTORICAL_AGMARKNET_RESOURCE_ID}-maharashtra-2024.csv`,
      readFile: async () => csvWithMixedRows,
      onConflictingDuplicate: 'latest',
    });
    assert.equal(importRes.importedRows, 2);
    assert.equal(importRes.source, agmarknetSourceLabel(HISTORICAL_AGMARKNET_RESOURCE_ID));

    const { rows: stored } = await isolatedPool.query(
      'SELECT recorded_on, modal_price, source, is_sample FROM mandi_prices ORDER BY recorded_on'
    );
    assert.equal(stored.length, 2);
    assert.equal(Number(stored[0].modal_price), 16);
    assert.equal(Number(stored[1].modal_price), 0);
    assert.ok(stored.every((r) => r.is_sample === false));
    assert.ok(stored[0].source.includes(HISTORICAL_AGMARKNET_RESOURCE_ID));
  });

  await t.test('market matching resolves whitespace and historical Maharashtra aliases unambiguously', async (subtest) => {
    const isolatedPool = await createIsolatedPool();
    subtest.after(() => isolatedPool.end());

    const { rows: inserted } = await isolatedPool.query(
      `INSERT INTO markets (name, district, state) VALUES
       ('APMC Ahilyanagar', 'Ahilyanagar', 'Maharashtra'),
       ('APMC  Latur', 'Latur', 'Maharashtra'),
       ('APMC Solapur', 'Solapur', 'Maharashtra'),
       ('APMC Hingna', 'Nagpur', 'Maharashtra'),
       ('APMC Karjat', 'Ahilyanagar', 'Maharashtra'),
       ('APMC Karjat', 'Raigad', 'Maharashtra')
       RETURNING id, name, district`
    );
    const byNameDistrict = new Map(inserted.map((r) => [`${r.name}|${r.district}`, r.id]));
    const resolver = await createMarketResolver(isolatedPool);

    assert.equal(
      await resolver.resolve({ market: 'Ahmednagar APMC', district: 'Ahmednagar', state: 'Maharashtra' }),
      byNameDistrict.get('APMC Ahilyanagar|Ahilyanagar')
    );
    assert.equal(
      await resolver.resolve({ market: 'APMC Latur', district: 'Latur', state: 'Maharashtra' }),
      byNameDistrict.get('APMC  Latur|Latur')
    );
    assert.equal(
      await resolver.resolve({ market: 'Solapur ', district: 'Sholapur', state: 'Maharashtra' }),
      byNameDistrict.get('APMC Solapur|Solapur')
    );
    assert.equal(
      await resolver.resolve({ market: 'HINGNA - APMC', district: 'Nagpur', state: 'Maharashtra' }),
      byNameDistrict.get('APMC Hingna|Nagpur')
    );
    // Similarly named markets in different districts resolve strictly by district
    assert.equal(
      await resolver.resolve({ market: 'Karjat', district: 'Raigad', state: 'Maharashtra' }),
      byNameDistrict.get('APMC Karjat|Raigad')
    );
    assert.equal(
      await resolver.resolve({ market: 'Karjat', district: 'Ahmednagar', state: 'Maharashtra' }),
      byNameDistrict.get('APMC Karjat|Ahilyanagar')
    );
    // Non-existent market returns null when createMarkets is false
    assert.equal(
      await resolver.resolve({ market: 'Nonexistent Market', district: 'Pune', state: 'Maharashtra' }),
      null
    );

    const titleCaseRec = normalizeAgmarknetRecord({
      State: 'Maharashtra',
      District: 'Pune',
      Market: 'APMC  Pune ',
      Commodity: 'Tomato',
      Variety: 'Local',
      Grade: 'FAQ',
      Arrival_Date: '15/06/2025',
      Min_Price: '1200',
      Max_Price: '1800',
      Modal_Price: '1500',
    });
    assert.equal(titleCaseRec.market, 'APMC Pune');
    assert.equal(titleCaseRec.recordedOn, '2025-06-15');
    assert.equal(titleCaseRec.modalPrice, 15);
  });

  await t.test('coordinate verification supports verified, needs_review, unverified counts and excludes unverified/needs_review from net return', async (subtest) => {
    const isolatedPool = await createIsolatedPool();
    subtest.after(() => isolatedPool.end());

    const { rows } = await isolatedPool.query(
      `INSERT INTO markets (name, district, state) VALUES
       ('Verified Yard', 'Pune', 'Maharashtra'),
       ('Review Yard', 'Pune', 'Maharashtra'),
       ('Unverified Yard', 'Pune', 'Maharashtra')
       RETURNING id, name`
    );
    for (const row of rows) {
      await isolatedPool.query('INSERT INTO phase2_legacy_market_targets (market_id, identification_source) VALUES ($1, $2)', [row.id, 'test']);
      await isolatedPool.query(
        `INSERT INTO mandi_prices (market_id, crop, recorded_on, min_price, max_price, modal_price, source, is_sample)
         VALUES ($1, 'Tomato', '2026-12-16', 18, 22, 20, 'AGMARKNET', FALSE)`,
        [row.id]
      );
    }

    const vRes = await applyVerifiedMarketCoordinates(isolatedPool, [{
      name: 'Verified Yard',
      district: 'Pune',
      state: 'Maharashtra',
      address: 'Market Yard, Gultekdi, Pune, Maharashtra',
      lat: 18.491,
      lng: 73.868,
      source: 'OpenStreetMap Nominatim',
      sourceUrl: 'https://www.openstreetmap.org/way/1001',
      verifiedAt: '2026-12-17T00:00:00.000Z',
      verifiedBy: 'Automated test',
    }]);
    assert.equal(vRes.updated, 1);

    const nrRes = await applyNeedsReviewMarketStatuses(isolatedPool, [{
      name: 'Review Yard',
      district: 'Pune',
      state: 'Maharashtra',
      reason: 'Only city-center candidate found; rejected',
      source: 'OpenStreetMap Nominatim',
      sourceUrl: 'https://www.openstreetmap.org/node/2002',
      reviewedAt: '2026-12-17T00:00:00.000Z',
      reviewedBy: 'Automated test',
    }]);
    assert.equal(nrRes.markedNeedsReview, 1);

    const report = await getMarketCoordinateReport(isolatedPool);
    assert.deepEqual(report.legacyTargets, { total: 3, verified: 1, unverified: 1, needsReview: 1 });
    assert.equal(report.overall.eligibleNetReturnMarkets, 1);
  });

  await t.test('historical trends, month-wise & season-wise seasonality, official/sample separation, and net-return API', async () => {
    const farmerToken = await registerAndLogin('phase2-farmer@test.local', 'farmer', 18.52, 73.85);

    const { rows: markets } = await pool.query(
      `INSERT INTO markets (name, district, state, lat, lng, coordinate_status, coordinate_verified_address, coordinate_source, coordinate_source_url, coordinate_verified_at, coordinate_verified_by)
       VALUES
       ('Official Verified Mandi', 'Pune', 'Maharashtra', 18.49, 73.87, 'verified', 'Market Yard Pune', 'OpenStreetMap', 'https://www.openstreetmap.org/way/9001', '2026-12-17T00:00:00.000Z', 'test'),
       ('Official Unverified Mandi', 'Nashik', 'Maharashtra', NULL, NULL, 'unverified', NULL, NULL, NULL, NULL, NULL)
       RETURNING id, name`
    );
    const verifiedId = markets[0].id;
    const unverifiedId = markets[1].id;

    // Insert 24 official dates spanning 2024 and 2025 across Kharif, Rabi, and Zaid months
    for (let year = 2024; year <= 2025; year += 1) {
      for (let month = 1; month <= 12; month += 1) {
        const date = `${year}-${String(month).padStart(2, '0')}-15`;
        const min = month === 1 && year === 2024 ? 0 : 10 + month;
        const max = min + 8;
        const modal = min + 4;
        await pool.query(
          `INSERT INTO mandi_prices (market_id, crop, variety, grade, recorded_on, min_price, max_price, modal_price, source, is_sample)
           VALUES ($1, 'Phase2 Onion', 'Red', 'FAQ', $2, $3, $4, $5, 'AGMARKNET', FALSE)`,
          [verifiedId, date, min, max, modal]
        );
      }
    }
    // Insert a sample record with extreme modal price to verify strict official/sample isolation
    await pool.query(
      `INSERT INTO mandi_prices (market_id, crop, variety, grade, recorded_on, min_price, max_price, modal_price, source, is_sample)
       VALUES ($1, 'Phase2 Onion', 'Red', 'FAQ', '2026-12-17', 990, 999, 995, 'Sample dataset', TRUE)`,
      [unverifiedId]
    );
    // Insert an official record on unverified mandi (must be excluded from net-return recommendation)
    await pool.query(
      `INSERT INTO mandi_prices (market_id, crop, variety, grade, recorded_on, min_price, max_price, modal_price, source, is_sample)
       VALUES ($1, 'Phase2 Onion', 'Red', 'FAQ', '2025-12-15', 80, 90, 85, 'AGMARKNET', FALSE)`,
      [unverifiedId]
    );

    // 1. History endpoint: average, reportedMin, reportedMax, modalPrice, missing period metrics, sample excluded
    const hist = await request(app)
      .get('/api/markets/history?crop=Phase2%20Onion&interval=monthly')
      .set({ Authorization: `Bearer ${farmerToken}` });
    assert.equal(hist.status, 200);
    assert.equal(hist.body.available, true);
    assert.equal(hist.body.distinctDates, 24);
    assert.equal(hist.body.historicalPeriod.startDate, '2024-01-15');
    assert.equal(hist.body.historicalPeriod.endDate, '2025-12-15');
    const verifiedSeries = hist.body.series.find((s) => s.market === 'Official Verified Mandi');
    assert.ok(verifiedSeries);
    assert.equal(verifiedSeries.statistics.reportedMinPrice, 0);
    assert.equal(verifiedSeries.statistics.reportedMaxPrice, 30);
    assert.equal(verifiedSeries.statistics.periodCount, 24);
    assert.equal(verifiedSeries.statistics.expectedPeriods, 24);
    assert.equal(verifiedSeries.statistics.missingPeriods, 0);
    assert.equal(verifiedSeries.observations[0].modalPrice, 4);

    // 2. Seasonality endpoint: month-wise + season-wise (Kharif, Rabi, Zaid) + multi-year comparison
    const seas = await request(app)
      .get('/api/markets/seasonality?crop=Phase2%20Onion')
      .set({ Authorization: `Bearer ${farmerToken}` });
    assert.equal(seas.status, 200);
    assert.equal(seas.body.available, true);
    assert.equal(seas.body.multiYearComparisonAvailable, true);
    assert.equal(seas.body.monthly.length, 12);
    assert.equal(seas.body.seasons.length, 3);
    assert.deepEqual(seas.body.seasons.map((s) => s.seasonKey), ['kharif', 'rabi', 'zaid']);
    assert.ok(seas.body.seasons.every((s) => s.available && s.yearAverages.length >= 2));

    // 3. Net-return recommendation: excludes unverified mandi & sample prices, displays assumptions & disclaimer
    const rec = await request(app)
      .get('/api/markets/recommendation?crop=Phase2%20Onion&qty=500&transportRate=12')
      .set({ Authorization: `Bearer ${farmerToken}` });
    assert.equal(rec.status, 200);
    assert.equal(rec.body.markets.length, 1);
    assert.equal(rec.body.recommendation.market, 'Official Verified Mandi');
    assert.equal(rec.body.recommendation.modalPrice, 26);
    assert.equal(rec.body.recommendation.recordedOn, '2025-12-15');
    assert.equal(rec.body.assumptions.transportCostPerKm, 12);
    assert.match(rec.body.warning, /not an actual carrier quote or guaranteed farmer earnings/);
  });

  await t.test('market chat helpers extract crop/quantity and format demand & market recommendations accurately', () => {
    assert.equal(extractCropFromQuery('Best market for 250kg green chilli?'), 'Green Chilli');
    assert.equal(extractCropFromQuery('Soybean price today'), 'Soyabean');
    assert.equal(extractQuantityFromQuery('Recommend mandi for 250 kg onion', 100), 250);
    assert.equal(extractQuantityFromQuery('Recommend mandi for onion', 100), 100);

    const demandText = formatDemandSummary([
      { crop: 'Tomato', openRequests: 2, unmatchedQuantity: 450, averageTargetPrice: 26.5 },
      { crop: 'Onion', openRequests: 1, unmatchedQuantity: 300, averageTargetPrice: 21 },
    ], 'Tomato');
    assert.match(demandText, /Tomato: 450 kg unmatched across 2 open request/);
    assert.doesNotMatch(demandText, /Onion/);
    assert.match(formatDemandSummary([], 'Wheat'), /No open user-submitted buyer demand/);

    const recText = formatMarketRecommendation({
      crop: 'Onion',
      quantity: 200,
      assumptions: { transportCostPerKm: 12 },
      warning: 'Not guaranteed farmer earnings.',
      recommendation: {
        market: 'Mumbai-Onion & Potato Market',
        district: 'Mumbai',
        state: 'Maharashtra',
        modalPrice: 29,
        recordedOn: '2026-12-17',
        distanceKm: 177.5,
        distanceSource: 'OSRM driving route',
        transportCost: 2129.9,
        estimatedNetReturn: 3670.1,
      },
      markets: [
        { market: 'Mumbai-Onion & Potato Market', district: 'Mumbai', modalPrice: 29, distanceKm: 177.5, estimatedNetReturn: 3670.1 },
        { market: 'APMC Akluj', district: 'Solapur', modalPrice: 25, distanceKm: 344.5, estimatedNetReturn: 866 },
      ],
    });
    assert.match(recText, /Mumbai-Onion & Potato Market/);
    assert.match(recText, /Why recommended:/);
    assert.match(recText, /APMC Akluj/);

    const missingText = formatMarketRecommendation({
      recommendation: null,
      warning: 'No verified market coordinates.',
      missingRequirements: ['official prices at markets with verified coordinates'],
    });
    assert.match(missingText, /Missing: official prices at markets with verified coordinates/);
  });

  await t.test('new farmers and buyers can register and log in with case-insensitive email', async () => {
    const farmerReg = await request(app).post('/api/auth/register').send({
      name: 'New Farmer',
      email: 'NewFarmer@Example.COM',
      password: 'SecurePassword123',
      role: 'farmer',
      lat: 19.99,
      lng: 73.78,
    });
    assert.equal(farmerReg.status, 201);
    assert.equal(farmerReg.body.user.role, 'farmer');
    assert.equal(farmerReg.body.user.email, 'newfarmer@example.com');
    assert.ok(farmerReg.body.token);

    const buyerReg = await request(app).post('/api/auth/register').send({
      name: 'New Buyer',
      email: 'newbuyer@example.com',
      password: 'SecurePassword123',
      role: 'buyer',
    });
    assert.equal(buyerReg.status, 201);
    assert.equal(buyerReg.body.user.role, 'buyer');
    assert.equal(buyerReg.body.user.lat, null);

    const mixedCaseLogin = await request(app).post('/api/auth/login').send({
      email: 'NEWFARMER@example.com',
      password: 'SecurePassword123',
    });
    assert.equal(mixedCaseLogin.status, 200);
    assert.equal(mixedCaseLogin.body.user.email, 'newfarmer@example.com');

    const badPass = await request(app).post('/api/auth/register').send({
      name: 'Short Pass',
      email: 'short@example.com',
      password: '123',
      role: 'farmer',
    });
    assert.equal(badPass.status, 400);
  });

  await t.test('PS 26132 workflows: FPO collective lots, buyer credential verification, storage, sale-window, arrivals, and disputes', async () => {
    const fpoReg = await request(app).post('/api/auth/register').send({
      name: 'Sahyadri Collective',
      email: 'sahyadri-fpo@test.local',
      password: 'SecurePassword123',
      role: 'farmer',
      lat: 20.05,
      lng: 73.79,
      organizationType: 'fpo',
      organizationName: 'Sahyadri FPO',
      credentialId: 'FPO-MH-2026-001',
    });
    assert.equal(fpoReg.status, 201);
    assert.equal(fpoReg.body.user.verificationStatus, 'pending');
    const fpoToken = fpoReg.body.token;

    const buyerReg = await request(app).post('/api/auth/register').send({
      name: 'FreshProcessor Pvt Ltd',
      email: 'processor@test.local',
      password: 'SecurePassword123',
      role: 'buyer',
      lat: 19.07,
      lng: 72.87,
      organizationType: 'processor',
      organizationName: 'FreshProcessor',
    });
    assert.equal(buyerReg.status, 201);
    assert.equal(buyerReg.body.user.verificationStatus, 'unverified');
    const buyerToken = buyerReg.body.token;

    const adminToken = await registerAndLogin('ps26132-admin@test.local', 'logistics', 19.99, 73.78);

    // Buyer submits credentials -> pending -> logistics verifies
    const credSubmit = await request(app)
      .patch('/api/auth/credentials')
      .set({ Authorization: `Bearer ${buyerToken}` })
      .send({ organizationType: 'processor', organizationName: 'FreshProcessor', credentialId: 'GSTIN-27AAACF0001Z1' });
    assert.equal(credSubmit.status, 200);
    assert.equal(credSubmit.body.user.verificationStatus, 'pending');

    const queue = await request(app).get('/api/auth/verifications').set({ Authorization: `Bearer ${adminToken}` });
    assert.equal(queue.status, 200);
    assert.ok(queue.body.users.some((u) => u.id === buyerReg.body.user.id));

    const verifiedRes = await request(app)
      .patch(`/api/auth/users/${buyerReg.body.user.id}/verification`)
      .set({ Authorization: `Bearer ${adminToken}` })
      .send({ verificationStatus: 'verified' });
    assert.equal(verifiedRes.status, 200);
    assert.equal(verifiedRes.body.user.verificationStatus, 'verified');

    // FPO creates a collective lot and verified buyer creates demand + offer -> accepted order
    const listingRes = await request(app)
      .post('/api/listings')
      .set({ Authorization: `Bearer ${fpoToken}` })
      .send({ crop: 'Tomato', qty: 400, price: 20, grade: 'A', fpoName: 'Sahyadri FPO', memberCount: 14 });
    assert.equal(listingRes.status, 201);
    assert.equal(listingRes.body.listing.fpoName, 'Sahyadri FPO');
    assert.equal(listingRes.body.listing.memberCount, 14);

    const demandRes = await request(app)
      .post('/api/demand')
      .set({ Authorization: `Bearer ${buyerToken}` })
      .send({ crop: 'Tomato', requested_qty: 300, target_price: 25, minGrade: 'B' });
    assert.equal(demandRes.status, 201);
    assert.equal(demandRes.body.demand.buyerVerified, true);

    const verifiedOnlyDemand = await request(app)
      .get('/api/demand/active?verifiedOnly=true')
      .set({ Authorization: `Bearer ${fpoToken}` });
    assert.equal(verifiedOnlyDemand.status, 200);
    assert.ok(verifiedOnlyDemand.body.demands.every((d) => d.buyerVerified === true));

    const offerRes = await request(app)
      .post('/api/offers')
      .set({ Authorization: `Bearer ${buyerToken}` })
      .send({ demandId: demandRes.body.demand.id, listingId: listingRes.body.listing.id, quantity: 100, unitPrice: 22 });
    assert.equal(offerRes.status, 201);

    const acceptRes = await request(app)
      .post(`/api/offers/${offerRes.body.offer.id}/respond`)
      .set({ Authorization: `Bearer ${fpoToken}` })
      .send({ action: 'accept' });
    assert.equal(acceptRes.status, 200);
    const orderId = acceptRes.body.order.id;

    // Order dispute & grievance workflow
    const outsiderToken = await registerAndLogin('outsider@test.local', 'buyer');
    const forbiddenDispute = await request(app)
      .post('/api/disputes')
      .set({ Authorization: `Bearer ${outsiderToken}` })
      .send({ orderId, category: 'quality_mismatch', description: 'Unauthorized check' });
    assert.equal(forbiddenDispute.status, 403);

    const disputeRes = await request(app)
      .post('/api/disputes')
      .set({ Authorization: `Bearer ${buyerToken}` })
      .send({ orderId, category: 'quality_mismatch', description: '10 kg damaged during transit' });
    assert.equal(disputeRes.status, 201);
    assert.equal(disputeRes.body.dispute.status, 'open');

    const resolveRes = await request(app)
      .patch(`/api/disputes/${disputeRes.body.dispute.id}/resolve`)
      .set({ Authorization: `Bearer ${adminToken}` })
      .send({ status: 'resolved', resolutionNotes: 'Agreed ₹200 credit adjustment between FPO and buyer.' });
    assert.equal(resolveRes.status, 200);
    assert.equal(resolveRes.body.dispute.status, 'resolved');

    // Storage facilities & sale-window comparison & arrival volumes
    const storageCreate = await request(app)
      .post('/api/markets/storage')
      .set({ Authorization: `Bearer ${adminToken}` })
      .send({
        name: 'Nashik FPO Cold Storage',
        facilityType: 'cold_storage',
        district: 'Nashik',
        state: 'Maharashtra',
        lat: 20.01,
        lng: 73.79,
        capacityTonnes: 500,
        costPerQuintalPerMonth: 120,
        isVerified: true,
      });
    assert.equal(storageCreate.status, 201);
    const storageList = await request(app).get('/api/markets/storage').set({ Authorization: `Bearer ${fpoToken}` });
    assert.equal(storageList.status, 200);
    assert.equal(storageList.body.facilities.length, 1);
    assert.equal(storageList.body.facilities[0].isVerified, true);

    const saleWindowRes = await request(app)
      .get('/api/markets/sale-window?crop=Phase2%20Onion&qty=500&holdMonths=2&storageCostPerQuintalPerMonth=120&spoilagePercentPerMonth=2')
      .set({ Authorization: `Bearer ${fpoToken}` });
    assert.equal(saleWindowRes.status, 200);
    assert.equal(saleWindowRes.body.available, true);
    assert.equal(saleWindowRes.body.assumptions.totalStorageCostInr, 1200);

    const arrivalsRes = await request(app)
      .get('/api/markets/arrivals?crop=Onion')
      .set({ Authorization: `Bearer ${fpoToken}` });
    assert.equal(arrivalsRes.status, 200);
    assert.ok(arrivalsRes.body.commodities.some((c) => c.commodity === 'Onion' && c.latestArrivalTonnes > 0));

    // Live Vehicle Assignment & GPS Telemetry workflow
    const assignForbidden = await request(app)
      .patch(`/api/orders/${orderId}/assign-vehicle`)
      .set({ Authorization: `Bearer ${buyerToken}` })
      .send({ vehicleNumber: 'MH15-9012' });
    assert.equal(assignForbidden.status, 403);

    const assignRes = await request(app)
      .patch(`/api/orders/${orderId}/assign-vehicle`)
      .set({ Authorization: `Bearer ${adminToken}` })
      .send({
        vehicleNumber: 'mh15-9012',
        driverName: 'Kiran Deshmukh',
        driverPhone: '+91-98220-11223',
      });
    assert.equal(assignRes.status, 200);
    assert.equal(assignRes.body.delivery.vehicleNumber, 'MH15-9012');

    const pingForbidden = await request(app)
      .post(`/api/orders/${orderId}/location`)
      .set({ Authorization: `Bearer ${fpoToken}` })
      .send({ lat: 19.65, lng: 73.81, source: 'gps_browser' });
    assert.equal(pingForbidden.status, 403);

    const pingInvalid = await request(app)
      .post(`/api/orders/${orderId}/location`)
      .set({ Authorization: `Bearer ${adminToken}` })
      .send({ lat: 99.5, lng: 73.81, source: 'gps_browser' });
    assert.equal(pingInvalid.status, 400);

    const ping1 = await request(app)
      .post(`/api/orders/${orderId}/location`)
      .set({ Authorization: `Bearer ${adminToken}` })
      .send({ lat: 19.65, lng: 73.81, speedKmph: 42, headingDeg: 195, source: 'gps_browser' });
    assert.equal(ping1.status, 201);
    assert.equal(ping1.body.ping.source, 'gps_browser');

    const ping2 = await request(app)
      .post(`/api/orders/${orderId}/location`)
      .set({ Authorization: `Bearer ${adminToken}` })
      .send({ lat: 19.32, lng: 73.45, speedKmph: 51, headingDeg: 210, source: 'gps_hardware' });
    assert.equal(ping2.status, 201);
    assert.equal(ping2.body.delivery.telemetrySource, 'gps_hardware');
    assert.ok(ping2.body.delivery.remainingKm >= 0);

    const fleetBuyer = await request(app)
      .get('/api/orders/telemetry')
      .set({ Authorization: `Bearer ${buyerToken}` });
    assert.equal(fleetBuyer.status, 200);
    const trackedOrder = fleetBuyer.body.fleet.find((d) => Number(d.orderId) === Number(orderId));
    assert.ok(trackedOrder);
    assert.equal(trackedOrder.vehicleNumber, 'MH15-9012');
    assert.equal(trackedOrder.currentLat, 19.32);
    assert.equal(trackedOrder.recentPings.length, 2);

    const fleetOutsider = await request(app)
      .get('/api/orders/telemetry')
      .set({ Authorization: `Bearer ${outsiderToken}` });
    assert.equal(fleetOutsider.status, 200);
    assert.equal(fleetOutsider.body.fleet.length, 0);

    const detailForbidden = await request(app)
      .get(`/api/orders/${orderId}/telemetry`)
      .set({ Authorization: `Bearer ${outsiderToken}` });
    assert.equal(detailForbidden.status, 403);

    const detailFarmer = await request(app)
      .get(`/api/orders/${orderId}/telemetry`)
      .set({ Authorization: `Bearer ${fpoToken}` });
    assert.equal(detailFarmer.status, 200);
    assert.equal(detailFarmer.body.delivery.vehicleNumber, 'MH15-9012');
    assert.equal(detailFarmer.body.breadcrumbs.length, 2);

    // Orders include FPO/buyer credential metadata for Digital Trade Receipts
    const ordersCheck = await request(app)
      .get('/api/orders')
      .set({ Authorization: `Bearer ${buyerToken}` });
    assert.equal(ordersCheck.status, 200);
    const receiptOrder = ordersCheck.body.orders.find((o) => Number(o.id) === Number(orderId));
    assert.ok(receiptOrder);
    assert.equal(receiptOrder.cropGrade, 'A');
    assert.equal(receiptOrder.fpoName, 'Sahyadri FPO');

    // Price Target Watchlist & Alerts (/api/alerts) evaluated against official prices
    const invalidAlert = await request(app)
      .post('/api/alerts')
      .set({ Authorization: `Bearer ${fpoToken}` })
      .send({ crop: 'Onion', targetPricePerKg: -5 });
    assert.equal(invalidAlert.status, 400);

    const createAlert = await request(app)
      .post('/api/alerts')
      .set({ Authorization: `Bearer ${fpoToken}` })
      .send({ crop: 'Onion', targetPricePerKg: 10, direction: 'above' });
    assert.equal(createAlert.status, 201);
    assert.equal(createAlert.body.alert.crop, 'Onion');

    const listAlerts = await request(app)
      .get('/api/alerts')
      .set({ Authorization: `Bearer ${fpoToken}` });
    assert.equal(listAlerts.status, 200);
    assert.equal(listAlerts.body.alerts.length, 1);

    const otherDelete = await request(app)
      .delete(`/api/alerts/${createAlert.body.alert.id}`)
      .set({ Authorization: `Bearer ${outsiderToken}` });
    assert.equal(otherDelete.status, 404);

    const ownDelete = await request(app)
      .delete(`/api/alerts/${createAlert.body.alert.id}`)
      .set({ Authorization: `Bearer ${fpoToken}` });
    assert.equal(ownDelete.status, 200);
  });

  await t.test('ML forecast client integrates microservice response and degrades gracefully when offline', async () => {
    const sampleObs = Array.from({ length: 14 }, (_, idx) => ({
      date: `2025-01-${String(idx + 1).padStart(2, '0')}`,
      modalPrice: 20 + idx * 0.5,
      arrivalTonnes: 100,
    }));

    const okResult = await requestMlSeriesForecast(
      { crop: 'Onion', observations: sampleObs, horizon: 3 },
      {
        baseUrl: 'http://127.0.0.1:8000',
        fetchImpl: async () => new Response(JSON.stringify({ available: true, engine: 'python-scikit-learn', selectedModel: 'hybridEnsemble' }), { status: 200 }),
      },
    );
    assert.equal(okResult?.available, true);
    assert.equal(okResult?.selectedModel, 'hybridEnsemble');

    const offlineResult = await requestMlSeriesForecast(
      { crop: 'Onion', observations: sampleObs, horizon: 3 },
      {
        baseUrl: 'http://127.0.0.1:8000',
        fetchImpl: async () => { throw new Error('ECONNREFUSED'); },
      },
    );
    assert.equal(offlineResult, null);

    const shortResult = await requestMlSeriesForecast(
      { crop: 'Onion', observations: sampleObs.slice(0, 5), horizon: 3 },
      { baseUrl: 'http://127.0.0.1:8000' },
    );
    assert.equal(shortResult, null);
  });
});
