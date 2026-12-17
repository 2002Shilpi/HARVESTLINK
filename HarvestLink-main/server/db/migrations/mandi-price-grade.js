export async function migrateMandiPriceGrade(client) {
  await client.query("ALTER TABLE mandi_prices ADD COLUMN IF NOT EXISTS grade TEXT NOT NULL DEFAULT 'General'");
  await client.query(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_mandi_price_record_source_grade
     ON mandi_prices(market_id, crop, variety, grade, recorded_on, source)`
  );
  await client.query('DROP INDEX IF EXISTS idx_mandi_price_record_source_variety');
}
