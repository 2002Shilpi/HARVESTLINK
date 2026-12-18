import { Router } from 'express';
import pool from '../db/database.js';
import { requireRole } from '../middleware/auth.js';
import { distanceKm, validCoordinate } from '../lib/geo.js';
import { getDrivingRoute } from '../services/road-routing.js';

const router = Router();
const DELIVERY_STATUSES = new Set(['picked_up', 'in_transit', 'delivered', 'failed']);
const TELEMETRY_SOURCES = new Set(['manual', 'gps_browser', 'gps_webhook', 'gps_hardware']);

function computeRemainingKm(currentLat, currentLng, destLat, destLng) {
  const cLat = validCoordinate(currentLat, -90, 90);
  const cLng = validCoordinate(currentLng, -180, 180);
  const dLat = validCoordinate(destLat, -90, 90);
  const dLng = validCoordinate(destLng, -180, 180);
  if ([cLat, cLng, dLat, dLng].some((v) => v === null)) return null;
  return Number(distanceKm(cLat, cLng, dLat, dLng).toFixed(1));
}

function mapTelemetryRow(row) {
  return {
    orderId: Number(row.orderId),
    deliveryId: row.deliveryId ? Number(row.deliveryId) : null,
    crop: row.crop,
    quantity: Number(row.quantity),
    orderStatus: row.orderStatus,
    deliveryStatus: row.deliveryStatus,
    routeStatus: row.routeStatus || row.deliveryStatus,
    vehicleCapacity: row.vehicleCapacity !== null && row.vehicleCapacity !== undefined ? Number(row.vehicleCapacity) : 2000,
    vehicleNumber: row.vehicleNumber || null,
    driverName: row.driverName || null,
    driverPhone: row.driverPhone || null,
    currentLat: row.currentLat !== null && row.currentLat !== undefined ? Number(row.currentLat) : null,
    currentLng: row.currentLng !== null && row.currentLng !== undefined ? Number(row.currentLng) : null,
    speedKmph: row.speedKmph !== null && row.speedKmph !== undefined ? Number(row.speedKmph) : null,
    headingDeg: row.headingDeg !== null && row.headingDeg !== undefined ? Number(row.headingDeg) : null,
    telemetrySource: row.telemetrySource || 'manual',
    lastPingAt: row.lastPingAt || null,
    routeDistanceKm: row.routeDistanceKm !== null && row.routeDistanceKm !== undefined ? Number(row.routeDistanceKm) : null,
    estimatedCost: row.estimatedCost !== null && row.estimatedCost !== undefined ? Number(row.estimatedCost) : null,
    estimatedMinutes: row.estimatedMinutes !== null && row.estimatedMinutes !== undefined ? Number(row.estimatedMinutes) : null,
    farmerName: row.farmerName,
    farmerLat: row.farmerLat !== null && row.farmerLat !== undefined ? Number(row.farmerLat) : null,
    farmerLng: row.farmerLng !== null && row.farmerLng !== undefined ? Number(row.farmerLng) : null,
    buyerName: row.buyerName,
    buyerLat: row.buyerLat !== null && row.buyerLat !== undefined ? Number(row.buyerLat) : null,
    buyerLng: row.buyerLng !== null && row.buyerLng !== undefined ? Number(row.buyerLng) : null,
    remainingKm: computeRemainingKm(row.currentLat, row.currentLng, row.buyerLat, row.buyerLng),
  };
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
      `SELECT o.id, o.quantity, o.unit_price AS "unitPrice", o.total_amount AS "totalAmount",
              o.status, o.payment_status AS "paymentStatus", o.delivery_status AS "deliveryStatus",
              o.created_at AS "createdAt", dp.crop,
              pl.grade AS "cropGrade", pl.fpo_name AS "fpoName",
              buyer.name AS "buyerName", buyer.organization_name AS "buyerOrg", buyer.credential_id AS "buyerCredentialId",
              buyer.lat AS "buyerLat", buyer.lng AS "buyerLng",
              farmer.name AS "farmerName", farmer.organization_name AS "farmerOrg", farmer.credential_id AS "farmerCredentialId",
              farmer.lat AS "farmerLat", farmer.lng AS "farmerLng",
              d.id AS "deliveryId", d.status AS "routeStatus", d.route_distance_km AS "routeDistanceKm",
              d.estimated_cost AS "estimatedCost", d.estimated_minutes AS "estimatedMinutes",
              d.vehicle_number AS "vehicleNumber", d.driver_name AS "driverName", d.driver_phone AS "driverPhone",
              d.current_lat AS "currentLat", d.current_lng AS "currentLng",
              d.speed_kmph AS "speedKmph", d.heading_deg AS "headingDeg",
              d.telemetry_source AS "telemetrySource", d.last_ping_at AS "lastPingAt"
       FROM orders o
       JOIN demand_pool dp ON dp.id = o.demand_id
       LEFT JOIN produce_listings pl ON pl.id = o.listing_id
       JOIN users buyer ON buyer.id = o.buyer_id
       JOIN users farmer ON farmer.id = o.farmer_id
       LEFT JOIN deliveries d ON d.order_id = o.id
       ${scope}
       ORDER BY o.created_at DESC`,
      values
    );
    const enriched = rows.map((row) => ({
      ...row,
      remainingKm: computeRemainingKm(row.currentLat, row.currentLng, row.buyerLat, row.buyerLng),
    }));
    res.json({ orders: enriched });
  } catch (err) {
    next(err);
  }
});

