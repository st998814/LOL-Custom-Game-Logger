import fs from 'node:fs';

type Env = NodeJS.ProcessEnv;
type AccessSync = typeof fs.accessSync;

/**
 * Production DB TLS policy for node-postgres / @prisma/adapter-pg.
 *
 * Prefer URL params (`sslmode` + `sslrootcert`) over a separate `ssl: {}`
 * object — pg replaces `ssl` when those query params are present.
 *
 * Fail-closed when NODE_ENV=production; local/dev/test skip the assert.
 */
function parseSslQueryParams(connectionString: string): {
  sslmode: string | null;
  sslrootcert: string | null;
} {
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    throw new Error(
      'Production database TLS is fail-closed: DATABASE_URL is not a valid URL',
    );
  }

  return {
    sslmode: url.searchParams.get('sslmode'),
    sslrootcert: url.searchParams.get('sslrootcert'),
  };
}

function assertProductionDatabaseTls(
  connectionString: string,
  env: Env = process.env,
  accessSync: AccessSync = fs.accessSync.bind(fs),
): void {
  if (env.NODE_ENV !== 'production') {
    return;
  }

  const { sslmode, sslrootcert } = parseSslQueryParams(connectionString);
  const mode = sslmode?.trim().toLowerCase() ?? '';

  if (!mode) {
    throw new Error(
      'Production database TLS is fail-closed: DATABASE_URL must include sslmode=verify-full',
    );
  }

  if (mode !== 'verify-full') {
    throw new Error(
      `Production database TLS is fail-closed: sslmode must be verify-full (got ${sslmode})`,
    );
  }

  const certPath = sslrootcert?.trim() ?? '';
  if (!certPath) {
    throw new Error(
      'Production database TLS is fail-closed: DATABASE_URL must include sslrootcert=/path/to/ca.crt',
    );
  }

  try {
    accessSync(certPath, fs.constants.R_OK);
  } catch {
    throw new Error(
      `Production database TLS is fail-closed: sslrootcert is missing or unreadable: ${certPath}`,
    );
  }
}

export { assertProductionDatabaseTls, parseSslQueryParams };
