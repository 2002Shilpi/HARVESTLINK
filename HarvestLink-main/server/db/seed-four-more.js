/**
 * seed-four-more.js
 * Idempotently adds 4 more farmers (Meera Deshpande, Karan Salunkhe,
 * Ananya Gokhale, Rohan Gaikwad) with distinct crops (Banana, Ginger(Green),
 * Brinjal, Maize) and complete lifecycle records: listings, demands, open,
 * countered, rejected & accepted offers, confirmed orders, deliveries & GPS pings.
 */
import 'dotenv/config';
import bcrypt from 'bcryptjs';
import pool from './database.js';

const SALT_ROUNDS = 10;

const NEW_FARMERS = [
  {
    name: 'Meera Deshpande',
    email: 'meera.farmer@harvestlink.in',
    password: 'Farmer@2026',
    lat: 21.0077,
    lng: 75.5626,
    organizationType: 'fpo',
    organizationName: 'Jalgaon Banana Producers FPO',
    credentialId: 'MH/FPO/JLG-3104',
    verificationStatus: 'verified',
    crop: 'Banana',
    qty: 1400,
    price: 42.5,
    grade: 'A',
    harvestDate: '2026-12-15',
    memberCount: 22,
    buyerEmail: 'shikha.buyer@harvestlink.in',
    altBuyerEmail: 'ajay.buyer@harvestlink.in',
    demandQty: 1800,
    demandTarget: 44.0,
    acceptedPrice: 43.0,
    rejectedPrice: 36.0,
    openOfferPrice: 43.5,
    orderQty: 1000,
    orderStatus: 'in_transit',
    paymentStatus: 'paid',
    deliveryStatus: 'in_transit',
    vehicleNumber: 'MH19-5201',
    driverName: 'Santosh Patil',
    driverPhone: '+91-98231-44109',
    routeKm: 365.0,
    estCost: 4380.0,
    estMins: 410,
    gpsPoints: [
      { lat: 21.0077, lng: 75.5626, speed: 25, heading: 235, mins: 45 },
      { lat: 20.5210, lng: 74.5320, speed: 54, heading: 238, mins: 8 },
    ],
  },
  {
    name: 'Karan Salunkhe',
    email: 'karan.farmer@harvestlink.in',
    password: 'Farmer@2026',
    lat: 17.6805,
    lng: 74.0183,
    organizationType: 'fpo',
    organizationName: 'Krishna Valley Ginger Growers FPO',
    credentialId: 'MH/FPO/STR-4419',
    verificationStatus: 'verified',
    crop: 'Ginger(Green)',
    qty: 700,
    price: 80.5,
    grade: 'A',
    harvestDate: '2026-12-14',
    memberCount: 16,
    buyerEmail: 'priya.buyer@harvestlink.in',
    altBuyerEmail: 'trisha.buyer@harvestlink.in',
    demandQty: 900,
    demandTarget: 82.0,
    acceptedPrice: 81.5,
    rejectedPrice: 68.0,
    openOfferPrice: 82.5,
    orderQty: 500,
    orderStatus: 'confirmed',
    paymentStatus: 'pending',
    deliveryStatus: 'assigned',
    vehicleNumber: 'MH11-3390',
    driverName: 'Prakash More',
    driverPhone: '+91-97640-22815',
    routeKm: 112.4,
    estCost: 1348.8,
    estMins: 135,
    gpsPoints: [
      { lat: 17.6805, lng: 74.0183, speed: 0, heading: 350, mins: 14 },
    ],
  },
  {
    name: 'Ananya Gokhale',
    email: 'ananya.farmer@harvestlink.in',
    password: 'Farmer@2026',
    lat: 18.1517,
    lng: 74.5768,
    organizationType: 'fpo',
    organizationName: 'Baramati Vegetable Collective',
    credentialId: 'MH/FPO/BRM-6208',
    verificationStatus: 'verified',
    crop: 'Brinjal',
    qty: 950,
    price: 29.0,
    grade: 'A',
    harvestDate: '2026-12-16',
    memberCount: 19,
    buyerEmail: 'priya.buyer@harvestlink.in',
    altBuyerEmail: 'jaya.buyer@harvestlink.in',
    demandQty: 1200,
    demandTarget: 30.0,
    acceptedPrice: 29.5,
    rejectedPrice: 23.0,
    openOfferPrice: 30.5,
    orderQty: 600,
    orderStatus: 'delivered',
    paymentStatus: 'paid',
    deliveryStatus: 'delivered',
    vehicleNumber: 'MH42-8114',
    driverName: 'Nitin Shinde',
    driverPhone: '+91-98504-91233',
    routeKm: 102.6,
    estCost: 1231.2,
    estMins: 125,
    gpsPoints: [
      { lat: 18.1517, lng: 74.5768, speed: 32, heading: 292, mins: 160 },
      { lat: 18.4857, lng: 73.8671, speed: 0, heading: 290, mins: 45 },
    ],
  },
  {
    name: 'Rohan Gaikwad',
    email: 'rohan.farmer@harvestlink.in',
    password: 'Farmer@2026',
    lat: 18.4088,
    lng: 76.5604,
    organizationType: 'fpo',
    organizationName: 'Manjara Grain Producers FPO',
    credentialId: 'MH/FPO/LTR-8872',
    verificationStatus: 'verified',
    crop: 'Maize',
    qty: 1900,
    price: 22.0,
    grade: 'B',
    harvestDate: '2026-12-12',
    memberCount: 28,
    buyerEmail: 'ajay.buyer@harvestlink.in',
    altBuyerEmail: 'jaya.buyer@harvestlink.in',
    demandQty: 2200,
    demandTarget: 23.0,
    acceptedPrice: 22.5,
    rejectedPrice: 18.0,
    openOfferPrice: 23.2,
    orderQty: 1400,
    orderStatus: 'in_transit',
    paymentStatus: 'paid',
    deliveryStatus: 'in_transit',
    vehicleNumber: 'MH24-1940',
    driverName: 'Amol Jadhav',
    driverPhone: '+91-98229-60441',
    routeKm: 234.0,
    estCost: 2808.0,
    estMins: 265,
    gpsPoints: [
      { lat: 18.4088, lng: 76.5604, speed: 24, heading: 320, mins: 70 },
      { lat: 19.1240, lng: 75.9410, speed: 56, heading: 322, mins: 6 },
    ],
  },
];