router.get('/telemetry', async (req, res, next) => {
  try {
    const scope = req.user.role === 'logistics'
      ? ''
      : req.user.role === 'buyer'
        ? 'WHERE o.buyer_id = $1'
        : 'WHERE o.farmer_id = $1';
    const values = req.user.role === 'logistics' ? [] : [req.user.id];

    const { rows } = await pool.query(
      `SELECT o.id AS "orderId", o.quantity, o.status AS "orderStatus", o.delivery_status AS "deliveryStatus",
              dp.crop,
              buyer.name AS "buyerName", buyer.lat AS "buyerLat", buyer.lng AS "buyerLng",
              farmer.name AS "farmerName", farmer.lat AS "farmerLat", farmer.lng AS "farmerLng",
              d.id AS "deliveryId", d.status AS "routeStatus", d.vehicle_capacity AS "vehicleCapacity",
              d.route_distance_km AS "routeDistanceKm", d.estimated_cost AS "estimatedCost",
              d.estimated_minutes AS "estimatedMinutes",
              d.vehicle_number AS "vehicleNumber", d.driver_name AS "driverName", d.driver_phone AS "driverPhone",
              d.current_lat AS "currentLat", d.current_lng AS "currentLng",
              d.speed_kmph AS "speedKmph", d.heading_deg AS "headingDeg",
              d.telemetry_source AS "telemetrySource", d.last_ping_at AS "lastPingAt"
       FROM orders o
       JOIN demand_pool dp ON dp.id = o.demand_id
       JOIN users buyer ON buyer.id = o.buyer_id
       JOIN users farmer ON farmer.id = o.farmer_id
       LEFT JOIN deliveries d ON d.order_id = o.id
       ${scope}
       ORDER BY COALESCE(d.last_ping_at, o.updated_at, o.created_at) DESC, o.id DESC`,
      values
    );

    const orderIds = rows.map((r) => Number(r.orderId)).filter(Number.isFinite);
    const pingsByOrder = new Map();
    if (orderIds.length) {
      const placeholders = orderIds.map((_, idx) => `$${idx + 1}`).join(', ');
      const { rows: pingRows } = await pool.query(
        `SELECT order_id AS "orderId", lat, lng, speed_kmph AS "speedKmph",
                heading_deg AS "headingDeg", source, recorded_at AS "recordedAt"
         FROM delivery_gps_pings
         WHERE order_id IN (${placeholders})
         ORDER BY recorded_at DESC
         LIMIT 150`,
        orderIds
      );
      for (const ping of pingRows) {
        const key = Number(ping.orderId);
        const list = pingsByOrder.get(key) ?? [];
        if (list.length < 10) {
          list.push({
            lat: Number(ping.lat),
            lng: Number(ping.lng),
            speedKmph: ping.speedKmph !== null ? Number(ping.speedKmph) : null,
            headingDeg: ping.headingDeg !== null ? Number(ping.headingDeg) : null,
            source: ping.source,
            recordedAt: ping.recordedAt,
          });
          pingsByOrder.set(key, list);
        }
      }
    }

    const fleet = rows.map((row) => ({
      ...mapTelemetryRow(row),
      recentPings: pingsByOrder.get(Number(row.orderId)) ?? [],
    }));
    res.json({ fleet, updatedAt: new Date().toISOString() });
  } catch (err) {
    next(err);
  }
});

