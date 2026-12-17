import { Router } from 'express';
import pool from '../db/database.js';
import { requireRole } from '../middleware/auth.js';
import { distanceKm } from '../lib/geo.js';
import { lockCropMatching } from '../lib/matching.js';

const router = Router();

function sanitizeString(str) {
  if (typeof str !== 'string') return '';
  return str.trim().replace(/[<>]/g, '');
}

/* ───────────────────────────────────────────────────────────────────────
   POST /api/demand
   Schema columns: buyer_id, crop, requested_qty, matched_qty,
                   target_price, status, deadline
   NOTE: No buyer_label, location, or is_priority in the live schema.
─────────────────────────────────────────────────────────────────────── */
router.post('/', requireRole('buyer'), async (req, res, next) => {
  const client = await pool.connect();
  try {
    const rawCrop     = sanitizeString(req.body.crop);
    const rawDeadline = sanitizeString(req.body.deadline);
    const buyerIdNum = req.user.id;
    const qtyNum      = parseFloat(req.body.requested_qty);
    const targetPrice = parseFloat(req.body.target_price);
    const minGrade = req.body.minGrade === undefined ? 'processing' : req.body.minGrade;
    const maxDistanceKm = req.body.maxDistanceKm === undefined || req.body.maxDistanceKm === ''
      ? null
      : Number(req.body.maxDistanceKm);

    if (!rawCrop) {
      return res.status(400).json({ error: 'Validation Error: Crop name is required.' });
    }
    if (!['A', 'B', 'processing'].includes(minGrade)) {
      return res.status(400).json({ error: 'minGrade must be A, B, or processing.' });
    }
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      return res.status(400).json({ error: 'Validation Error: requested_qty must be a positive finite number.' });
    }
    if (!Number.isFinite(targetPrice) || targetPrice <= 0) {
      return res.status(400).json({ error: 'Validation Error: target_price must be a positive number.' });
    }
    if (maxDistanceKm !== null && (!Number.isFinite(maxDistanceKm) || maxDistanceKm <= 0)) {
      return res.status(400).json({ error: 'maxDistanceKm must be a positive number.' });
    }

    await client.query('BEGIN');
    await lockCropMatching(client, rawCrop);
    const { rows: buyerRows } = await client.query('SELECT lat, lng FROM users WHERE id = $1', [buyerIdNum]);
    const buyer = buyerRows[0];
    if (maxDistanceKm !== null && (buyer?.lat == null || buyer?.lng == null)) {
      throw Object.assign(new Error('A buyer location is required when setting a maximum distance.'), { status: 400 });
    }
    const { rows: insertedRows } = await client.query(
      `INSERT INTO demand_pool
         (buyer_id, crop, requested_qty, matched_qty, target_price, status, deadline, min_grade, max_distance_km)
       VALUES ($1, $2, $3, 0, $4, 'open', $5, $6, $7)
       RETURNING id`,
      [buyerIdNum, rawCrop, qtyNum, targetPrice, rawDeadline || null, minGrade, maxDistanceKm]
    );
    const newId = insertedRows[0].id;
    await client.query(
      "SELECT id FROM produce_listings WHERE LOWER(crop) = LOWER($1) AND status != 'fulfilled' FOR UPDATE",
      [rawCrop]
    );
    const { rows: listings } = await client.query(
      `SELECT pl.id, pl.qty, pl.price, pl.grade, pl.lat, pl.lng, u.lat AS farmer_lat, u.lng AS farmer_lng,
              COALESCE(a.allocated, 0)::numeric AS allocated
       FROM produce_listings pl
       JOIN users u ON u.id = pl.farmer_id
       LEFT JOIN (
         SELECT listing_id, SUM(allocated_qty) AS allocated
         FROM demand_allocations WHERE status = 'allocated' GROUP BY listing_id
       ) a ON a.listing_id = pl.id
       WHERE LOWER(pl.crop) = LOWER($1) AND pl.status != 'fulfilled'
       ORDER BY pl.created_at ASC`,
      [rawCrop]
    );
    const gradeRank = { processing: 1, B: 2, A: 3 };
    let remaining = qtyNum;
    let matched = 0;
    for (const listing of listings) {
      if (remaining <= 0) break;
      if (Number(listing.price) > targetPrice) continue;
      if (gradeRank[listing.grade] < gradeRank[minGrade]) continue;
      if (maxDistanceKm !== null) {
        if (buyer?.lat == null || buyer?.lng == null
          || listing.farmer_lat == null || listing.farmer_lng == null) continue;
        const distance = distanceKm(Number(buyer.lat), Number(buyer.lng), Number(listing.farmer_lat), Number(listing.farmer_lng));
        if (distance > maxDistanceKm) continue;
      }
      const available = Math.max(0, Number(listing.qty) - Number(listing.allocated));
      const allocation = Math.min(remaining, available);
      if (allocation <= 0) continue;
      await client.query(
        `INSERT INTO demand_allocations (listing_id, demand_id, allocated_qty, status)
         VALUES ($1, $2, $3, 'allocated')`,
        [listing.id, newId, allocation]
      );
      matched += allocation;
      remaining -= allocation;
    }
    const status = matched >= qtyNum ? 'ready' : matched > 0 ? 'matching' : 'open';
    await client.query('UPDATE demand_pool SET matched_qty = $1, status = $2 WHERE id = $3', [matched, status, newId]);
    const { rows: demandRows } = await client.query(
      `SELECT dp.id, dp.buyer_id AS "buyerId", u.name AS "buyerLabel", u.lat, u.lng,
              u.verification_status AS "buyerVerificationStatus",
              (u.verification_status = 'verified') AS "buyerVerified",
              u.organization_type AS "buyerOrgType",
              u.organization_name AS "buyerOrgName",
              dp.crop, dp.requested_qty AS "requestedQty", dp.matched_qty AS "matchedQty",
              dp.target_price AS "targetPrice", dp.status, dp.min_grade AS "minGrade",
              dp.max_distance_km AS "maxDistanceKm", dp.deadline AS time, dp.created_at
       FROM demand_pool dp JOIN users u ON u.id = dp.buyer_id WHERE dp.id = $1`,
      [newId]
    );
    await client.query('COMMIT');
    return res.status(201).json({ success: true, demand: demandRows[0] });
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
});

