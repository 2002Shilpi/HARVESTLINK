import 'dotenv/config';
import pool from './database.js';

const markets = [
  { name: 'Nashik APMC', district: 'Nashik', state: 'Maharashtra' },
  { name: 'Lasalgaon APMC', district: 'Nashik', state: 'Maharashtra' },
  { name: 'Pimpalgaon Baswant APMC', district: 'Nashik', state: 'Maharashtra' },
];
const crops = [
  { crop: 'Tomato', base: 24 },
  { crop: 'Onion', base: 20 },
  { crop: 'Potato', base: 18 },
  { crop: 'Wheat', base: 26 },
  { crop: 'Chilli', base: 58 },
  { crop: 'Brinjal', base: 22 },
];
const sampleSource = 'HarvestLink illustrative sample dataset (not AGMARKNET)';

async function seedSamplePrices() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const market of markets) {
      await client.query(
        `INSERT INTO markets (name, district, state)
         VALUES ($1, $2, $3)
         ON CONFLICT (name, district, state) DO NOTHING`,
        [market.name, market.district, market.state]
      );
    }

    for (let marketIndex = 0; marketIndex < markets.length; marketIndex += 1) {
      for (const crop of crops) {
        for (let daysAgo = 6; daysAgo >= 0; daysAgo -= 1) {
          const date = new Date();
          date.setUTCDate(date.getUTCDate() - daysAgo);
          const dayOffset = ((daysAgo + marketIndex + crop.base) % 5) - 2;
          const modal = Math.max(1, crop.base + marketIndex * 1.5 + dayOffset);
          const minimum = Number((modal * 0.82).toFixed(2));
          const maximum = Number((modal * 1.18).toFixed(2));
          const recordedOn = date.toISOString().slice(0, 10);
          const { rows: marketRows } = await client.query(
            'SELECT id FROM markets WHERE name = $1 AND district = $2 AND state = $3',
            [markets[marketIndex].name, markets[marketIndex].district, markets[marketIndex].state]
          );
          await client.query(
            `INSERT INTO mandi_prices (market_id, crop, variety, recorded_on, min_price, max_price, modal_price, source, is_sample)
             VALUES ($1, $2, 'General', $3, $4, $5, $6, $7, TRUE)
             ON CONFLICT (market_id, crop, variety, recorded_on, source) DO NOTHING`,
            [marketRows[0].id, crop.crop, recordedOn, minimum, maximum, Number(modal.toFixed(2)), sampleSource]
          );
        }
      }
    }

    await client.query('COMMIT');
    console.log(`Seeded clearly labeled sample prices for ${crops.length} crops across ${markets.length} markets.`);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

seedSamplePrices().catch((error) => {
  console.error('Sample price seeding failed:', error.message);
  process.exitCode = 1;
});
