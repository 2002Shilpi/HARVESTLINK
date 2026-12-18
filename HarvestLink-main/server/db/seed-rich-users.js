/**
 * seed-rich-users.js
 * Inserts 5 verified/pending Farmers, 5 Buyers, and 5 Logistics coordinators
 * (covering all named users plus realistic Maharashtra agri-hub entities)
 * along with realistic AGMARKNET-aligned listings, buyer demand, allocations,
 * offers, confirmed orders, deliveries, and grievance disputes.
 *
 * Safe to re-run (checks by lowercase email before inserting users).
 */
import 'dotenv/config';
import bcrypt from 'bcryptjs';
import pool from './database.js';

const SALT_ROUNDS = 10;

const FARMER_USERS = [
  {
    name: 'Shilpi Kumari',
    role: 'farmer',
    email: 'shilpi.farmer@harvestlink.in',
    password: 'Farmer@2026',
    lat: 20.0110,
    lng: 73.7903,
    organizationType: 'fpo',
    organizationName: 'Sahyadri Onion Growers FPO',
    credentialId: 'MH/FPO/NSK-1042',
    verificationStatus: 'verified',
  },
  {
    name: 'Satyam Shinde',
    role: 'farmer',
    email: 'satyam.farmer@harvestlink.in',
    password: 'Farmer@2026',
    lat: 18.7655,
    lng: 73.8661,
    organizationType: 'individual',
    organizationName: null,
    credentialId: 'MH/KISAN/PUN-2184',
    verificationStatus: 'verified',
  },
  {
    name: 'Adarsh Jadhav',
    role: 'farmer',
    email: 'adarsh.farmer@harvestlink.in',
    password: 'Farmer@2026',
    lat: 19.0845,
    lng: 74.7419,
    organizationType: 'fpo',
    organizationName: 'Godavari Pulse & Grain FPO',
    credentialId: 'MH/FPO/AHM-3309',
    verificationStatus: 'verified',
  },
  {
    name: 'Shivam Deshmukh',
    role: 'farmer',
    email: 'shivam.farmer@harvestlink.in',
    password: 'Farmer@2026',
    lat: 17.6799,
    lng: 75.9275,
    organizationType: 'individual',
    organizationName: null,
    credentialId: 'MH/KISAN/SOL-4417',
    verificationStatus: 'pending',
  },
  {
    name: 'Raj Bhosale',
    role: 'farmer',
    email: 'raj.farmer@harvestlink.in',
    password: 'Farmer@2026',
    lat: 16.6945,
    lng: 74.2721,
    organizationType: 'fpo',
    organizationName: 'Panchganga Fresh Producers FPO',
    credentialId: 'MH/FPO/KOP-5521',
    verificationStatus: 'verified',
  },
];

const BUYER_USERS = [
  {
    name: 'Shikha Agrawal',
    role: 'buyer',
    email: 'shikha.buyer@harvestlink.in',
    password: 'Buyer@2026',
    lat: 19.0758,
    lng: 73.0074,
    organizationType: 'institutional_buyer',
    organizationName: 'Deccan Agri Trade House',
    credentialId: 'APMC/MUM/TR-8812',
    verificationStatus: 'verified',
  },
  {
    name: 'Priya Kulkarni',
    role: 'buyer',
    email: 'priya.buyer@harvestlink.in',
    password: 'Buyer@2026',
    lat: 18.4857,
    lng: 73.8671,
    organizationType: 'processor',
    organizationName: 'Western Ghats Food Processing Pvt Ltd',
    credentialId: 'FSSAI/MH/PROC-7721',
    verificationStatus: 'verified',
  },
  {
    name: 'Jaya Nair',
    role: 'buyer',
    email: 'jaya.buyer@harvestlink.in',
    password: 'Buyer@2026',
    lat: 21.1458,
    lng: 79.0882,
    organizationType: 'mandi_trader',
    organizationName: 'Vidarbha Agro Exports',
    credentialId: 'APMC/NGP/LIC-6410',
    verificationStatus: 'verified',
  },
  {
    name: 'Ajay Tiwari',
    role: 'buyer',
    email: 'ajay.buyer@harvestlink.in',
    password: 'Buyer@2026',
    lat: 19.9038,
    lng: 75.3641,
    organizationType: 'processor',
    organizationName: 'Marathwada Cold Chain & Mills',
    credentialId: 'GSTIN/27AABCM9124K1Z',
    verificationStatus: 'pending',
  },
  {
    name: 'Trisha Verma',
    role: 'buyer',
    email: 'trisha.buyer@harvestlink.in',
    password: 'Buyer@2026',
    lat: 16.8539,
    lng: 74.5860,
    organizationType: 'institutional_buyer',
    organizationName: 'Krishna Valley Retail Procurement',
    credentialId: 'APMC/SGL/TR-9034',
    verificationStatus: 'verified',
  },
];

