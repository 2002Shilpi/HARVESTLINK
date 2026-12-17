import 'dotenv/config';
import pool from './database.js';
import { migrateMandiPriceGrade } from './migrations/mandi-price-grade.js';

async function main() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await migrateMandiPriceGrade(client);
    await client.query('COMMIT');
    console.log('Grade-aware mandi price migration completed; existing rows were preserved.');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

main()
  .catch((error) => {
    console.error('Grade-aware mandi price migration failed:', error.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
