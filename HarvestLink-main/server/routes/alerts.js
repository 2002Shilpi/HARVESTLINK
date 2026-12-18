import express from 'express';
import pool from '../db/database.js';

const router = express.Router();

const DIRECTIONS = new Set(['above', 'below']);

function formatDateYmd(value) {
  if (!value) return null;
  if (value instanceof Date) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const text = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return text.slice(0, 10);
  return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}`;
}

async function evaluateAlert(alert) {
  const params = [alert.crop];
  let districtFilter = '';
  if (alert.district && alert.district.trim()) {
    params.push(`%${alert.district.trim()}%`);
    districtFilter = 'AND LOWER(m.district) LIKE LOWER($2)';
  }

  const { rows: latestRows } = await pool.query(
    `SELECT mp.recorded_on AS "recordedOn",
            mp.modal_price AS "modalPrice",
            m.name AS "marketName",
            m.district AS "marketDistrict"
     FROM mandi_prices mp
     JOIN markets m ON m.id = mp.market_id
     WHERE LOWER(mp.crop) = LOWER($1)
       AND mp.is_sample = FALSE
       ${districtFilter}
     ORDER BY mp.recorded_on DESC
     LIMIT 150`,
    params
  );

  if (!latestRows.length) {
    return {
      ...alert,
      targetPricePerKg: Number(alert.targetPricePerKg),
      triggered: false,
      latestDate: null,
      latestModalPrice: null,
      latestMarket: null,
      matchingMarketsCount: 0,
    };
  }

  const latestDate = formatDateYmd(latestRows[0].recordedOn);
  const latestDayRows = latestRows.filter((r) => formatDateYmd(r.recordedOn) === latestDate);
  const target = Number(alert.targetPricePerKg);

  const matchingRows = latestDayRows.filter((r) => {
    const price = Number(r.modalPrice);
    return alert.direction === 'below' ? price <= target : price >= target;
  });

  const bestRow = (matchingRows.length ? matchingRows : latestDayRows).reduce((best, r) => {
    const p = Number(r.modalPrice);
    const bp = Number(best.modalPrice);
    return alert.direction === 'below' ? (p < bp ? r : best) : (p > bp ? r : best);
  }, (matchingRows[0] || latestDayRows[0]));

  return {
    id: Number(alert.id),
    crop: alert.crop,
    targetPricePerKg: target,
    direction: alert.direction,
    district: alert.district || null,
    active: Boolean(alert.active),
    createdAt: alert.createdAt,
    triggered: matchingRows.length > 0,
    latestDate,
    latestModalPrice: Number(bestRow.modalPrice),
    latestMarket: `${bestRow.marketName} (${bestRow.marketDistrict})`,
    matchingMarketsCount: matchingRows.length,
  };
}

router.get('/', async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, crop, target_price_per_kg AS "targetPricePerKg", direction, district, active, created_at AS "createdAt"
       FROM price_alerts
       WHERE user_id = $1
       ORDER BY created_at DESC, id DESC`,
      [req.user.id]
    );

    const evaluated = await Promise.all(rows.map(evaluateAlert));
    res.json({ alerts: evaluated });
  } catch (err) {
    next(err);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const crop = typeof req.body.crop === 'string' ? req.body.crop.trim() : '';
    const targetPricePerKg = Number(req.body.targetPricePerKg);
    const direction = typeof req.body.direction === 'string' && DIRECTIONS.has(req.body.direction.trim())
      ? req.body.direction.trim()
      : 'above';
    const district = typeof req.body.district === 'string' && req.body.district.trim()
      ? req.body.district.trim()
      : null;

    if (!crop) return res.status(400).json({ error: 'Crop name is required.' });
    if (!Number.isFinite(targetPricePerKg) || targetPricePerKg <= 0) {
      return res.status(400).json({ error: 'targetPricePerKg must be a positive number.' });
    }

    const { rows } = await pool.query(
      `INSERT INTO price_alerts (user_id, crop, target_price_per_kg, direction, district)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, crop, target_price_per_kg AS "targetPricePerKg", direction, district, active, created_at AS "createdAt"`,
      [req.user.id, crop, targetPricePerKg, direction, district]
    );

    const evaluated = await evaluateAlert(rows[0]);
    res.status(201).json({ alert: evaluated });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const alertId = Number(req.params.id);
    if (!Number.isInteger(alertId) || alertId <= 0) return res.status(400).json({ error: 'Invalid alert id.' });

    const { rows } = await pool.query(
      'DELETE FROM price_alerts WHERE id = $1 AND user_id = $2 RETURNING id',
      [alertId, req.user.id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Alert not found.' });
    res.json({ deletedId: Number(rows[0].id) });
  } catch (err) {
    next(err);
  }
});

export default router;
