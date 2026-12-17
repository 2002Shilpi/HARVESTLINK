import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pool, { testConnection } from './database.js';
import { applyNeedsReviewMarketStatuses, applyVerifiedMarketCoordinates } from '../services/market-coordinates.js';
import { getMarketCoordinateReport } from '../services/market-coordinate-report.js';

async function main() {
  if (!await testConnection()) throw new Error('Database connection or schema initialization failed.');

  const directory = path.dirname(fileURLToPath(import.meta.url));
  const manifestPath = path.join(directory, 'market-coordinates.verified.json');
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  const result = await applyVerifiedMarketCoordinates(pool, manifest);

  const needsReviewPath = path.join(directory, 'market-coordinates.needs-review.json');
  let needsReviewResult = null;
  try {
    const needsReviewManifest = JSON.parse(await fs.readFile(needsReviewPath, 'utf8'));
    needsReviewResult = await applyNeedsReviewMarketStatuses(pool, needsReviewManifest);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const coordinateReport = await getMarketCoordinateReport(pool);
  console.log(JSON.stringify({ ...result, needsReviewResult, coordinateReport }, null, 2));
}

main()
  .catch((error) => {
    console.error('Market coordinate update failed:', error.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
