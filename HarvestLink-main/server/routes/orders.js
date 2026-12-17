import { Router } from 'express';
import pool from '../db/database.js';
import { requireRole } from '../middleware/auth.js';
import { distanceKm, validCoordinate } from '../lib/geo.js';
import { getDrivingRoute } from '../services/road-routing.js';

const router = Router();
const DELIVERY_STATUSES = new Set(['picked_up', 'in_transit', 'delivered', 'failed']);

router.get('/', async (req, res, next) => {
  try {
    const scope = req.user.role === 'logistics'
      ? ''
      : req.user.role === 'buyer'
        ? 'WHERE o.buyer_id = $1'
        : 'WHERE o.farmer_id = $1';
    const values = req.user.role === 'logistics' ? [] : [req.user.id];
    const { rows } = await pool.query(
      `SELECT o.id, o.quantity, o.unit_price AS "unitPrice", o.total_amount AS "totalAmount",
              o.status, o.payment_status AS "paymentStatus", o.delivery_status AS "deliveryStatus",
              o.created_at AS "createdAt", dp.crop,
              buyer.name AS "buyerName", farmer.name AS "farmerName",
              d.status AS "routeStatus", d.route_distance_km AS "routeDistanceKm",
              d.estimated_cost AS "estimatedCost", d.estimated_minutes AS "estimatedMinutes"
       FROM orders o
       JOIN demand_pool dp ON dp.id = o.demand_id
       JOIN users buyer ON buyer.id = o.buyer_id
       JOIN users farmer ON farmer.id = o.farmer_id
       LEFT JOIN deliveries d ON d.order_id = o.id
       ${scope}
       ORDER BY o.created_at DESC`,
      values
    );
    res.json({ orders: rows });
  } catch (err) {
    next(err);
  }
});

