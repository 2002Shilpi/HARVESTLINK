import pg from 'pg';
import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
dotenv.config();

const { Pool } = pg;

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_SSL === 'false'
    ? false
    : process.env.DATABASE_URL?.includes('localhost')
      ? false
      : { rejectUnauthorized: false },
  max: 10,
  idleTimeoutMillis: 30000
});

// Test query without killing process on transient errors
export async function testConnection() {
  try {
    await pool.query('SELECT NOW()');
    const __dirname = path.dirname(fileURLToPath(import.meta.url));
    const schemaPath = path.join(__dirname, 'schema.sql');
    const schemaSql = fs.readFileSync(schemaPath, 'utf8');
    await pool.query(schemaSql);
    return true;
  } catch (err) {
    console.error('Database connection failed:', err.message);
    return false;
  }
}

export default pool;
