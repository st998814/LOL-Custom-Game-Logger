/* Shared PrismaClient instance */

import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../generated/prisma/client.js';
import { assertProductionDatabaseTls } from './pgTls.js';

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error('DATABASE_URL is not defined');
}

// Production: require sslmode=verify-full + readable sslrootcert in DATABASE_URL.
// Do not pass a separate ssl:{} object — pg overwrites it when URL ssl params exist.
assertProductionDatabaseTls(connectionString);

const adapter = new PrismaPg({ connectionString });

const prisma = new PrismaClient({ adapter });

async function pingPostgres(): Promise<boolean> {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
}

async function disconnectPrisma(): Promise<void> {
  await prisma.$disconnect();
}

export { disconnectPrisma, pingPostgres };
export default prisma;