const LOGISTICS_USERS = [
  {
    name: 'Ram Suryavanshi',
    role: 'logistics',
    email: 'ram.logistics@harvestlink.in',
    password: 'Logistics@2026',
    lat: 18.4857,
    lng: 73.8671,
    organizationType: 'institutional_buyer',
    organizationName: 'HarvestLink Pune Corridor Dispatch',
    credentialId: 'MH/LOG/ADM-01',
    verificationStatus: 'verified',
  },
  {
    name: 'Gopal Chavan',
    role: 'logistics',
    email: 'gopal.logistics@harvestlink.in',
    password: 'Logistics@2026',
    lat: 19.9975,
    lng: 73.7898,
    organizationType: 'institutional_buyer',
    organizationName: 'HarvestLink Nashik Corridor Dispatch',
    credentialId: 'MH/LOG/ADM-02',
    verificationStatus: 'verified',
  },
  {
    name: 'Vikram Pawar',
    role: 'logistics',
    email: 'vikram.logistics@harvestlink.in',
    password: 'Logistics@2026',
    lat: 19.0758,
    lng: 73.0074,
    organizationType: 'institutional_buyer',
    organizationName: 'HarvestLink Konkan Fleet Control',
    credentialId: 'MH/LOG/ADM-03',
    verificationStatus: 'verified',
  },
  {
    name: 'Sneha Joshi',
    role: 'logistics',
    email: 'sneha.logistics@harvestlink.in',
    password: 'Logistics@2026',
    lat: 21.1621,
    lng: 79.1464,
    organizationType: 'institutional_buyer',
    organizationName: 'HarvestLink Vidarbha Logistics',
    credentialId: 'MH/LOG/ADM-04',
    verificationStatus: 'verified',
  },
  {
    name: 'Manoj Kadam',
    role: 'logistics',
    email: 'manoj.logistics@harvestlink.in',
    password: 'Logistics@2026',
    lat: 17.6799,
    lng: 75.9275,
    organizationType: 'institutional_buyer',
    organizationName: 'HarvestLink Solapur Dispatch',
    credentialId: 'MH/LOG/ADM-05',
    verificationStatus: 'verified',
  },
];

const ALL_NEW_USERS = [...FARMER_USERS, ...BUYER_USERS, ...LOGISTICS_USERS];