router.get('/:id/telemetry', async (req, res, next) => {
  try {
    const orderId = Number(req.params.id);
    if (!Number.isInteger(orderId) || orderId <= 0) return res.status(400).json({ error: 'Invalid order id.' });

    const { rows } = await pool.query(
      `SELECT o.id AS "orderId", o.buyer_id, o.farmer_id, o.quantity, o.status AS "orderStatus",
              o.delivery_status AS "deliveryStatus", dp.crop,
              buyer.name AS "buyerName", buyer.lat AS "buyerLat", buyer.lng AS "buyerLng",
              farmer.name AS "farmerName", farmer.lat AS "farmerLat", farmer.lng AS "farmerLng",
              d.id AS "deliveryId", d.status AS "routeStatus", d.vehicle_capacity AS "vehicleCapacity",
              d.route_distance_km AS "routeDistanceKm", d.estimated_cost AS "estimatedCost",
              d.estimated_minutes AS "estimatedMinutes",
              d.vehicle_number AS "vehicleNumber", d.driver_name AS "driverName", d.driver_phone AS "driverPhone",
              d.current_lat AS "currentLat", d.current_lng AS "currentLng",
              d.speed_kmph AS "speedKmph", d.heading_deg AS "headingDeg",
              d.telemetry_source AS "telemetrySource", d.last_ping_at AS "lastPingAt"
       FROM orders o
       JOIN demand_pool dp ON dp.id = o.demand_id
       JOIN users buyer ON buyer.id = o.buyer_id
       JOIN users farmer ON farmer.id = o.farmer_id
       LEFT JOIN deliveries d ON d.order_id = o.id
       WHERE o.id = $1`,
      [orderId]
    );
    const row = rows[0];
    if (!row) return res.status(404).json({ error: 'Order not found.' });
    if (req.user.role !== 'logistics' && Number(req.user.id) !== Number(row.buyer_id) && Number(req.user.id) !== Number(row.farmer_id)) {
      return res.status(403).json({ error: 'You are not authorized to view telemetry for this order.' });
    }

    const { rows: breadcrumbs } = await pool.query(
      `SELECT id, lat, lng, speed_kmph AS "speedKmph", heading_deg AS "headingDeg",
              source, recorded_at AS "recordedAt"
       FROM delivery_gps_pings
       WHERE order_id = $1
       ORDER BY recorded_at ASC
       LIMIT 50`,
      [orderId]
    );

    res.json({
      delivery: mapTelemetryRow(row),
      breadcrumbs: breadcrumbs.map((b) => ({
        id: Number(b.id),
        lat: Number(b.lat),
        lng: Number(b.lng),
        speedKmph: b.speedKmph !== null ? Number(b.speedKmph) : null,
        headingDeg: b.headingDeg !== null ? Number(b.headingDeg) : null,
        source: b.source,
        recordedAt: b.recordedAt,
      })),
    });
  } catch (err) {
    next(err);
  }
});