async function run() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const { rows: allBuyersAndOps } = await client.query(
      "SELECT id, email FROM users WHERE role IN ('buyer', 'logistics')"
    );
    const idByEmail = Object.fromEntries(allBuyersAndOps.map((r) => [r.email.toLowerCase(), Number(r.id)]));
    const ramId = idByEmail['ram.logistics@harvestlink.in'] || null;

    for (const item of NEW_FARMERS) {
      const email = item.email.toLowerCase();
      let { rows: existingUser } = await client.query('SELECT id FROM users WHERE LOWER(email) = $1', [email]);
      let farmerId;
      if (existingUser[0]) {
        farmerId = Number(existingUser[0].id);
      } else {
        const hash = await bcrypt.hash(item.password, SALT_ROUNDS);
        const { rows: created } = await client.query(
          `INSERT INTO users (name, role, email, password_hash, lat, lng, organization_type, organization_name, credential_id, verification_status, verified_at, verified_by)
           VALUES ($1, 'farmer', $2, $3, $4, $5, $6, $7, $8, $9, NOW(), $10)
           RETURNING id`,
          [item.name, email, hash, item.lat, item.lng, item.organizationType, item.organizationName, item.credentialId, item.verificationStatus, ramId]
        );
        farmerId = Number(created[0].id);
      }

      const { rows: existingListings } = await client.query(
        'SELECT id FROM produce_listings WHERE farmer_id = $1 AND crop = $2',
        [farmerId, item.crop]
      );
      if (existingListings.length > 0) {
        console.log(`Skipping ${item.name} (${item.crop}) — already seeded.`);
        continue;
      }

      const buyerId = idByEmail[item.buyerEmail];
      const altBuyerId = idByEmail[item.altBuyerEmail] || buyerId;

      const { rows: listingRows } = await client.query(
        `INSERT INTO produce_listings (farmer_id, crop, qty, price, status, grade, harvest_date, fpo_name, member_count, lat, lng, x, y)
         VALUES ($1, $2, $3, $4, 'matched', $5, $6, $7, $8, $9, $10, 50, 50)
         RETURNING id`,
        [farmerId, item.crop, item.qty, item.price, item.grade, item.harvestDate, item.organizationName, item.memberCount, item.lat, item.lng]
      );
      const listingId = Number(listingRows[0].id);

      const { rows: demandRows } = await client.query(
        `INSERT INTO demand_pool (buyer_id, crop, requested_qty, matched_qty, target_price, min_grade, max_distance_km, status, deadline)
         VALUES ($1, $2, $3, $4, $5, 'processing', 500, 'matching', '2026-12-25 18:00')
         RETURNING id`,
        [buyerId, item.crop, item.demandQty, item.orderQty, item.demandTarget]
      );
      const demandId = Number(demandRows[0].id);

      await client.query(
        `INSERT INTO demand_allocations (listing_id, demand_id, allocated_qty, status)
         VALUES ($1, $2, $3, 'allocated')`,
        [listingId, demandId, item.orderQty]
      );

      // Accepted, Rejected, Countered, and Proposed offers
      const { rows: accOffer } = await client.query(
        `INSERT INTO buyer_offers (demand_id, listing_id, buyer_id, farmer_id, quantity, unit_price, message, created_by_role, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'buyer', 'accepted') RETURNING id`,
        [demandId, listingId, buyerId, farmerId, item.orderQty, item.acceptedPrice, `${item.crop} Grade ${item.grade} batch accepted.`]
      );
      await client.query(
        `INSERT INTO buyer_offers (demand_id, listing_id, buyer_id, farmer_id, quantity, unit_price, message, created_by_role, status)
         VALUES
           ($1, $2, $3, $4, $5, $6, $7, 'buyer', 'rejected'),
           ($1, $2, $8, $4, $5, $9, $10, 'buyer', 'countered'),
           ($1, $2, $3, $4, $11, $12, $13, 'buyer', 'proposed')`,
        [
          demandId, listingId, altBuyerId, farmerId, 300, item.rejectedPrice, `Rejected: below ${item.crop} mandi floor rate.`,
          buyerId, Number((item.acceptedPrice - 1).toFixed(2)), `Countered to ₹${item.acceptedPrice}/kg FPO rate.`,
          Math.max(150, item.qty - item.orderQty), item.openOfferPrice, `Open offer for remaining ${item.crop} lot.`,
        ]
      );

      // Confirmed order + vehicle + GPS pings
      const { rows: ordRows } = await client.query(
        `INSERT INTO orders (offer_id, demand_id, listing_id, buyer_id, farmer_id, quantity, unit_price, total_amount, status, payment_status, delivery_status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
        [
          accOffer[0].id,
          demandId,
          listingId,
          buyerId,
          farmerId,
          item.orderQty,
          item.acceptedPrice,
          item.orderQty * item.acceptedPrice,
          item.orderStatus,
          item.paymentStatus,
          item.deliveryStatus,
        ]
      );
      const orderId = Number(ordRows[0].id);
      const latest = item.gpsPoints[item.gpsPoints.length - 1];
      const pingTime = (m) => new Date(Date.now() - m * 60_000).toISOString();

      const { rows: delRows } = await client.query(
        `INSERT INTO deliveries (
           order_id, assigned_by, vehicle_capacity, route_distance_km, estimated_cost, estimated_minutes, status,
           vehicle_number, driver_name, driver_phone, current_lat, current_lng, speed_kmph, heading_deg, telemetry_source, last_ping_at
         )
         VALUES ($1, $2, 2000, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'gps_hardware', $14)
         RETURNING id`,
        [
          orderId,
          ramId,
          item.routeKm,
          item.estCost,
          item.estMins,
          item.deliveryStatus,
          item.vehicleNumber,
          item.driverName,
          item.driverPhone,
          latest.lat,
          latest.lng,
          latest.speed,
          latest.heading,
          pingTime(latest.mins),
        ]
      );
      const deliveryId = Number(delRows[0].id);

      for (const pt of item.gpsPoints) {
        await client.query(
          `INSERT INTO delivery_gps_pings (delivery_id, order_id, lat, lng, speed_kmph, heading_deg, source, recorded_by, recorded_at)
           VALUES ($1, $2, $3, $4, $5, $6, 'gps_hardware', $7, $8)`,
          [deliveryId, orderId, pt.lat, pt.lng, pt.speed, pt.heading, ramId, pingTime(pt.mins)]
        );
      }

      // Price watchlist alert per new farmer
      await client.query(
        `INSERT INTO price_alerts (user_id, crop, target_price_per_kg, direction)
         VALUES ($1, $2, $3, 'above')`,
        [farmerId, item.crop, Number((item.price * 0.9).toFixed(1))]
      );

      console.log(`Seeded ${item.name} (${item.crop}) · Order #${orderId} · Vehicle ${item.vehicleNumber}`);
    }

    await client.query('COMMIT');
    console.log('4 new farmers and different crop lifecycles seeded cleanly.');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

run().catch((err) => {
  console.error('seed-four-more failed:', err);
  process.exitCode = 1;
});
