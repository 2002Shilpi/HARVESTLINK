import { Router } from 'express';
import pool from '../db/database.js';
import { requireRole } from '../middleware/auth.js';
import { lockCropMatching } from '../lib/matching.js';

const router = Router();
const gradeRank = { processing: 1, B: 2, A: 3 };

function positiveNumber(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

router.get('/', async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT o.id, o.demand_id AS "demandId", o.listing_id AS "listingId",
              o.buyer_id AS "buyerId", o.farmer_id AS "farmerId",
              o.quantity, o.unit_price AS "unitPrice", o.message, o.status,
              o.created_by_role AS "createdByRole", o.parent_offer_id AS "parentOfferId",
              o.created_at AS "createdAt", dp.crop, u.name AS "otherParty"
       FROM buyer_offers o
       JOIN demand_pool dp ON dp.id = o.demand_id
       JOIN users u ON u.id = CASE WHEN o.buyer_id = $1 THEN o.farmer_id ELSE o.buyer_id END
       WHERE ($2 = 'logistics' OR ($2 = 'buyer' AND o.buyer_id = $1) OR ($2 = 'farmer' AND o.farmer_id = $1))
       ORDER BY o.created_at DESC`,
      [req.user.id, req.user.role]
    );
    res.json({ offers: rows });
  } catch (err) {
    next(err);
  }
});

router.post('/', requireRole('buyer'), async (req, res, next) => {
  const client = await pool.connect();
  try {
    const demandId = Number(req.body.demandId);
    const listingId = Number(req.body.listingId);
    const quantity = positiveNumber(req.body.quantity);
    const unitPrice = positiveNumber(req.body.unitPrice);
    if (![demandId, listingId].every((id) => Number.isInteger(id) && id > 0) || !quantity || !unitPrice) {
      return res.status(400).json({ error: 'Demand, listing, positive quantity and positive price are required.' });
    }

    await client.query('BEGIN');
    const { rows: demandLookup } = await client.query('SELECT crop FROM demand_pool WHERE id = $1', [demandId]);
    if (!demandLookup[0]) throw Object.assign(new Error('Demand not found.'), { status: 404 });
    await lockCropMatching(client, demandLookup[0].crop);
    const { rows: demandRows } = await client.query(
      'SELECT * FROM demand_pool WHERE id = $1 AND buyer_id = $2 FOR UPDATE',
      [demandId, req.user.id]
    );
    await client.query('SELECT id FROM produce_listings WHERE id = $1 FOR UPDATE', [listingId]);
    const { rows: listingRows } = await client.query(
      `SELECT pl.*, u.lat AS farmer_lat, u.lng AS farmer_lng
       FROM produce_listings pl JOIN users u ON u.id = pl.farmer_id
       WHERE pl.id = $1`,
      [listingId]
    );
    const demand = demandRows[0];
    const listing = listingRows[0];
    if (!demand || !listing) throw Object.assign(new Error('Demand or listing not found for this buyer.'), { status: 404 });
    if (Number(demand.buyer_id) !== Number(req.user.id)) throw Object.assign(new Error('Demand does not belong to this buyer.'), { status: 403 });
    if (demand.status === 'fulfilled' || listing.status === 'fulfilled') throw Object.assign(new Error('Fulfilled demand or listing cannot receive an offer.'), { status: 409 });
    if (demand.crop.toLowerCase() !== listing.crop.toLowerCase()) throw Object.assign(new Error('Crop does not match the demand.'), { status: 409 });
    if (gradeRank[listing.grade] < gradeRank[demand.min_grade]) throw Object.assign(new Error('Listing quality does not meet the buyer minimum grade.'), { status: 409 });
    if (Number(demand.target_price) < unitPrice) throw Object.assign(new Error('Offer exceeds the buyer target price.'), { status: 409 });

    const { rows: allocationRows } = await client.query(
      `SELECT COALESCE(SUM(allocated_qty), 0)::numeric AS allocated
       FROM demand_allocations
       WHERE listing_id = $1 AND demand_id = $2 AND status = 'allocated'`,
      [listingId, demandId]
    );
    let allocated = Number(allocationRows[0].allocated);
    if (allocated === 0) {
      const { rows: totalRows } = await client.query(
        `SELECT COALESCE(SUM(allocated_qty), 0)::numeric AS allocated
         FROM demand_allocations WHERE listing_id = $1 AND status = 'allocated'`,
        [listingId]
      );
      const { rows: usedDemandRows } = await client.query(
        `SELECT COALESCE(SUM(allocated_qty), 0)::numeric AS allocated
         FROM demand_allocations WHERE demand_id = $1 AND status = 'allocated'`,
        [demandId]
      );
      const listingRemaining = Number(listing.qty) - Number(totalRows[0].allocated);
      const demandRemaining = Number(demand.requested_qty) - Number(usedDemandRows[0].allocated);
      allocated = Math.min(quantity, listingRemaining, demandRemaining);
      if (allocated < quantity) throw Object.assign(new Error('Insufficient unallocated listing or demand quantity.'), { status: 409 });
      await client.query(
        `INSERT INTO demand_allocations (listing_id, demand_id, allocated_qty, status)
         VALUES ($1, $2, $3, 'allocated')`,
        [listingId, demandId, quantity]
      );
      const matched = Number(demand.matched_qty) + quantity;
      const status = matched >= Number(demand.requested_qty) ? 'ready' : 'matching';
      await client.query('UPDATE demand_pool SET matched_qty = $1, status = $2 WHERE id = $3', [matched, status, demandId]);
    }
    if (quantity > allocated) throw Object.assign(new Error('Offer quantity exceeds the listing allocation for this demand.'), { status: 409 });

    const { rows: pendingRows } = await client.query(
      `SELECT COALESCE(SUM(quantity), 0)::numeric AS pending
       FROM buyer_offers
       WHERE listing_id = $1 AND demand_id = $2 AND status = 'proposed'`,
      [listingId, demandId]
    );
    const { rows: orderedRows } = await client.query(
      'SELECT COALESCE(SUM(quantity), 0)::numeric AS ordered FROM orders WHERE listing_id = $1 AND demand_id = $2 AND status != $3',
      [listingId, demandId, 'cancelled']
    );
    const reserved = Number(pendingRows[0].pending) + Number(orderedRows[0].ordered);
    if (quantity > allocated - reserved) throw Object.assign(new Error('This quantity is already covered by another open offer or order.'), { status: 409 });

    const { rows: offerRows } = await client.query(
      `INSERT INTO buyer_offers
         (demand_id, listing_id, buyer_id, farmer_id, quantity, unit_price, message, created_by_role)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'buyer')
       RETURNING id, demand_id AS "demandId", listing_id AS "listingId", quantity,
                 unit_price AS "unitPrice", status, created_at AS "createdAt"`,
      [demandId, listingId, req.user.id, listing.farmer_id, quantity, unitPrice, typeof req.body.message === 'string' ? req.body.message.trim().slice(0, 500) : null]
    );
    await client.query('COMMIT');
    res.status(201).json({ offer: offerRows[0] });
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
});

router.post('/:id/respond', requireRole('farmer', 'buyer'), async (req, res, next) => {
  const client = await pool.connect();
  try {
    const offerId = Number(req.params.id);
    const action = req.body.action;
    if (!Number.isInteger(offerId) || !['accept', 'reject', 'counter'].includes(action)) {
      return res.status(400).json({ error: 'Provide a valid offer id and action (accept, reject, or counter).' });
    }

    await client.query('BEGIN');
    const { rows } = await client.query('SELECT * FROM buyer_offers WHERE id = $1 FOR UPDATE', [offerId]);
    const offer = rows[0];
    if (!offer) throw Object.assign(new Error('Offer not found.'), { status: 404 });
    const isBuyer = req.user.role === 'buyer' && Number(offer.buyer_id) === Number(req.user.id);
    const isFarmer = req.user.role === 'farmer' && Number(offer.farmer_id) === Number(req.user.id);
    if (!isBuyer && !isFarmer) throw Object.assign(new Error('You are not a participant in this offer.'), { status: 403 });
    if (offer.status !== 'proposed') throw Object.assign(new Error('Only open offers can be answered.'), { status: 409 });
    if (offer.created_by_role === req.user.role) throw Object.assign(new Error('You cannot respond to an offer you created.'), { status: 403 });

    if (action === 'reject') {
      await client.query("UPDATE buyer_offers SET status = 'rejected', updated_at = NOW() WHERE id = $1", [offerId]);
      await client.query('COMMIT');
      return res.json({ success: true, status: 'rejected' });
    }

    if (action === 'counter') {
      const quantity = positiveNumber(req.body.quantity);
      const unitPrice = positiveNumber(req.body.unitPrice);
      if (!quantity || !unitPrice || quantity > Number(offer.quantity)) {
        throw Object.assign(new Error('Counter quantity must be positive and no greater than the original offer.'), { status: 400 });
      }
      const { rows: demandRows } = await client.query('SELECT target_price FROM demand_pool WHERE id = $1', [offer.demand_id]);
      if (unitPrice > Number(demandRows[0].target_price)) {
        throw Object.assign(new Error('Counter price exceeds the buyer target price.'), { status: 409 });
      }
      await client.query("UPDATE buyer_offers SET status = 'countered', updated_at = NOW() WHERE id = $1", [offerId]);
      const { rows: counterRows } = await client.query(
        `INSERT INTO buyer_offers
           (demand_id, listing_id, buyer_id, farmer_id, quantity, unit_price, message, created_by_role, parent_offer_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id, quantity, unit_price AS "unitPrice", status, parent_offer_id AS "parentOfferId"`,
        [offer.demand_id, offer.listing_id, offer.buyer_id, offer.farmer_id, quantity, unitPrice,
          typeof req.body.message === 'string' ? req.body.message.trim().slice(0, 500) : null,
          req.user.role, offerId]
      );
      await client.query('COMMIT');
      return res.status(201).json({ offer: counterRows[0] });
    }

    const { rows: demandRows } = await client.query('SELECT * FROM demand_pool WHERE id = $1 FOR UPDATE', [offer.demand_id]);
    const { rows: listingRows } = await client.query('SELECT * FROM produce_listings WHERE id = $1 FOR UPDATE', [offer.listing_id]);
    const demand = demandRows[0];
    const listing = listingRows[0];
    const { rows: allocationRows } = await client.query(
      `SELECT COALESCE(SUM(allocated_qty), 0)::numeric AS allocated FROM demand_allocations
       WHERE demand_id = $1 AND listing_id = $2 AND status = 'allocated'`,
      [offer.demand_id, offer.listing_id]
    );
    const { rows: orderedRows } = await client.query(
      `SELECT COALESCE(SUM(quantity), 0)::numeric AS ordered FROM orders
       WHERE demand_id = $1 AND listing_id = $2 AND status != 'cancelled'`,
      [offer.demand_id, offer.listing_id]
    );
    if (!demand || !listing || Number(offer.quantity) > Number(allocationRows[0].allocated) - Number(orderedRows[0].ordered)) {
      throw Object.assign(new Error('Offer quantity is no longer available.'), { status: 409 });
    }

    await client.query("UPDATE buyer_offers SET status = 'accepted', updated_at = NOW() WHERE id = $1", [offerId]);
    const total = Number((Number(offer.quantity) * Number(offer.unit_price)).toFixed(2));
    const { rows: orderRows } = await client.query(
      `INSERT INTO orders (offer_id, demand_id, listing_id, buyer_id, farmer_id, quantity, unit_price, total_amount)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, demand_id AS "demandId", listing_id AS "listingId", quantity,
                 unit_price AS "unitPrice", total_amount AS "totalAmount", status,
                 payment_status AS "paymentStatus", delivery_status AS "deliveryStatus"`,
      [offerId, offer.demand_id, offer.listing_id, offer.buyer_id, offer.farmer_id, offer.quantity, offer.unit_price, total]
    );
    const { rows: allocatedRows } = await client.query(
      `SELECT COALESCE(SUM(allocated_qty), 0)::numeric AS allocated
       FROM demand_allocations WHERE listing_id = $1 AND status = 'allocated'`,
      [offer.listing_id]
    );
    if (Number(allocatedRows[0].allocated) >= Number(listing.qty)) {
      await client.query("UPDATE produce_listings SET status = 'matched' WHERE id = $1 AND status = 'listed'", [listing.id]);
    }
    await client.query('COMMIT');
    res.json({ success: true, order: orderRows[0] });
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
});

export default router;
