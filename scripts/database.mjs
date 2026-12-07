import {readFile, readdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createPool, reportDatabaseError} from '../backend/database/database.js';

const dir = new URL('../database/migrations/', import.meta.url);

export async function migrate(pool) {
  const files = (await readdir(dir)).filter(file => file.endsWith('.sql')).sort();
  const client = await pool.connect();
  let discard = false;
  try {
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    await client.query('SELECT pg_advisory_xact_lock(1414682198, hashtext(current_schema()))');
    await client.query('CREATE TABLE IF NOT EXISTS tv_migration (name text PRIMARY KEY, applied timestamptz DEFAULT now())');
    await client.query('LOCK TABLE tv_migration IN EXCLUSIVE MODE');
    const {rows} = await client.query('SELECT name FROM tv_migration');
    const applied = new Set(rows.map(row => row.name));
    for (const file of files) {
      if (applied.has(file)) continue;
      await client.query(await readFile(new URL(file, dir), 'utf8'));
      await client.query('INSERT INTO tv_migration(name) VALUES($1)', [file]);
    }
    await client.query('COMMIT');
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      discard = true;
    }
    throw error;
  } finally {
    client.release(discard);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  let pool;
  try {
    pool = createPool();
    await migrate(pool);
    console.log('TrustVault PostgreSQL migrations are up to date.');
  } catch (error) {
    reportDatabaseError(error);
    process.exitCode = 1;
  } finally {
    await pool?.end();
  }
}
