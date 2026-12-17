import 'dotenv/config';
import pool from './database.js';
import { syncAgmarknetPrices } from '../services/agmarknet.js';

async function main() {
  const result = await syncAgmarknetPrices({
    pool,
    pageSize: Number(process.env.AGMARKNET_PAGE_SIZE || 1000),
    state: process.env.AGMARKNET_STATE || '',
    startDate: process.env.AGMARKNET_START_DATE || undefined,
    endDate: process.env.AGMARKNET_END_DATE || undefined,
  });
  console.log('Official mandi price sync completed:', JSON.stringify(result));
}

main()
  .catch((error) => {
    console.error('Official mandi price sync failed:', error.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