router.patch('/:id/assign-vehicle', requireRole('logistics'), async (req, res, next) => {
  const client = await pool.connect();
  try {
    const orderId = Number(req.params.id);
    if (!Number.isInteger(orderId) || orderId <= 0) return res.status(400).json({ error: 'Invalid order id.' });

    const vehicleNumber = typeof req.body.vehicleNumber === 'string' ? req.body.vehicleNumber.trim().toUpperCase() : '';
    const driverName = typeof req.body.driverName === 'string' ? req.body.driverName.trim() : null;
    const driverPhone = typeof req.body.driverPhone === 'string' ? req.body.driverPhone.trim() : null;
    const vehicleCapacity = req.body.vehicleCapacity !== undefined ? Number(req.body.vehicleCapacity) : 2000;
    if (!vehicleNumber || vehicleNumber.length < 4) {
      return res.status(400).json({ error: 'Valid vehicle registration number is required.' });
    }
    if (!Number.isFinite(vehicleCapacity) || vehicleCapacity <= 0) {
      return res.status(400).json({ error: 'vehicleCapacity must be a positive number.' });
    }

    await client.query('BEGIN');
    const { rows: orderRows } = await client.query('SELECT id, delivery_status FROM orders WHERE id = $1 FOR UPDATE', [orderId]);
    if (!orderRows[0]) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Order not found.' });
    }

    const { rows: existingDelivery } = await client.query('SELECT id FROM deliveries WHERE order_id = $1 FOR UPDATE', [orderId]);
    let delivery;
    if (existingDelivery[0]) {
      const { rows } = await client.query(
        `UPDATE deliveries
         SET vehicle_number = $1, driver_name = $2, driver_phone = $3,
             vehicle_capacity = $4, updated_at = NOW()
         WHERE order_id = $5
         RETURNING id, order_id AS "orderId", vehicle_number AS "vehicleNumber",
                   driver_name AS "driverName", driver_phone AS "driverPhone",
                   vehicle_capacity AS "vehicleCapacity", status`,
        [vehicleNumber, driverName, driverPhone, vehicleCapacity, orderId]
      );
      delivery = rows[0];
    } else {
      const { rows } = await client.query(
        `INSERT INTO deliveries (order_id, assigned_by, vehicle_capacity, vehicle_number, driver_name, driver_phone, status)
         VALUES ($1, $2, $3, $4, $5, $6, 'assigned')
         RETURNING id, order_id AS "orderId", vehicle_number AS "vehicleNumber",
                   driver_name AS "driverName", driver_phone AS "driverPhone",
                   vehicle_capacity AS "vehicleCapacity", status`,
        [orderId, req.user.id, vehicleCapacity, vehicleNumber, driverName, driverPhone]
      );
      delivery = rows[0];
      if (orderRows[0].delivery_status === 'pending') {
        await client.query("UPDATE orders SET delivery_status = 'assigned', updated_at = NOW() WHERE id = $1", [orderId]);
      }
    }
    await client.query('COMMIT');
    res.json({ delivery });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    next(err);
  } finally {
    client.release();
  }
});

