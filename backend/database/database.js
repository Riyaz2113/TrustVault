import {readFileSync} from 'node:fs';
import pg from 'pg';

export class DatabaseConfigurationError extends Error {}

export function createPool({schema} = {}) {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new DatabaseConfigurationError('Set DATABASE_URL to a PostgreSQL connection URL.');
  }

  let url;
  try {
    url = new URL(connectionString);
  } catch {
    throw new DatabaseConfigurationError('DATABASE_URL must be a valid PostgreSQL URL.');
  }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) ||
      !url.hostname || !url.username || url.pathname.length < 2) {
    throw new DatabaseConfigurationError('DATABASE_URL must specify a PostgreSQL host, user and database.');
  }
  if (schema && url.hostname.split('.')[0].endsWith('-pooler')) {
    throw new DatabaseConfigurationError('Use a direct Neon DATABASE_URL for isolated PostgreSQL tests.');
  }
  for (const key of url.searchParams.keys()) {
    if (!['sslmode', 'channel_binding'].includes(key)) {
      throw new DatabaseConfigurationError('Unsupported PostgreSQL URL parameter. Use PGSSLROOTCERT for a custom CA.');
    }
  }

  const mode = url.searchParams.get('sslmode') ?? 'verify-full';
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  const localPlaintext = mode === 'disable' && loopback && process.env.NODE_ENV !== 'production';
  if (!localPlaintext && !['verify-full', 'require'].includes(mode)) {
    throw new DatabaseConfigurationError('Use verified PostgreSQL TLS. sslmode=disable is available for loopback development only.');
  }
  const binding = url.searchParams.get('channel_binding');
  if (binding !== null && binding !== 'prefer') {
    throw new DatabaseConfigurationError('Use channel_binding=prefer or omit the channel_binding URL parameter.');
  }
  url.search = '';

  let ca;
  if (!localPlaintext && process.env.PGSSLROOTCERT) {
    try {
      ca = readFileSync(process.env.PGSSLROOTCERT, 'utf8');
    } catch {
      throw new DatabaseConfigurationError('Unable to read the CA certificate at PGSSLROOTCERT.');
    }
  }

  const max = Number(process.env.DATABASE_POOL_MAX ?? 5);
  if (!Number.isSafeInteger(max) || max < 1) {
    throw new DatabaseConfigurationError('DATABASE_POOL_MAX must be a positive integer.');
  }
  if (schema !== undefined && !/^tv_test_[a-f0-9]{32}$/.test(schema)) {
    throw new DatabaseConfigurationError('Invalid PostgreSQL test schema.');
  }

  const pool = new pg.Pool({
    connectionString: url.href,
    ssl: localPlaintext ? false : {rejectUnauthorized: true, ca},
    enableChannelBinding: !localPlaintext,
    max,
    connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 30000,
    options: schema ? `-c search_path=${schema}` : undefined,
    onConnect: schema ? async client => {
      const {rows: [row]} = await client.query('SELECT current_schema() AS schema');
      if (row.schema !== schema) {
        throw new DatabaseConfigurationError('PostgreSQL did not select the isolated test schema.');
      }
    } : undefined,
  });
  pool.on('error', () => console.error('An idle PostgreSQL connection failed.'));
  return pool;
}

export function reportDatabaseError(error) {
  console.error(error instanceof DatabaseConfigurationError
    ? error.message
    : 'PostgreSQL initialization failed. Check database connectivity, credentials, TLS and migration permissions.');
}
