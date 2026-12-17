export async function migratePhase2MarketIntelligence(client) {
  await client.query(`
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
    )
  `);
  await client.query('ALTER TABLE mandi_prices ADD COLUMN IF NOT EXISTS import_batch_id BIGINT REFERENCES mandi_price_imports(id)');
  await client.query('ALTER TABLE markets ADD COLUMN IF NOT EXISTS coordinate_verified_address TEXT');

  const { rows: missingAddressRows } = await client.query(
    `SELECT COUNT(*)::int AS count FROM markets
     WHERE coordinate_status = 'verified' AND coordinate_verified_address IS NULL`
  );
  if (missingAddressRows[0].count) {
    throw new Error(`${missingAddressRows[0].count} verified markets lack a recorded yard address; review them before changing the coordinate constraint.`);
  }

  await client.query('ALTER TABLE markets DROP CONSTRAINT IF EXISTS markets_check');
  await client.query(`
    ALTER TABLE markets ADD CONSTRAINT markets_check CHECK (
      coordinate_status IN ('unverified', 'verified', 'needs_review')
      AND (
        (lat IS NULL AND lng IS NULL)
        OR (lat BETWEEN -90 AND 90 AND lng BETWEEN -180 AND 180)
      )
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
  `);
  await client.query(`
    CREATE TABLE IF NOT EXISTS phase2_legacy_market_targets (
      market_id BIGINT PRIMARY KEY REFERENCES markets(id),
      identified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      identification_source TEXT NOT NULL
    )
  `);

  const { rows: targetCount } = await client.query('SELECT COUNT(*)::int AS count FROM phase2_legacy_market_targets');
  let legacyTargetsCaptured = 0;
  if (targetCount[0].count === 0) {
    const { rows } = await client.query(
      `INSERT INTO phase2_legacy_market_targets (market_id, identification_source)
       SELECT DISTINCT market_id, 'Markets linked to preserved pre-grade official General-price records'
       FROM mandi_prices
       WHERE is_sample = FALSE AND grade = 'General'
       ON CONFLICT (market_id) DO NOTHING
       RETURNING market_id`
    );
    legacyTargetsCaptured = rows.length;
  }

  return { legacyTargetsCaptured };
}
