import fs from 'node:fs';

type Env = NodeJS.ProcessEnv;
type AccessSync = typeof fs.accessSync;
type StatSync = typeof fs.statSync;

interface AssertTlsOptions {
  env?: Env;
  accessSync?: AccessSync;
  statSync?: StatSync;
  urlEnvName?: string;
}

/**
 * Production DB TLS policy for node-postgres / @prisma/adapter-pg and Prisma migrations.
 *
 * Prefer URL params (`sslmode` + `sslrootcert`) over a separate `ssl: {}`
 * object — pg replaces `ssl` when those query params are present.
 *
 * Fail-closed when NODE_ENV=production; local/dev/test skip the assert.
 */
function parseSslQueryParams(
  connectionString: string,
  urlEnvName = 'DATABASE_URL',
): {
  sslmode: string | null;
  sslrootcert: string | null;
} {
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    throw new Error(
      `Production database TLS is fail-closed: ${urlEnvName} is not a valid URL`,
    );
  }

  return {
    sslmode: url.searchParams.get('sslmode'),
    sslrootcert: url.searchParams.get('sslrootcert'),
  };
}

function assertProductionDatabaseTls(
  connectionString: string,
  envOrOptions: Env | AssertTlsOptions = process.env,
  accessSyncArg?: AccessSync,
): void {
  const isOptions =
    typeof envOrOptions === 'object' &&
    envOrOptions !== null &&
    ('env' in envOrOptions ||
      'accessSync' in envOrOptions ||
      'statSync' in envOrOptions ||
      'urlEnvName' in envOrOptions);

  const env = isOptions ? (envOrOptions.env ?? process.env) : envOrOptions;
  const accessSync =
    accessSyncArg ??
    (isOptions ? envOrOptions.accessSync : undefined) ??
    fs.accessSync.bind(fs);
  const statSync =
    (isOptions ? envOrOptions.statSync : undefined) ?? fs.statSync.bind(fs);
  const urlEnvName =
    (isOptions ? envOrOptions.urlEnvName : undefined) ?? 'DATABASE_URL';

  if (env.NODE_ENV !== 'production') {
    return;
  }

  const { sslmode, sslrootcert } = parseSslQueryParams(
    connectionString,
    urlEnvName,
  );
  const mode = sslmode?.trim().toLowerCase() ?? '';

  if (!mode) {
    throw new Error(
      `Production database TLS is fail-closed: ${urlEnvName} must include sslmode=verify-full`,
    );
  }

  if (mode !== 'verify-full') {
    throw new Error(
      `Production database TLS is fail-closed: ${urlEnvName} sslmode must be verify-full (got ${sslmode})`,
    );
  }

  const certPath = sslrootcert?.trim() ?? '';
  if (!certPath) {
    throw new Error(
      `Production database TLS is fail-closed: ${urlEnvName} must include sslrootcert=/path/to/ca.crt`,
    );
  }

  let stat: fs.Stats;
  try {
    stat = statSync(certPath);
  } catch {
    throw new Error(
      `Production database TLS is fail-closed: sslrootcert is missing or unreadable: ${certPath}`,
    );
  }

  if (!stat.isFile()) {
    throw new Error(
      `Production database TLS is fail-closed: sslrootcert must be a regular file: ${certPath}`,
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
