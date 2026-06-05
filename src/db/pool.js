const { Pool } = require('pg');
require('dotenv').config();

// Support both individual vars and full DATABASE_URL
const pool = new Pool(
  process.env.DATABASE_URL
    ? {
        connectionString: process.env.DATABASE_URL,
        ssl: process.env.NODE_ENV === 'production'
          ? { rejectUnauthorized: false }
          : false,
      }
    : {
        host:     process.env.DB_HOST     || 'localhost',
        port:     parseInt(process.env.DB_PORT) || 5432,
        database: process.env.DB_NAME     || 'tobacco_crm',
        user:     process.env.DB_USER     || 'postgres',
        password: process.env.DB_PASSWORD || '',
        ssl: false,
      }
);

pool.on('error', (err) => {
  console.error('[DB] Unexpected pool error:', err.message);
});

// Test connection
pool.query('SELECT NOW()').then(() => {
  console.log('[DB] PostgreSQL connected ✅');
}).catch(err => {
  console.error('[DB] Connection failed ❌:', err.message);
  console.error('[DB] Check DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD in .env');
});

/**
 * Simple query wrapper
 * Usage: const { rows } = await query('SELECT * FROM leads WHERE id=$1', [id])
 */
async function query(text, params) {
  const start = Date.now();
  try {
    const result = await pool.query(text, params);
    if (process.env.NODE_ENV === 'development') {
      const duration = Date.now() - start;
      if (duration > 500) console.log(`[DB] Slow query (${duration}ms):`, text.substring(0, 80));
    }
    return result;
  } catch (err) {
    console.error('[DB] Query error:', err.message);
    console.error('[DB] Query:', text.substring(0, 120));
    throw err;
  }
}

/**
 * Transaction helper
 * Usage: await transaction(async (client) => { await client.query(...) })
 */
async function transaction(callback) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { pool, query, transaction };
