import 'dotenv/config';
import pool from './database.js';
import { migratePhase2MarketIntelligence } from './migrations/phase2-market-intelligence.js';

async function main() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await migratePhase2MarketIntelligence(client);
    await client.query('COMMIT');
    console.log('Phase 2 market-intelligence migration completed:', JSON.stringify(result));
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

main()
  .catch((error) => {
    console.error('Phase 2 market-intelligence migration failed:', error.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