/* ───────────────────────────────────────────────────────────────────────
   POST /api/demand/:id/join
─────────────────────────────────────────────────────────────────────── */
router.post('/:id/join', requireRole('farmer', 'buyer'), async (req, res, next) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const demandId = parseInt(req.params.id, 10);
    if (!Number.isInteger(demandId)) throw Object.assign(new Error('Invalid demand id.'), { status: 400 });

    const { rows: demandLookup } = await client.query('SELECT crop FROM demand_pool WHERE id = $1', [demandId]);
    if (!demandLookup[0]) throw Object.assign(new Error('Demand not found.'), { status: 404 });
    await lockCropMatching(client, demandLookup[0].crop);
    const { rows: demandRows } = await client.query(
      'SELECT * FROM demand_pool WHERE id = $1 FOR UPDATE',
      [demandId]
    );
    const demand = demandRows[0];
    if (!demand) throw Object.assign(new Error('Demand not found.'), { status: 404 });

    if (req.user.role === 'buyer' && Number(demand.buyer_id) !== Number(req.user.id)) {
      throw Object.assign(new Error('Buyers cannot join another buyer\'s demand.'), { status: 403 });
    }

    let remaining = Math.min(50, Number(demand.requested_qty) - Number(demand.matched_qty));
    if (remaining <= 0) throw Object.assign(new Error('Demand is already fulfilled.'), { status: 409 });
    const { rows: buyerRows } = await client.query('SELECT lat, lng FROM users WHERE id = $1', [demand.buyer_id]);
    const gradeRank = { processing: 1, B: 2, A: 3 };

    let listingQuery;
    let listingParams;
    if (req.user.role === 'farmer') {
      listingQuery = `SELECT id, qty, price, grade, lat, lng FROM produce_listings
        WHERE farmer_id = $1 AND LOWER(crop) = LOWER($2) AND status != 'fulfilled'
        ORDER BY created_at ASC FOR UPDATE`;
      listingParams = [req.user.id, demand.crop];
    } else {
      listingQuery = `SELECT id, qty, price, grade, lat, lng FROM produce_listings
        WHERE LOWER(crop) = LOWER($1) AND status != 'fulfilled'
        ORDER BY created_at ASC FOR UPDATE`;
      listingParams = [demand.crop];
    }
    const { rows: listings } = await client.query(listingQuery, listingParams);

    let allocatedTotal = 0;
    for (const listing of listings) {
      if (remaining <= 0) break;

      const existing = await client.query(
        'SELECT 1 FROM demand_allocations WHERE listing_id = $1 AND demand_id = $2',
        [listing.id, demandId]
      );
      if (existing.rows[0]) {
        if (req.user.role === 'farmer') {
          throw Object.assign(new Error('Duplicate allocation: this farmer listing is already allocated to this demand.'), { status: 409 });
        }
        continue;
      }
      if (Number(listing.price) > Number(demand.target_price)
        || gradeRank[listing.grade] < gradeRank[demand.min_grade]) continue;
      if (demand.max_distance_km !== null) {
        if (buyerRows[0]?.lat == null || buyerRows[0]?.lng == null || listing.lat == null || listing.lng == null) continue;
        if (distanceKm(Number(buyerRows[0].lat), Number(buyerRows[0].lng), Number(listing.lat), Number(listing.lng))
          > Number(demand.max_distance_km)) continue;
      }

      const { rows: allocatedRows } = await client.query(
        'SELECT COALESCE(SUM(allocated_qty), 0)::numeric AS allocated FROM demand_allocations WHERE listing_id = $1',
        [listing.id]
      );
      const available = Math.max(0, Number(listing.qty) - Number(allocatedRows[0].allocated));
      const allocated = Math.min(remaining, available);
      if (allocated <= 0) continue;
      await client.query(
        `INSERT INTO demand_allocations (listing_id, demand_id, allocated_qty, status)
         VALUES ($1, $2, $3, 'allocated')`,
        [listing.id, demandId, allocated]
      );
      remaining -= allocated;
      allocatedTotal += allocated;
    }

    if (allocatedTotal <= 0) {
      throw Object.assign(new Error('Insufficient supply to join this demand.'), { status: 409 });
    }

    const allocatedQty = allocatedTotal;
    const matched = Number(demand.matched_qty) + allocatedQty;
    const status = matched >= Number(demand.requested_qty) ? 'ready' : 'matching';
    await client.query('UPDATE demand_pool SET matched_qty = $1, status = $2 WHERE id = $3', [matched, status, demandId]);
    await client.query('COMMIT');
    res.json({ success: true, matchedQty: matched, status, allocatedQty });
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
});

/*
   GET /api/demand/active
─────────────────────────────────────────────────────────────────────── */
router.get('/active', async (req, res, next) => {
  try {
    const verifiedOnly = req.query.verifiedOnly === 'true';
    const { rows: demands } = await pool.query(
      `SELECT dp.id, dp.buyer_id AS "buyerId", u.name AS "buyerLabel", u.lat, u.lng,
              u.verification_status AS "buyerVerificationStatus",
              (u.verification_status = 'verified') AS "buyerVerified",
              u.organization_type AS "buyerOrgType",
              u.organization_name AS "buyerOrgName",
              dp.crop, dp.requested_qty AS "requestedQty", dp.matched_qty AS "matchedQty",
              dp.target_price AS "targetPrice", dp.status, dp.min_grade AS "minGrade",
              dp.max_distance_km AS "maxDistanceKm", dp.deadline AS time, dp.created_at
       FROM demand_pool dp
       JOIN users u ON u.id = dp.buyer_id
       WHERE dp.status != 'fulfilled'
         AND ($1::boolean = FALSE OR u.verification_status = 'verified')
       ORDER BY dp.created_at ASC`,
      [verifiedOnly]
    );

    return res.json({ demands });
  } catch (err) {
    next(err);
  }
});

export default router;
