import { Router } from 'express';
import pool from '../db/database.js';
import { requireRole } from '../middleware/auth.js';

const router = Router();
const VALID_CATEGORIES = new Set([
  'quality_mismatch',
  'quantity_shortage',
  'payment_delay',
  'delivery_delay',
  'pricing_dispute',
  'other',
]);
const VALID_RESOLUTIONS = new Set(['under_review', 'resolved', 'rejected']);

function sanitizeString(value) {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/[<>]/g, '');
}

router.get('/', async (req, res, next) => {
  try {
    const scope = req.user.role === 'logistics'
      ? ''
      : req.user.role === 'buyer'
        ? 'WHERE o.buyer_id = $1'
        : 'WHERE o.farmer_id = $1';
    const values = req.user.role === 'logistics' ? [] : [req.user.id];

    const { rows } = await pool.query(
      `SELECT d.id, d.order_id AS "orderId", d.raised_by AS "raisedBy",
              d.raised_by_role AS "raisedByRole", d.category, d.description,
              d.status, d.resolution_notes AS "resolutionNotes",
              d.resolved_by AS "resolvedBy", d.created_at AS "createdAt", d.updated_at AS "updatedAt",
              dp.crop, o.total_amount AS "orderAmount",
              raiser.name AS "raisedByName",
              buyer.name AS "buyerName",
              farmer.name AS "farmerName"
       FROM order_disputes d
       JOIN orders o ON o.id = d.order_id
       JOIN demand_pool dp ON dp.id = o.demand_id
       JOIN users raiser ON raiser.id = d.raised_by
       JOIN users buyer ON buyer.id = o.buyer_id
       JOIN users farmer ON farmer.id = o.farmer_id
       ${scope}
       ORDER BY CASE d.status WHEN 'open' THEN 0 WHEN 'under_review' THEN 1 ELSE 2 END, d.created_at DESC`,
      values
    );
    res.json({ disputes: rows });
  } catch (err) {
    next(err);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const orderId = Number(req.body.orderId);
    const category = sanitizeString(req.body.category);
    const description = sanitizeString(req.body.description);

    if (!Number.isInteger(orderId) || orderId <= 0) {
      return res.status(400).json({ error: 'Valid orderId is required.' });
    }
    if (!VALID_CATEGORIES.has(category)) {
      return res.status(400).json({ error: 'Invalid dispute category.' });
    }
    if (description.length < 5 || description.length > 1000) {
      return res.status(400).json({ error: 'Description must be between 5 and 1000 characters.' });
    }

    const { rows: orderRows } = await pool.query(
      'SELECT id, buyer_id, farmer_id FROM orders WHERE id = $1',
      [orderId]
    );
    const order = orderRows[0];
    if (!order) return res.status(404).json({ error: 'Order not found.' });

    const isParticipant = req.user.role === 'logistics'
      || Number(order.buyer_id) === Number(req.user.id)
      || Number(order.farmer_id) === Number(req.user.id);
    if (!isParticipant) {
      return res.status(403).json({ error: 'You are not a participant in this order.' });
    }

    const { rows } = await pool.query(
      `INSERT INTO order_disputes (order_id, raised_by, raised_by_role, category, description)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, order_id AS "orderId", raised_by AS "raisedBy",
                 raised_by_role AS "raisedByRole", category, description,
                 status, created_at AS "createdAt"`,
      [orderId, req.user.id, req.user.role, category, description]
    );
    return res.status(201).json({ dispute: rows[0] });
  } catch (err) {
    next(err);
  }
});

router.patch('/:id/resolve', requireRole('logistics'), async (req, res, next) => {
  try {
    const disputeId = Number(req.params.id);
    const status = sanitizeString(req.body.status);
    const resolutionNotes = sanitizeString(req.body.resolutionNotes) || null;

    if (!Number.isInteger(disputeId) || disputeId <= 0) {
      return res.status(400).json({ error: 'Invalid dispute id.' });
    }
    if (!VALID_RESOLUTIONS.has(status)) {
      return res.status(400).json({ error: 'status must be under_review, resolved, or rejected.' });
    }
    if (['resolved', 'rejected'].includes(status) && (!resolutionNotes || resolutionNotes.length < 3)) {
      return res.status(400).json({ error: 'Resolution notes are required when resolving or rejecting a dispute.' });
    }

    const { rows } = await pool.query(
      `UPDATE order_disputes
       SET status = $1,
           resolution_notes = COALESCE($2, resolution_notes),
           resolved_by = $3,
           updated_at = NOW()
       WHERE id = $4
       RETURNING id, order_id AS "orderId", status, resolution_notes AS "resolutionNotes",
                 resolved_by AS "resolvedBy", updated_at AS "updatedAt"`,
      [status, resolutionNotes, req.user.id, disputeId]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Dispute not found.' });
    return res.json({ dispute: rows[0] });
  } catch (err) {
    next(err);
  }
});

export default router;