router.post('/:id/location', requireRole('logistics'), async (req, res, next) => {
  const client = await pool.connect();
  try {
    const orderId = Number(req.params.id);
    if (!Number.isInteger(orderId) || orderId <= 0) return res.status(400).json({ error: 'Invalid order id.' });

    const lat = validCoordinate(req.body.lat, -90, 90);
    const lng = validCoordinate(req.body.lng, -180, 180);
    if (lat === null || lng === null) {
      return res.status(400).json({ error: 'Valid lat (-90..90) and lng (-180..180) are required.' });
    }

    const speedKmph = req.body.speedKmph === undefined || req.body.speedKmph === '' || req.body.speedKmph === null
      ? null
      : Number(req.body.speedKmph);
    if (speedKmph !== null && (!Number.isFinite(speedKmph) || speedKmph < 0)) {
      return res.status(400).json({ error: 'speedKmph must be a non-negative number.' });
    }

    const headingDeg = req.body.headingDeg === undefined || req.body.headingDeg === '' || req.body.headingDeg === null
      ? null
      : Number(req.body.headingDeg);
    if (headingDeg !== null && (!Number.isFinite(headingDeg) || headingDeg < 0 || headingDeg > 360)) {
      return res.status(400).json({ error: 'headingDeg must be between 0 and 360.' });
    }

    const source = typeof req.body.source === 'string' && TELEMETRY_SOURCES.has(req.body.source.trim())
      ? req.body.source.trim()
      : 'gps_browser';
    const vehicleNumber = typeof req.body.vehicleNumber === 'string' && req.body.vehicleNumber.trim()
      ? req.body.vehicleNumber.trim().toUpperCase()
      : null;
    const driverName = typeof req.body.driverName === 'string' && req.body.driverName.trim()
      ? req.body.driverName.trim()
      : null;
    const driverPhone = typeof req.body.driverPhone === 'string' && req.body.driverPhone.trim()
      ? req.body.driverPhone.trim()
      : null;

    await client.query('BEGIN');
    const { rows: orderRows } = await client.query(
      `SELECT o.id, o.delivery_status, o.status, b.lat AS buyer_lat, b.lng AS buyer_lng
       FROM orders o
       JOIN users b ON b.id = o.buyer_id
       WHERE o.id = $1 FOR UPDATE`,
      [orderId]
    );
    const order = orderRows[0];
    if (!order) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Order not found.' });
    }

    const { rows: existingDelivery } = await client.query('SELECT * FROM deliveries WHERE order_id = $1 FOR UPDATE', [orderId]);
    let deliveryRow;
    if (existingDelivery[0]) {
      const { rows } = await client.query(
        `UPDATE deliveries
         SET current_lat = $1,
             current_lng = $2,
             speed_kmph = COALESCE($3, speed_kmph),
             heading_deg = COALESCE($4, heading_deg),
             telemetry_source = $5,
             vehicle_number = COALESCE($6, vehicle_number),
             driver_name = COALESCE($7, driver_name),
             driver_phone = COALESCE($8, driver_phone),
             last_ping_at = NOW(),
             updated_at = NOW()
         WHERE id = $9
         RETURNING *`,
        [lat, lng, speedKmph, headingDeg, source, vehicleNumber, driverName, driverPhone, existingDelivery[0].id]
      );
      deliveryRow = rows[0];
    } else {
      const { rows } = await client.query(
        `INSERT INTO deliveries (
           order_id, assigned_by, vehicle_capacity, vehicle_number, driver_name, driver_phone,
           current_lat, current_lng, speed_kmph, heading_deg, telemetry_source, last_ping_at, status
         )
         VALUES ($1, $2, 2000, $3, $4, $5, $6, $7, $8, $9, $10, NOW(), 'assigned')
         RETURNING *`,
        [orderId, req.user.id, vehicleNumber, driverName, driverPhone, lat, lng, speedKmph, headingDeg, source]
      );
      deliveryRow = rows[0];
      if (order.delivery_status === 'pending') {
        await client.query("UPDATE orders SET delivery_status = 'assigned', updated_at = NOW() WHERE id = $1", [orderId]);
      }
    }

    const { rows: pingRows } = await client.query(
      `INSERT INTO delivery_gps_pings (delivery_id, order_id, lat, lng, speed_kmph, heading_deg, source, recorded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, lat, lng, speed_kmph AS "speedKmph", heading_deg AS "headingDeg", source, recorded_at AS "recordedAt"`,
      [deliveryRow.id, orderId, lat, lng, speedKmph, headingDeg, source, req.user.id]
    );

    await client.query('COMMIT');
    const remainingKm = computeRemainingKm(lat, lng, order.buyer_lat, order.buyer_lng);
    res.status(201).json({
      ping: {
        id: Number(pingRows[0].id),
        lat: Number(pingRows[0].lat),
        lng: Number(pingRows[0].lng),
        speedKmph: pingRows[0].speedKmph !== null ? Number(pingRows[0].speedKmph) : null,
        headingDeg: pingRows[0].headingDeg !== null ? Number(pingRows[0].headingDeg) : null,
        source: pingRows[0].source,
        recordedAt: pingRows[0].recordedAt,
      },
      delivery: {
        deliveryId: Number(deliveryRow.id),
        orderId,
        vehicleNumber: deliveryRow.vehicle_number,
        driverName: deliveryRow.driver_name,
        driverPhone: deliveryRow.driver_phone,
        currentLat: Number(deliveryRow.current_lat),
        currentLng: Number(deliveryRow.current_lng),
        speedKmph: deliveryRow.speed_kmph !== null ? Number(deliveryRow.speed_kmph) : null,
        headingDeg: deliveryRow.heading_deg !== null ? Number(deliveryRow.heading_deg) : null,
        telemetrySource: deliveryRow.telemetry_source,
        lastPingAt: deliveryRow.last_ping_at,
        remainingKm,
      },
    });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    next(err);
  } finally {
    client.release();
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
