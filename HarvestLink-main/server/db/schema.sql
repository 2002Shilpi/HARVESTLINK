-- HarvestLink PostgreSQL schema

CREATE TABLE IF NOT EXISTS users (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('farmer', 'buyer', 'logistics')),
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  organization_type TEXT NOT NULL DEFAULT 'individual' CHECK (organization_type IN ('individual', 'fpo', 'processor', 'institutional_buyer', 'mandi_trader')),
  organization_name TEXT,
  credential_id TEXT,
  verification_status TEXT NOT NULL DEFAULT 'unverified' CHECK (verification_status IN ('unverified', 'pending', 'verified', 'rejected')),
  verified_at TIMESTAMPTZ,
  verified_by BIGINT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS produce_listings (
  id BIGSERIAL PRIMARY KEY,
  farmer_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  crop TEXT NOT NULL,
  qty NUMERIC NOT NULL CHECK (qty > 0),
  price NUMERIC NOT NULL CHECK (price > 0),
  status TEXT NOT NULL DEFAULT 'listed' CHECK (status IN ('listed', 'matched', 'assigned', 'fulfilled')),
  grade TEXT NOT NULL DEFAULT 'B' CHECK (grade IN ('A', 'B', 'processing')),
  harvest_date DATE,
  fpo_name TEXT,
  member_count INTEGER CHECK (member_count IS NULL OR member_count > 0),
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  x DOUBLE PRECISION,
  y DOUBLE PRECISION,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS demand_pool (
  id BIGSERIAL PRIMARY KEY,
  buyer_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  crop TEXT NOT NULL,
  requested_qty NUMERIC NOT NULL CHECK (requested_qty > 0),
  matched_qty NUMERIC NOT NULL DEFAULT 0 CHECK (matched_qty >= 0),
  target_price NUMERIC NOT NULL CHECK (target_price > 0),
  min_grade TEXT NOT NULL DEFAULT 'processing' CHECK (min_grade IN ('A', 'B', 'processing')),
  max_distance_km NUMERIC CHECK (max_distance_km IS NULL OR max_distance_km > 0),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'matching', 'ready', 'fulfilled')),
  deadline TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS demand_allocations (
  id BIGSERIAL PRIMARY KEY,
  listing_id BIGINT NOT NULL REFERENCES produce_listings(id) ON DELETE CASCADE,
  demand_id BIGINT NOT NULL REFERENCES demand_pool(id) ON DELETE CASCADE,
  allocated_qty NUMERIC NOT NULL CHECK (allocated_qty > 0),
  status TEXT NOT NULL DEFAULT 'allocated' CHECK (status IN ('allocated', 'cancelled', 'fulfilled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (listing_id, demand_id)
);

CREATE TABLE IF NOT EXISTS crop_matching_locks (
  crop_key TEXT PRIMARY KEY
);

CREATE TABLE IF NOT EXISTS markets (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  district TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'Maharashtra',
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  coordinate_status TEXT NOT NULL DEFAULT 'unverified',
  coordinate_verified_address TEXT,
  coordinate_source TEXT,
  coordinate_source_url TEXT,
  coordinate_verified_at TIMESTAMPTZ,
  coordinate_verified_by TEXT,
  CHECK (
    coordinate_status IN ('unverified', 'verified', 'needs_review')
    AND ((lat IS NULL AND lng IS NULL) OR (lat BETWEEN -90 AND 90 AND lng BETWEEN -180 AND 180))
    AND (
      coordinate_status != 'verified'
      OR (
        lat IS NOT NULL AND lng IS NOT NULL
        AND coordinate_source IS NOT NULL
        AND coordinate_source_url LIKE 'https://%'
        AND coordinate_verified_address IS NOT NULL
        AND coordinate_verified_at IS NOT NULL
        AND coordinate_verified_by IS NOT NULL
      )
    )
  )
);

CREATE TABLE IF NOT EXISTS phase2_legacy_market_targets (
  market_id BIGINT PRIMARY KEY REFERENCES markets(id),
  identified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  identification_source TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mandi_price_imports (
  id BIGSERIAL PRIMARY KEY,
  file_name TEXT NOT NULL,
  source TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'completed', 'partial', 'failed')),
  input_rows INTEGER NOT NULL DEFAULT 0 CHECK (input_rows >= 0),
  rows_processed INTEGER NOT NULL DEFAULT 0 CHECK (rows_processed >= 0),
  duplicate_rows_skipped INTEGER NOT NULL DEFAULT 0 CHECK (duplicate_rows_skipped >= 0),
  invalid_rows INTEGER NOT NULL DEFAULT 0 CHECK (invalid_rows >= 0),
  date_from DATE,
  date_to DATE,
  error_message TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS mandi_prices (
  id BIGSERIAL PRIMARY KEY,
  market_id BIGINT NOT NULL REFERENCES markets(id) ON DELETE CASCADE,
  crop TEXT NOT NULL,
  variety TEXT NOT NULL DEFAULT 'General',
  grade TEXT NOT NULL DEFAULT 'General',
  recorded_on DATE NOT NULL,
  min_price NUMERIC NOT NULL CHECK (min_price >= 0),
  max_price NUMERIC NOT NULL CHECK (max_price >= min_price),
  modal_price NUMERIC NOT NULL CHECK (modal_price >= min_price AND modal_price <= max_price),
  source TEXT NOT NULL,
  price_unit TEXT NOT NULL DEFAULT 'INR/kg',
  arrival_tonnes NUMERIC CHECK (arrival_tonnes IS NULL OR arrival_tonnes >= 0),
  is_sample BOOLEAN NOT NULL DEFAULT FALSE,
  import_batch_id BIGINT REFERENCES mandi_price_imports(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS buyer_offers (
  id BIGSERIAL PRIMARY KEY,
  demand_id BIGINT NOT NULL REFERENCES demand_pool(id) ON DELETE CASCADE,
  listing_id BIGINT NOT NULL REFERENCES produce_listings(id) ON DELETE CASCADE,
  buyer_id BIGINT NOT NULL REFERENCES users(id),
  farmer_id BIGINT NOT NULL REFERENCES users(id),
  quantity NUMERIC NOT NULL CHECK (quantity > 0),
  unit_price NUMERIC NOT NULL CHECK (unit_price > 0),
  message TEXT,
  created_by_role TEXT NOT NULL CHECK (created_by_role IN ('buyer', 'farmer')),
  status TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'countered', 'accepted', 'rejected', 'withdrawn')),
  parent_offer_id BIGINT REFERENCES buyer_offers(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS orders (
  id BIGSERIAL PRIMARY KEY,
  offer_id BIGINT NOT NULL UNIQUE REFERENCES buyer_offers(id),
  demand_id BIGINT NOT NULL REFERENCES demand_pool(id),
  listing_id BIGINT NOT NULL REFERENCES produce_listings(id),
  buyer_id BIGINT NOT NULL REFERENCES users(id),
  farmer_id BIGINT NOT NULL REFERENCES users(id),
  quantity NUMERIC NOT NULL CHECK (quantity > 0),
  unit_price NUMERIC NOT NULL CHECK (unit_price > 0),
  total_amount NUMERIC NOT NULL CHECK (total_amount > 0),
  status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'in_transit', 'delivered', 'cancelled')),
  payment_status TEXT NOT NULL DEFAULT 'pending' CHECK (payment_status IN ('pending', 'paid', 'failed', 'refunded')),
  delivery_status TEXT NOT NULL DEFAULT 'pending' CHECK (delivery_status IN ('pending', 'assigned', 'picked_up', 'in_transit', 'delivered', 'failed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS deliveries (
  id BIGSERIAL PRIMARY KEY,
  order_id BIGINT NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
  assigned_by BIGINT REFERENCES users(id),
  vehicle_capacity NUMERIC NOT NULL CHECK (vehicle_capacity > 0),
  vehicle_number TEXT,
  driver_name TEXT,
  driver_phone TEXT,
  current_lat DOUBLE PRECISION CHECK (current_lat IS NULL OR current_lat BETWEEN -90 AND 90),
  current_lng DOUBLE PRECISION CHECK (current_lng IS NULL OR current_lng BETWEEN -180 AND 180),
  speed_kmph NUMERIC CHECK (speed_kmph IS NULL OR speed_kmph >= 0),
  heading_deg NUMERIC CHECK (heading_deg IS NULL OR (heading_deg >= 0 AND heading_deg <= 360)),
  telemetry_source TEXT NOT NULL DEFAULT 'manual' CHECK (telemetry_source IN ('manual', 'gps_browser', 'gps_webhook', 'gps_hardware')),
  last_ping_at TIMESTAMPTZ,
  route_distance_km NUMERIC,
  estimated_cost NUMERIC,
  estimated_minutes INTEGER,
  status TEXT NOT NULL DEFAULT 'assigned' CHECK (status IN ('assigned', 'picked_up', 'in_transit', 'delivered', 'failed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS delivery_gps_pings (
  id BIGSERIAL PRIMARY KEY,
  delivery_id BIGINT NOT NULL REFERENCES deliveries(id) ON DELETE CASCADE,
  order_id BIGINT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  lat DOUBLE PRECISION NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng DOUBLE PRECISION NOT NULL CHECK (lng BETWEEN -180 AND 180),
  speed_kmph NUMERIC CHECK (speed_kmph IS NULL OR speed_kmph >= 0),
  heading_deg NUMERIC CHECK (heading_deg IS NULL OR (heading_deg >= 0 AND heading_deg <= 360)),
  source TEXT NOT NULL DEFAULT 'gps_browser' CHECK (source IN ('manual', 'gps_browser', 'gps_webhook', 'gps_hardware')),
  recorded_by BIGINT REFERENCES users(id),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS storage_facilities (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  facility_type TEXT NOT NULL CHECK (facility_type IN ('cold_storage', 'warehouse', 'packhouse', 'fpo_godown')),
  district TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'Maharashtra',
  address TEXT,
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  capacity_tonnes NUMERIC CHECK (capacity_tonnes IS NULL OR capacity_tonnes > 0),
  cost_per_quintal_per_month NUMERIC NOT NULL CHECK (cost_per_quintal_per_month >= 0),
  source TEXT NOT NULL,
  is_verified BOOLEAN NOT NULL DEFAULT FALSE,
  created_by BIGINT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (name, district, state)
);

CREATE TABLE IF NOT EXISTS order_disputes (
  id BIGSERIAL PRIMARY KEY,
  order_id BIGINT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  raised_by BIGINT NOT NULL REFERENCES users(id),
  raised_by_role TEXT NOT NULL CHECK (raised_by_role IN ('farmer', 'buyer', 'logistics')),
  category TEXT NOT NULL CHECK (category IN ('quality_mismatch', 'quantity_shortage', 'payment_delay', 'delivery_delay', 'pricing_dispute', 'other')),
  description TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'under_review', 'resolved', 'rejected')),
  resolution_notes TEXT,
  resolved_by BIGINT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Keep existing PostgreSQL installations compatible with the MVP additions.
ALTER TABLE markets ADD COLUMN IF NOT EXISTS state TEXT NOT NULL DEFAULT 'Maharashtra';
ALTER TABLE markets ADD COLUMN IF NOT EXISTS coordinate_source TEXT;
ALTER TABLE markets ADD COLUMN IF NOT EXISTS coordinate_source_url TEXT;
ALTER TABLE markets ADD COLUMN IF NOT EXISTS coordinate_verified_at TIMESTAMPTZ;
ALTER TABLE markets ADD COLUMN IF NOT EXISTS coordinate_verified_by TEXT;
ALTER TABLE markets ADD COLUMN IF NOT EXISTS coordinate_verified_address TEXT;
ALTER TABLE markets ADD COLUMN IF NOT EXISTS coordinate_status TEXT NOT NULL DEFAULT 'unverified'
  CHECK (
    coordinate_status IN ('unverified', 'verified', 'needs_review')
    AND ((lat IS NULL AND lng IS NULL) OR (lat BETWEEN -90 AND 90 AND lng BETWEEN -180 AND 180))
    AND (
      coordinate_status != 'verified'
      OR (
        lat IS NOT NULL AND lng IS NOT NULL
        AND coordinate_source IS NOT NULL
        AND coordinate_source_url LIKE 'https://%'
        AND coordinate_verified_address IS NOT NULL
        AND coordinate_verified_at IS NOT NULL
        AND coordinate_verified_by IS NOT NULL
      )
    )
  );
ALTER TABLE markets ALTER COLUMN lat DROP NOT NULL;
ALTER TABLE markets ALTER COLUMN lng DROP NOT NULL;
ALTER TABLE markets DROP CONSTRAINT IF EXISTS markets_name_key;
ALTER TABLE markets DROP CONSTRAINT IF EXISTS markets_name_district_key;
DROP INDEX IF EXISTS idx_markets_name_district;
CREATE UNIQUE INDEX IF NOT EXISTS idx_markets_name_district_state ON markets(name, district, state);

ALTER TABLE users ADD COLUMN IF NOT EXISTS organization_type TEXT NOT NULL DEFAULT 'individual';
ALTER TABLE users ADD COLUMN IF NOT EXISTS organization_name TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS credential_id TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS verification_status TEXT NOT NULL DEFAULT 'unverified';
ALTER TABLE users ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS verified_by BIGINT REFERENCES users(id);

ALTER TABLE produce_listings ADD COLUMN IF NOT EXISTS grade TEXT NOT NULL DEFAULT 'B';
ALTER TABLE produce_listings ADD COLUMN IF NOT EXISTS harvest_date DATE;
ALTER TABLE produce_listings ADD COLUMN IF NOT EXISTS fpo_name TEXT;
ALTER TABLE produce_listings ADD COLUMN IF NOT EXISTS member_count INTEGER;
ALTER TABLE demand_pool ADD COLUMN IF NOT EXISTS min_grade TEXT NOT NULL DEFAULT 'processing';
ALTER TABLE demand_pool ADD COLUMN IF NOT EXISTS max_distance_km NUMERIC;
ALTER TABLE buyer_offers ADD COLUMN IF NOT EXISTS created_by_role TEXT NOT NULL DEFAULT 'buyer';
ALTER TABLE mandi_prices ADD COLUMN IF NOT EXISTS price_unit TEXT NOT NULL DEFAULT 'INR/kg';
ALTER TABLE mandi_prices ADD COLUMN IF NOT EXISTS arrival_tonnes NUMERIC;
ALTER TABLE mandi_prices ADD COLUMN IF NOT EXISTS variety TEXT NOT NULL DEFAULT 'General';
ALTER TABLE mandi_prices ADD COLUMN IF NOT EXISTS grade TEXT NOT NULL DEFAULT 'General';
ALTER TABLE mandi_prices ADD COLUMN IF NOT EXISTS import_batch_id BIGINT REFERENCES mandi_price_imports(id);
ALTER TABLE mandi_prices DROP CONSTRAINT IF EXISTS mandi_prices_market_id_crop_recorded_on_source_key;
CREATE UNIQUE INDEX IF NOT EXISTS idx_mandi_price_record_source_grade
  ON mandi_prices(market_id, crop, variety, grade, recorded_on, source);
DROP INDEX IF EXISTS idx_mandi_price_record_source_variety;

CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_listings_crop ON produce_listings(crop);
CREATE INDEX IF NOT EXISTS idx_listings_status ON produce_listings(status);
CREATE INDEX IF NOT EXISTS idx_demand_crop ON demand_pool(crop);
CREATE INDEX IF NOT EXISTS idx_demand_status ON demand_pool(status);
CREATE INDEX IF NOT EXISTS idx_allocations_listing ON demand_allocations(listing_id);
CREATE INDEX IF NOT EXISTS idx_allocations_demand ON demand_allocations(demand_id);
CREATE INDEX IF NOT EXISTS idx_crop_matching_locks_key ON crop_matching_locks(crop_key);
CREATE INDEX IF NOT EXISTS idx_mandi_prices_crop_date ON mandi_prices(crop, recorded_on DESC);
CREATE INDEX IF NOT EXISTS idx_offers_buyer ON buyer_offers(buyer_id, status);
CREATE INDEX IF NOT EXISTS idx_offers_farmer ON buyer_offers(farmer_id, status);
CREATE INDEX IF NOT EXISTS idx_orders_buyer ON orders(buyer_id, status);
CREATE INDEX IF NOT EXISTS idx_orders_farmer ON orders(farmer_id, status);
CREATE INDEX IF NOT EXISTS idx_disputes_order ON order_disputes(order_id, status);
CREATE INDEX IF NOT EXISTS idx_storage_state_district ON storage_facilities(state, district);

ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS vehicle_number TEXT;
ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS driver_name TEXT;
ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS driver_phone TEXT;
ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS current_lat DOUBLE PRECISION;
ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS current_lng DOUBLE PRECISION;
ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS speed_kmph NUMERIC;
ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS heading_deg NUMERIC;
ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS telemetry_source TEXT NOT NULL DEFAULT 'manual';
ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS last_ping_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_delivery_gps_order_time ON delivery_gps_pings(order_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS price_alerts (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  crop TEXT NOT NULL,
  target_price_per_kg NUMERIC NOT NULL CHECK (target_price_per_kg > 0),
  direction TEXT NOT NULL DEFAULT 'above' CHECK (direction IN ('above', 'below')),
  district TEXT,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_price_alerts_user ON price_alerts(user_id);
