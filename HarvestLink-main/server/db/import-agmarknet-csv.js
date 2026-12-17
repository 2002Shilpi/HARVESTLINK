import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import pool from './database.js';
import { importAgmarknetCsv } from '../services/agmarknet-csv.js';

async function main() {
  const args = process.argv.slice(2);
  const skipUnmatchedMarkets = args.includes('--skip-unmatched');
  const createMarkets = args.includes('--create-markets');
  const onConflictingDuplicate = args.includes('--dedupe-conflicts') ? 'latest' : 'throw';
  const importAll = args.includes('--all');
  const pathArg = args.find((arg) => !arg.startsWith('--'));

  if (importAll) {
    const importsDir = path.resolve(pathArg || 'server/db/imports');
    const entries = (await fs.readdir(importsDir))
      .filter((name) => name.toLowerCase().endsWith('.csv'))
      .sort();
    const results = [];
    for (const fileName of entries) {
      const filePath = path.join(importsDir, fileName);
      try {
        const result = await importAgmarknetCsv({
          pool,
          filePath,
          createMarkets,
          skipUnmatchedMarkets,
          onConflictingDuplicate,
        });
        results.push(result);
      } catch (error) {
        results.push({ fileName, skipped: true, reason: error.message });
      }
    }
    console.log('Official AGMARKNET CSV directory import completed:', JSON.stringify(results, null, 2));
    return;
  }

  const filePath = path.resolve(
    pathArg || process.env.AGMARKNET_CSV_PATH || 'server/db/imports/agmarknet.csv'
  );
  const result = await importAgmarknetCsv({
    pool,
    filePath,
    createMarkets,
    skipUnmatchedMarkets,
    onConflictingDuplicate,
  });
  console.log('Official AGMARKNET CSV import completed:', JSON.stringify(result));
}

main()
  .catch((error) => {
    console.error('Official AGMARKNET CSV import failed:', error.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