router.patch('/:id/status', async (req, res, next) => {
  try {
    const orderId = Number(req.params.id);
    if (!Number.isInteger(orderId) || orderId <= 0) return res.status(400).json({ error: 'Invalid order id.' });

    const { rows } = await pool.query(
      'SELECT id, buyer_id, farmer_id FROM orders WHERE id = $1',
      [orderId]
    );
    const order = rows[0];
    if (!order) return res.status(404).json({ error: 'Order not found.' });
    if (req.user.role !== 'logistics') {
      return res.status(403).json({ error: 'Only logistics staff can record payment or delivery status.' });
    }

    const paymentStatus = req.body.paymentStatus;
    const deliveryStatus = req.body.deliveryStatus;
    if ((paymentStatus !== undefined && !['paid', 'failed'].includes(paymentStatus))
      || (deliveryStatus !== undefined && !DELIVERY_STATUSES.has(deliveryStatus))
      || (paymentStatus === undefined && deliveryStatus === undefined)) {
      return res.status(400).json({ error: 'Provide a supported paymentStatus or deliveryStatus.' });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows: lockedRows } = await client.query('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [orderId]);
      const lockedOrder = lockedRows[0];
      if (paymentStatus !== undefined) {
        await client.query('UPDATE orders SET payment_status = $1, updated_at = NOW() WHERE id = $2', [paymentStatus, orderId]);
      }
      if (deliveryStatus !== undefined) {
        const orderStatus = deliveryStatus === 'delivered' ? 'delivered' : deliveryStatus === 'in_transit' ? 'in_transit' : lockedOrder.status;
        await client.query(
          'UPDATE orders SET delivery_status = $1, status = $2, updated_at = NOW() WHERE id = $3',
          [deliveryStatus, orderStatus, orderId]
        );
        await client.query('UPDATE deliveries SET status = $1, updated_at = NOW() WHERE order_id = $2', [deliveryStatus, orderId]);
      }
      await client.query('COMMIT');
      res.json({ success: true });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    next(err);
  }
});

router.post('/optimize-deliveries', requireRole('logistics'), async (req, res, next) => {
  let client;
  let transactionStarted = false;
  try {
    const capacity = Number(req.body.capacity ?? 2000);
    const costPerKm = Number(req.body.costPerKm ?? 8);
    if (!Number.isFinite(capacity) || capacity <= 0 || !Number.isFinite(costPerKm) || costPerKm < 0) {
      return res.status(400).json({ error: 'Capacity must be positive and costPerKm must not be negative.' });
    }

    const { rows: depotRows } = await pool.query('SELECT lat, lng FROM users WHERE id = $1', [req.user.id]);
    let currentLat = validCoordinate(depotRows[0]?.lat, -90, 90);
    let currentLng = validCoordinate(depotRows[0]?.lng, -180, 180);
    const { rows: orders } = await pool.query(
      `SELECT o.id, o.quantity, f.lat AS farmer_lat, f.lng AS farmer_lng,
              b.lat AS buyer_lat, b.lng AS buyer_lng
       FROM orders o
       JOIN users f ON f.id = o.farmer_id
       JOIN users b ON b.id = o.buyer_id
       WHERE o.delivery_status = 'pending' AND o.status = 'confirmed'
       ORDER BY o.created_at`
    );
    const ready = [];
    const skipped = [];
    for (const order of orders) {
      const farmerLat = validCoordinate(order.farmer_lat, -90, 90);
      const farmerLng = validCoordinate(order.farmer_lng, -180, 180);
      const buyerLat = validCoordinate(order.buyer_lat, -90, 90);
      const buyerLng = validCoordinate(order.buyer_lng, -180, 180);
      if ([farmerLat, farmerLng, buyerLat, buyerLng].some((point) => point === null)) {
        skipped.push({ orderId: order.id, reason: 'Missing or invalid farmer or buyer coordinates.' });
      } else if (Number(order.quantity) > capacity) {
        skipped.push({ orderId: order.id, reason: `Order exceeds vehicle capacity (${capacity} kg).` });
      } else {
        ready.push({ ...order, farmerLat, farmerLng, buyerLat, buyerLng });
      }
    }

    const routePlans = [];
    let unvisited = [...ready];
    while (unvisited.length) {
      let nextIndex = 0;
      if (currentLat !== null && currentLng !== null) {
        let nearest = Infinity;
        unvisited.forEach((order, index) => {
          const distance = distanceKm(currentLat, currentLng, order.farmerLat, order.farmerLng);
          if (distance < nearest) {
            nearest = distance;
            nextIndex = index;
          }
        });
      }
      const [order] = unvisited.splice(nextIndex, 1);
      const approachRoute = currentLat === null
        ? { distanceKm: 0, durationMinutes: 0 }
        : await getDrivingRoute(
          { lat: currentLat, lng: currentLng },
          { lat: order.farmerLat, lng: order.farmerLng }
        );
      const deliveryRoute = await getDrivingRoute(
        { lat: order.farmerLat, lng: order.farmerLng },
        { lat: order.buyerLat, lng: order.buyerLng }
      );
      const approachKm = approachRoute.distanceKm;
      const deliveryKm = deliveryRoute.distanceKm;
      const estimatedRoadKm = approachKm + deliveryKm;
      const estimatedCost = estimatedRoadKm * costPerKm;
      const estimatedMinutes = Math.ceil(approachRoute.durationMinutes + deliveryRoute.durationMinutes + 15);
      routePlans.push({
        orderId: order.id,
        quantity: Number(order.quantity),
        approachDistanceKm: Number(approachKm.toFixed(2)),
        deliveryDistanceKm: Number(deliveryKm.toFixed(2)),
        estimatedRoadKm: Number(estimatedRoadKm.toFixed(2)),
        estimatedCost: Number(estimatedCost.toFixed(2)),
        estimatedMinutes,
      });
      currentLat = order.buyerLat;
      currentLng = order.buyerLng;
    }

    client = await pool.connect();
    await client.query('BEGIN');
    transactionStarted = true;
    for (const route of routePlans) {
      const { rows: locked } = await client.query(
        "SELECT id FROM orders WHERE id = $1 AND delivery_status = 'pending' AND status = 'confirmed' FOR UPDATE",
        [route.orderId]
      );
      if (!locked.length) {
        throw Object.assign(new Error('An order changed while routes were being calculated. Please retry the route plan.'), { status: 409 });
      }
    }

    const planned = [];
    for (const route of routePlans) {
      const { rows: deliveryRows } = await client.query(
        `INSERT INTO deliveries (order_id, assigned_by, vehicle_capacity, route_distance_km, estimated_cost, estimated_minutes)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (order_id) DO NOTHING
         RETURNING order_id`,
        [route.orderId, req.user.id, capacity, route.estimatedRoadKm, route.estimatedCost, route.estimatedMinutes]
      );
      if (deliveryRows.length) {
        await client.query("UPDATE orders SET delivery_status = 'assigned', updated_at = NOW() WHERE id = $1", [route.orderId]);
        planned.push(route);
      }
    }

    await client.query('COMMIT');
    transactionStarted = false;
    res.json({
      planned,
      skipped,
      assumptions: {
        method: 'Nearest-next-farm greedy order; deliveries are completed before proceeding to the next pickup.',
        capacityKg: capacity,
        distance: 'Driving-route distances and durations from the configured OSRM-compatible router; route choice and travel conditions may differ.',
        routingSource: process.env.ROUTING_API_BASE_URL || 'https://router.project-osrm.org',
        costPerKm,
        paymentIntegration: 'None; status fields are operational records only.',
      },
    });
  } catch (err) {
    if (client && transactionStarted) await client.query('ROLLBACK');
    next(err);
  } finally {
    client?.release();
  }
});

export default router;