async function upsertUsersAndSeedMarketplace() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const userIdsByEmail = {};
    // Ensure logistics admins exist first so we can attribute verified_by cleanly
    for (const u of [...LOGISTICS_USERS, ...FARMER_USERS, ...BUYER_USERS]) {
      const email = u.email.toLowerCase();
      const { rows: existing } = await client.query('SELECT id FROM users WHERE email = $1 LIMIT 1', [email]);
      if (existing[0]) {
        userIdsByEmail[email] = existing[0].id;
        continue;
      }
      const hash = await bcrypt.hash(u.password, SALT_ROUNDS);
      const verifierId = u.verificationStatus === 'verified'
        ? (userIdsByEmail['ram.logistics@harvestlink.in'] ?? null)
        : null;
      const verifiedAt = u.verificationStatus === 'verified' ? new Date().toISOString() : null;
      const { rows } = await client.query(
        `INSERT INTO users (
           name, role, email, password_hash, lat, lng,
           organization_type, organization_name, credential_id,
           verification_status, verified_at, verified_by
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         RETURNING id`,
        [
          u.name,
          u.role,
          email,
          hash,
          u.lat,
          u.lng,
          u.organizationType,
          u.organizationName,
          u.credentialId,
          u.verificationStatus,
          verifiedAt,
          verifierId,
        ]
      );
      userIdsByEmail[email] = rows[0].id;
    }

    // Seed produce listings only if Shilpi has no listings yet (idempotent)
    const shilpiId = userIdsByEmail['shilpi.farmer@harvestlink.in'];
    const { rows: existingShilpiListings } = await client.query(
      'SELECT COUNT(*)::int AS c FROM produce_listings WHERE farmer_id = $1',
      [shilpiId]
    );

    if (existingShilpiListings[0].c === 0) {
      const listingSpecs = [
        { email: 'shilpi.farmer@harvestlink.in', crop: 'Onion',        qty: 1200, price: 34.50, status: 'matched',   grade: 'A', harvestDate: '2026-12-14', fpoName: 'Sahyadri Onion Growers FPO',     memberCount: 24, lat: 20.0110, lng: 73.7903, x: 42, y: 38 },
        { email: 'satyam.farmer@harvestlink.in', crop: 'Potato',       qty: 900,  price: 15.50, status: 'assigned',  grade: 'A', harvestDate: '2026-12-13', fpoName: null,                             memberCount: null, lat: 18.7655, lng: 73.8661, x: 58, y: 64 },
        { email: 'satyam.farmer@harvestlink.in', crop: 'Tomato',       qty: 650,  price: 22.00, status: 'listed',    grade: 'B', harvestDate: '2026-12-16', fpoName: null,                             memberCount: null, lat: 18.7655, lng: 73.8661, x: 60, y: 66 },
        { email: 'adarsh.farmer@harvestlink.in', crop: 'Wheat',        qty: 1500, price: 27.50, status: 'matched',   grade: 'A', harvestDate: '2026-12-11', fpoName: 'Godavari Pulse & Grain FPO',     memberCount: 18, lat: 19.0845, lng: 74.7419, x: 78, y: 54 },
        { email: 'adarsh.farmer@harvestlink.in', crop: 'Soyabean',     qty: 1100, price: 71.00, status: 'listed',    grade: 'A', harvestDate: '2026-12-12', fpoName: 'Godavari Pulse & Grain FPO',     memberCount: 15, lat: 19.0845, lng: 74.7419, x: 79, y: 56 },
        { email: 'shivam.farmer@harvestlink.in', crop: 'Green Chilli', qty: 400,  price: 42.50, status: 'listed',    grade: 'B', harvestDate: '2026-12-15', fpoName: null,                             memberCount: null, lat: 17.6799, lng: 75.9275, x: 84, y: 82 },
        { email: 'raj.farmer@harvestlink.in',    crop: 'Tomato',       qty: 800,  price: 21.50, status: 'fulfilled', grade: 'A', harvestDate: '2026-12-10', fpoName: 'Panchganga Fresh Producers FPO', memberCount: 14, lat: 16.6945, lng: 74.2721, x: 52, y: 92 },
      ];

      const listingIds = {};
      for (const item of listingSpecs) {
        const key = `${item.email}:${item.crop}`;
        const { rows } = await client.query(
          `INSERT INTO produce_listings (farmer_id, crop, qty, price, status, grade, harvest_date, fpo_name, member_count, lat, lng, x, y)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
           RETURNING id`,
          [
            userIdsByEmail[item.email],
            item.crop,
            item.qty,
            item.price,
            item.status,
            item.grade,
            item.harvestDate,
            item.fpoName,
            item.memberCount,
            item.lat,
            item.lng,
            item.x,
            item.y,
          ]
        );
        listingIds[key] = rows[0].id;
      }

      const demandSpecs = [
        { email: 'shikha.buyer@harvestlink.in', crop: 'Onion',    requestedQty: 2000, matchedQty: 1200, targetPrice: 35.00, minGrade: 'A', maxDistanceKm: 250, status: 'matching',  deadline: '2026-12-20 18:00' },
        { email: 'priya.buyer@harvestlink.in',  crop: 'Potato',   requestedQty: 1500, matchedQty: 900,  targetPrice: 16.00, minGrade: 'B', maxDistanceKm: 120, status: 'matching',  deadline: '2026-12-21 10:00' },
        { email: 'jaya.buyer@harvestlink.in',   crop: 'Soyabean', requestedQty: 2500, matchedQty: 0,    targetPrice: 72.00, minGrade: 'A', maxDistanceKm: 600, status: 'open',      deadline: '2026-12-23 17:00' },
        { email: 'ajay.buyer@harvestlink.in',   crop: 'Wheat',    requestedQty: 3000, matchedQty: 1500, targetPrice: 28.00, minGrade: 'B', maxDistanceKm: 180, status: 'matching',  deadline: '2026-12-22 14:00' },
        { email: 'trisha.buyer@harvestlink.in', crop: 'Tomato',   requestedQty: 800,  matchedQty: 800,  targetPrice: 22.00, minGrade: 'A', maxDistanceKm: 150, status: 'fulfilled', deadline: '2026-12-16 12:00' },
      ];

      const demandIds = {};
      for (const d of demandSpecs) {
        const key = `${d.email}:${d.crop}`;
        const { rows } = await client.query(
          `INSERT INTO demand_pool (buyer_id, crop, requested_qty, matched_qty, target_price, min_grade, max_distance_km, status, deadline)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           RETURNING id`,
          [userIdsByEmail[d.email], d.crop, d.requestedQty, d.matchedQty, d.targetPrice, d.minGrade, d.maxDistanceKm, d.status, d.deadline]
        );
        demandIds[key] = rows[0].id;
      }

      // Allocations matching the above
      const allocations = [
        { listingKey: 'shilpi.farmer@harvestlink.in:Onion',  demandKey: 'shikha.buyer@harvestlink.in:Onion',  qty: 1200, status: 'allocated' },
        { listingKey: 'satyam.farmer@harvestlink.in:Potato', demandKey: 'priya.buyer@harvestlink.in:Potato',  qty: 900,  status: 'allocated' },
        { listingKey: 'adarsh.farmer@harvestlink.in:Wheat',  demandKey: 'ajay.buyer@harvestlink.in:Wheat',    qty: 1500, status: 'allocated' },
        { listingKey: 'raj.farmer@harvestlink.in:Tomato',    demandKey: 'trisha.buyer@harvestlink.in:Tomato', qty: 800,  status: 'fulfilled' },
      ];
      for (const a of allocations) {
        await client.query(
          `INSERT INTO demand_allocations (listing_id, demand_id, allocated_qty, status)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (listing_id, demand_id) DO NOTHING`,
          [listingIds[a.listingKey], demandIds[a.demandKey], a.qty, a.status]
        );
      }

      // Offers: 3 accepted (-> orders) + 2 open proposed offers
      const offer1 = await client.query(
        `INSERT INTO buyer_offers (demand_id, listing_id, buyer_id, farmer_id, quantity, unit_price, message, created_by_role, status)
         VALUES ($1, $2, $3, $4, 800, 22.00, 'Grade A Kolhapur crate delivery accepted.', 'buyer', 'accepted') RETURNING id`,
        [
          demandIds['trisha.buyer@harvestlink.in:Tomato'],
          listingIds['raj.farmer@harvestlink.in:Tomato'],
          userIdsByEmail['trisha.buyer@harvestlink.in'],
          userIdsByEmail['raj.farmer@harvestlink.in'],
        ]
      );
      const offer2 = await client.query(
        `INSERT INTO buyer_offers (demand_id, listing_id, buyer_id, farmer_id, quantity, unit_price, message, created_by_role, status)
         VALUES ($1, $2, $3, $4, 900, 15.80, 'Chakan processing potato batch confirmed.', 'buyer', 'accepted') RETURNING id`,
        [
          demandIds['priya.buyer@harvestlink.in:Potato'],
          listingIds['satyam.farmer@harvestlink.in:Potato'],
          userIdsByEmail['priya.buyer@harvestlink.in'],
          userIdsByEmail['satyam.farmer@harvestlink.in'],
        ]
      );
      const offer3 = await client.query(
        `INSERT INTO buyer_offers (demand_id, listing_id, buyer_id, farmer_id, quantity, unit_price, message, created_by_role, status)
         VALUES ($1, $2, $3, $4, 1200, 35.00, 'Nashik red onion lot for Vashi dispatch.', 'buyer', 'accepted') RETURNING id`,
        [
          demandIds['shikha.buyer@harvestlink.in:Onion'],
          listingIds['shilpi.farmer@harvestlink.in:Onion'],
          userIdsByEmail['shikha.buyer@harvestlink.in'],
          userIdsByEmail['shilpi.farmer@harvestlink.in'],
        ]
      );
      // Open, countered & rejected offers ready for farmer/buyer action & deal history
      const adarshAcceptedOffer = await client.query(
        `INSERT INTO buyer_offers (demand_id, listing_id, buyer_id, farmer_id, quantity, unit_price, message, created_by_role, status)
         VALUES ($1, $2, $3, $4, 1500, 28.00, 'Ahilyanagar Grade-A wheat batch confirmed.', 'buyer', 'accepted') RETURNING id`,
        [
          demandIds['ajay.buyer@harvestlink.in:Wheat'],
          listingIds['adarsh.farmer@harvestlink.in:Wheat'],
          userIdsByEmail['ajay.buyer@harvestlink.in'],
          userIdsByEmail['adarsh.farmer@harvestlink.in'],
        ]
      );
      await client.query(
        `INSERT INTO buyer_offers (demand_id, listing_id, buyer_id, farmer_id, quantity, unit_price, message, created_by_role, status)
         VALUES
           ($1, $2, $3, $4, 1100, 71.50, 'Ready for pickup from Ahilyanagar FPO godown.', 'buyer', 'proposed'),
           ($1, $2, $3, $4, 600,  63.00, 'Rejected: below Godavari FPO Grade-A floor price.', 'buyer', 'rejected'),
           ($5, $6, $7, $8, 650,  22.50, 'Immediate Chakan loading tomorrow morning.', 'buyer', 'proposed'),
           ($5, $6, $9, $8, 300,  17.50, 'Rejected: Chakan mandi rate higher.', 'buyer', 'rejected'),
           ($10, $11, $9, $12, 400, 29.00, 'Rejected: below Nashik Grade-A modal price.', 'buyer', 'rejected'),
           ($10, $11, $13, $12, 500, 34.00, 'Countered with Sahyadri FPO final lot rate.', 'buyer', 'countered')`,
        [
          demandIds['jaya.buyer@harvestlink.in:Soyabean'],
          listingIds['adarsh.farmer@harvestlink.in:Soyabean'],
          userIdsByEmail['jaya.buyer@harvestlink.in'],
          userIdsByEmail['adarsh.farmer@harvestlink.in'],
          demandIds['trisha.buyer@harvestlink.in:Tomato'],
          listingIds['satyam.farmer@harvestlink.in:Tomato'],
          userIdsByEmail['trisha.buyer@harvestlink.in'],
          userIdsByEmail['satyam.farmer@harvestlink.in'],
          userIdsByEmail['ajay.buyer@harvestlink.in'],
          demandIds['shikha.buyer@harvestlink.in:Onion'],
          listingIds['shilpi.farmer@harvestlink.in:Onion'],
          userIdsByEmail['shilpi.farmer@harvestlink.in'],
          userIdsByEmail['shikha.buyer@harvestlink.in'],
        ]
      );

      // Orders
      const order1 = await client.query(
        `INSERT INTO orders (offer_id, demand_id, listing_id, buyer_id, farmer_id, quantity, unit_price, total_amount, status, payment_status, delivery_status)
         VALUES ($1, $2, $3, $4, $5, 800, 22.00, 17600, 'delivered', 'paid', 'delivered') RETURNING id`,
        [
          offer1.rows[0].id,
          demandIds['trisha.buyer@harvestlink.in:Tomato'],
          listingIds['raj.farmer@harvestlink.in:Tomato'],
          userIdsByEmail['trisha.buyer@harvestlink.in'],
          userIdsByEmail['raj.farmer@harvestlink.in'],
        ]
      );
      const order2 = await client.query(
        `INSERT INTO orders (offer_id, demand_id, listing_id, buyer_id, farmer_id, quantity, unit_price, total_amount, status, payment_status, delivery_status)
         VALUES ($1, $2, $3, $4, $5, 900, 15.80, 14220, 'in_transit', 'paid', 'in_transit') RETURNING id`,
        [
          offer2.rows[0].id,
          demandIds['priya.buyer@harvestlink.in:Potato'],
          listingIds['satyam.farmer@harvestlink.in:Potato'],
          userIdsByEmail['priya.buyer@harvestlink.in'],
          userIdsByEmail['satyam.farmer@harvestlink.in'],
        ]
      );
      const order3 = await client.query(
        `INSERT INTO orders (offer_id, demand_id, listing_id, buyer_id, farmer_id, quantity, unit_price, total_amount, status, payment_status, delivery_status)
         VALUES ($1, $2, $3, $4, $5, 1200, 35.00, 42000, 'confirmed', 'pending', 'assigned') RETURNING id`,
        [
          offer3.rows[0].id,
          demandIds['shikha.buyer@harvestlink.in:Onion'],
          listingIds['shilpi.farmer@harvestlink.in:Onion'],
          userIdsByEmail['shikha.buyer@harvestlink.in'],
          userIdsByEmail['shilpi.farmer@harvestlink.in'],
        ]
      );
      const order4Adarsh = await client.query(
        `INSERT INTO orders (offer_id, demand_id, listing_id, buyer_id, farmer_id, quantity, unit_price, total_amount, status, payment_status, delivery_status)
         VALUES ($1, $2, $3, $4, $5, 1500, 28.00, 42000, 'in_transit', 'paid', 'in_transit') RETURNING id`,
        [
          adarshAcceptedOffer.rows[0].id,
          demandIds['ajay.buyer@harvestlink.in:Wheat'],
          listingIds['adarsh.farmer@harvestlink.in:Wheat'],
          userIdsByEmail['ajay.buyer@harvestlink.in'],
          userIdsByEmail['adarsh.farmer@harvestlink.in'],
        ]
      );

      // Deliveries with real vehicle assignments & GPS positions along Maharashtra corridors
      const ramId = userIdsByEmail['ram.logistics@harvestlink.in'];
      const gopalId = userIdsByEmail['gopal.logistics@harvestlink.in'];
      const now = Date.now();
      const minsAgo = (m) => new Date(now - m * 60_000).toISOString();

      const { rows: deliveryRows } = await client.query(
        `INSERT INTO deliveries (
           order_id, assigned_by, vehicle_capacity, route_distance_km, estimated_cost, estimated_minutes, status,
           vehicle_number, driver_name, driver_phone, current_lat, current_lng, speed_kmph, heading_deg, telemetry_source, last_ping_at
         )
         VALUES
           ($1,  $5, 2000, 38.4, 460.80, 48, 'delivered',   'MH09-4418', 'Ramesh Shinde',  '+91-98230-11408', 16.8539, 74.5860, 0.0,  72,  'gps_hardware', $7),
           ($2,  $5, 2000, 34.2, 410.40, 52, 'in_transit',  'MH12-8924', 'Mahesh Kadam',   '+91-98224-55219', 18.6380, 73.8540, 46.5, 182, 'gps_hardware', $8),
           ($3,  $6, 2000, 168.5, 2022.00, 195, 'assigned', 'MH15-3107', 'Suresh Pawar',   '+91-98501-77832', 20.0110, 73.7903, 0.0,  218, 'gps_hardware', $9),
           ($4,  $6, 2000, 118.2, 1418.40, 145, 'in_transit', 'MH16-7742', 'Ganesh Bhosale', '+91-98225-66310', 19.5140, 75.0420, 52.0, 38, 'gps_hardware', $10)
         RETURNING id, order_id`,
        [order1.rows[0].id, order2.rows[0].id, order3.rows[0].id, order4Adarsh.rows[0].id, ramId, gopalId, minsAgo(180), minsAgo(2), minsAgo(12), minsAgo(4)]
      );
      const delByOrder = Object.fromEntries(deliveryRows.map((d) => [d.order_id, d.id]));

      // Seed realistic route GPS ping breadcrumbs
      await client.query(
        `INSERT INTO delivery_gps_pings (delivery_id, order_id, lat, lng, speed_kmph, heading_deg, source, recorded_by, recorded_at)
         VALUES
           ($1,  $5, 16.6945, 74.2721, 18.0, 68,  'gps_hardware', $9, $11),
           ($1,  $5, 16.7685, 74.4210, 44.0, 70,  'gps_hardware', $9, $12),
           ($1,  $5, 16.8539, 74.5860, 0.0,  72,  'gps_hardware', $9, $13),
           ($2,  $6, 18.7655, 73.8661, 22.0, 178, 'gps_hardware', $9, $14),
           ($2,  $6, 18.6980, 73.8595, 48.2, 180, 'gps_hardware', $9, $15),
           ($2,  $6, 18.6380, 73.8540, 46.5, 182, 'gps_hardware', $9, $16),
           ($3,  $7, 20.0110, 73.7903, 0.0,  218, 'gps_hardware', $10, $17),
           ($4,  $8, 19.0845, 74.7419, 28.0, 34,  'gps_hardware', $10, $18),
           ($4,  $8, 19.5140, 75.0420, 52.0, 38,  'gps_hardware', $10, $19)`,
        [
          delByOrder[order1.rows[0].id],
          delByOrder[order2.rows[0].id],
          delByOrder[order3.rows[0].id],
          delByOrder[order4Adarsh.rows[0].id],
          order1.rows[0].id,
          order2.rows[0].id,
          order3.rows[0].id,
          order4Adarsh.rows[0].id,
          ramId,
          gopalId,
          minsAgo(240),
          minsAgo(210),
          minsAgo(180),
          minsAgo(24),
          minsAgo(12),
          minsAgo(2),
          minsAgo(12),
          minsAgo(35),
          minsAgo(4),
        ]
      );
          order2.rows[0].id,
          order3.rows[0].id,
          ramId,
          gopalId,
          minsAgo(240),
          minsAgo(210),
          minsAgo(180),
          minsAgo(24),
          minsAgo(12),
          minsAgo(2),
          minsAgo(12),
        ]
      );

      // Order Disputes
      await client.query(
        `INSERT INTO order_disputes (order_id, raised_by, raised_by_role, category, description, status)
         VALUES ($1, $2, 'buyer', 'quality_mismatch', '2 crates out of 45 showed minor cold-bruising on arrival inspection.', 'open')`,
        [order2.rows[0].id, userIdsByEmail['priya.buyer@harvestlink.in']]
      );
      await client.query(
        `INSERT INTO order_disputes (order_id, raised_by, raised_by_role, category, description, status, resolution_notes, resolved_by)
         VALUES ($1, $2, 'farmer', 'payment_delay', 'Settlement UTR delayed by 12 hours after Sangli gate receipt.', 'resolved', 'Verified buyer RTGS settlement UTR and marked payment paid.', $3)`,
        [order1.rows[0].id, userIdsByEmail['raj.farmer@harvestlink.in'], ramId]
      );
    }

    await client.query('COMMIT');
    console.log('Rich users & marketplace data seeded successfully for', ALL_NEW_USERS.length, 'users.');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

upsertUsersAndSeedMarketplace().catch((error) => {
  console.error('Seed rich users failed:', error);
  process.exitCode = 1;
});
