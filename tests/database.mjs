import {randomUUID} from 'node:crypto';
import {createPool, DatabaseConfigurationError} from '../backend/database/database.js';

export async function createTestDatabase() {
  const schema = 'tv_test_' + randomUUID().replaceAll('-', '');
  const admin = createPool();
  let pool;
  try {
    pool = createPool({schema});
    await admin.query('CREATE SCHEMA ' + schema);
  } catch (error) {
    await pool?.end();
    await admin.end();
    if (error instanceof DatabaseConfigurationError) throw error;
    throw new Error('Unable to create an isolated PostgreSQL test schema. Check connectivity, TLS and CREATE privileges.');
  }
  return {
    pool,
    schema,
    async close() {
      try {
        await pool.end();
        await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
      } finally {
        await admin.end();
      }
    },
  };
}
