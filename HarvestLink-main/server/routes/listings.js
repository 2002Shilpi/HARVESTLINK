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
   POST /api/listings
   Schema columns: farmer_id, crop, qty, price, status, x, y, lat, lng
─────────────────────────────────────────────────────────────────────── */
router.post('/', requireRole('farmer'), async (req, res, next) => {
  const client = await pool.connect();
  try {
    const rawCrop = sanitizeString(req.body.crop);
    const qtyNum = parseFloat(req.body.qty);
    const priceNum = parseFloat(req.body.price);
    const grade = req.body.grade === undefined ? 'B' : req.body.grade;
    const harvestDate = req.body.harvestDate || null;
    const fpoName = sanitizeString(req.body.fpoName) || null;
    const rawMemberCount = req.body.memberCount;
    const memberCount = rawMemberCount === undefined || rawMemberCount === null || rawMemberCount === ''
      ? null
      : Number(rawMemberCount);

    if (!['A', 'B', 'processing'].includes(grade)) {
      return res.status(400).json({ error: 'Grade must be A, B, or processing.' });
    }
    if (harvestDate && (!/^\d{4}-\d{2}-\d{2}$/.test(harvestDate) || Number.isNaN(Date.parse(`${harvestDate}T00:00:00.000Z`)))) {
      return res.status(400).json({ error: 'harvestDate must be a valid YYYY-MM-DD date.' });
    }
    if (memberCount !== null && (!Number.isInteger(memberCount) || memberCount < 1)) {
      return res.status(400).json({ error: 'memberCount must be a positive integer.' });
    }
    if (!rawCrop) {
      return res.status(400).json({ error: 'Validation Error: Crop name is required.' });
    }
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      return res.status(400).json({ error: 'Validation Error: Quantity must be a positive finite number.' });
    }
    if (!Number.isFinite(priceNum) || priceNum <= 0) {
      return res.status(400).json({ error: 'Validation Error: Price must be a positive finite number.' });
    }

    await client.query('BEGIN');
    await lockCropMatching(client, rawCrop);

    const { rows: userRows } = await client.query(
      'SELECT name, lat, lng FROM users WHERE id = $1',
      [req.user.id]
    );
    if (!userRows[0]) throw Object.assign(new Error('Authenticated farmer not found.'), { status: 401 });

    const suppliedLat = req.body.lat === undefined ? userRows[0].lat : parseFloat(req.body.lat);
    const suppliedLng = req.body.lng === undefined ? userRows[0].lng : parseFloat(req.body.lng);
    if (!Number.isFinite(suppliedLat) || !Number.isFinite(suppliedLng)
      || suppliedLat < -90 || suppliedLat > 90 || suppliedLng < -180 || suppliedLng > 180) {
      throw Object.assign(new Error('A valid farmer location (lat/lng) is required.'), { status: 400 });
    }

    const { rows: insertedRows } = await client.query(
      `INSERT INTO produce_listings (farmer_id, crop, qty, price, status, grade, harvest_date, fpo_name, member_count, lat, lng)
       VALUES ($1, $2, $3, $4, 'listed', $5, $6, $7, $8, $9, $10)
       RETURNING id, qty`,
      [req.user.id, rawCrop, qtyNum, priceNum, grade, harvestDate, fpoName, memberCount, suppliedLat, suppliedLng]
    );
    const listingId = insertedRows[0].id;
    let remainingQty = qtyNum;

    const { rows: demands } = await client.query(
      `SELECT dp.id, dp.requested_qty, dp.matched_qty, dp.target_price, dp.min_grade, dp.max_distance_km, u.lat AS buyer_lat, u.lng AS buyer_lng
       FROM demand_pool dp
       JOIN users u ON u.id = dp.buyer_id
       WHERE LOWER(dp.crop) = LOWER($1)
         AND dp.status != 'fulfilled'
       ORDER BY dp.created_at ASC
       FOR UPDATE`,
      [rawCrop]
    );

    for (const demand of demands) {
      if (remainingQty <= 0) break;
      const gradeRank = { processing: 1, B: 2, A: 3 };
      if (gradeRank[grade] < gradeRank[demand.min_grade]) continue;
      if (demand.max_distance_km !== null) {
        if (demand.buyer_lat == null || demand.buyer_lng == null) continue;
        const distance = distanceKm(suppliedLat, suppliedLng, Number(demand.buyer_lat), Number(demand.buyer_lng));
        if (distance > Number(demand.max_distance_km)) continue;
      }
      const requested = Number(demand.requested_qty);
      const matched = Number(demand.matched_qty);
      if (priceNum > Number(demand.target_price)) continue;
      const allocation = Math.min(remainingQty, requested - matched);
      if (allocation <= 0) continue;

      await client.query(
        `INSERT INTO demand_allocations (listing_id, demand_id, allocated_qty, status)
         VALUES ($1, $2, $3, 'allocated')`,
        [listingId, demand.id, allocation]
      );

      const newMatched = matched + allocation;
      const newStatus = newMatched >= requested ? 'ready' : 'matching';
      await client.query(
        'UPDATE demand_pool SET matched_qty = $1, status = $2 WHERE id = $3',
        [newMatched, newStatus, demand.id]
      );
      remainingQty -= allocation;
    }

    const listingStatus = remainingQty <= 0 ? 'matched' : 'listed';
    await client.query('UPDATE produce_listings SET status = $1 WHERE id = $2', [listingStatus, listingId]);

    const { rows: listingRows } = await client.query(
      `SELECT pl.id, pl.farmer_id AS "farmerId", u.name,
              u.verification_status AS "farmerVerificationStatus",
              u.organization_type AS "farmerOrgType",
              pl.crop, pl.qty, pl.price, pl.status, pl.grade, pl.harvest_date AS "harvestDate",
              pl.fpo_name AS "fpoName", pl.member_count AS "memberCount",
              pl.lat, pl.lng, pl.created_at AS timestamp
       FROM produce_listings pl
       JOIN users u ON u.id = pl.farmer_id
       WHERE pl.id = $1`,
      [listingId]
    );

    await client.query('COMMIT');
    return res.status(201).json({ success: true, listing: listingRows[0] });
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
});

/* ───────────────────────────────────────────────────────────────────────
   GET /api/listings/active
─────────────────────────────────────────────────────────────────────── */
router.get('/active', async (_req, res, next) => {
  try {

    const { rows: listings } = await pool.query(
      `SELECT pl.id, pl.farmer_id AS "farmerId", u.name,
              u.verification_status AS "farmerVerificationStatus",
              u.organization_type AS "farmerOrgType",
              pl.crop, pl.qty, pl.price, pl.status, pl.grade, pl.harvest_date AS "harvestDate",
              pl.fpo_name AS "fpoName", pl.member_count AS "memberCount",
              pl.lat, pl.lng, pl.created_at AS timestamp
       FROM produce_listings pl
       JOIN users u ON u.id = pl.farmer_id
       WHERE pl.status != 'fulfilled'
       ORDER BY pl.created_at DESC`
    );

    return res.json({ listings });
  } catch (err) {
    next(err);
  }
});

export default router;
