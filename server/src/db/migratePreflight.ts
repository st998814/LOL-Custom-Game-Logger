import { fileURLToPath } from 'node:url';

import { assertProductionDatabaseTls } from './pgTls.js';

/**
 * Migration TLS preflight for Prisma CLI (`prisma migrate deploy`).
 *
 * Prisma CLI runs independently of `server/src/db/prisma.ts`, and
 * `NODE_EXTRA_CA_CERTS` alone does not enforce `sslmode=verify-full`.
 * Always fail closed on `DIRECT_URL` and the mounted CA regular file before
 * running migrations in production Compose.
 */
function assertMigrationTls(env: NodeJS.ProcessEnv = process.env): void {
  const directUrl = env.DIRECT_URL?.trim() ?? '';
  if (!directUrl) {
    throw new Error(
      'Production migration TLS is fail-closed: DIRECT_URL is required',
    );
  }

  assertProductionDatabaseTls(directUrl, {
    env: { ...env, NODE_ENV: 'production' },
    urlEnvName: 'DIRECT_URL',
  });
}

const isDirectExecution =
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === process.argv[1];

if (isDirectExecution) {
  try {
    assertMigrationTls();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(message);
    process.exit(1);
  }
}

export { assertMigrationTls };
