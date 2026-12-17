import 'dotenv/config';
import pool from './database.js';
import { getMarketCoordinateReport } from '../services/market-coordinate-report.js';

async function main() {
  const report = await getMarketCoordinateReport(pool);
  console.log(JSON.stringify(report, null, 2));
}

main()
  .catch((error) => {
    console.error('Market coordinate report failed:', error.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
