import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { assertMigrationTls } from './migratePreflight.js';
import { assertProductionDatabaseTls, parseSslQueryParams } from './pgTls.js';

const ORIGINAL_NODE_ENV = process.env.NODE_ENV;

afterEach(() => {
  if (ORIGINAL_NODE_ENV === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = ORIGINAL_NODE_ENV;
});

function verifiedUrl(certPath: string): string {
  const encoded = encodeURIComponent(certPath);
  return `postgresql://u:p@db.example:6543/postgres?pgbouncer=true&sslmode=verify-full&sslrootcert=${encoded}`;
}

describe('parseSslQueryParams', () => {
  it('reads sslmode and sslrootcert from the connection URL', () => {
    const parsed = parseSslQueryParams(
      'postgresql://u:p@h:6543/db?sslmode=verify-full&sslrootcert=/run/certs/supabase-ca.crt',
    );
    expect(parsed.sslmode).toBe('verify-full');
    expect(parsed.sslrootcert).toBe('/run/certs/supabase-ca.crt');
  });
});

describe('assertProductionDatabaseTls', () => {
  it('is a no-op when NODE_ENV is not production', () => {
    process.env.NODE_ENV = 'test';
    expect(() =>
      assertProductionDatabaseTls('postgresql://u:p@h:6543/db'),
    ).not.toThrow();
  });

  it('accepts verify-full with a readable sslrootcert in production', () => {
    const certPath = path.join(os.tmpdir(), `supabase-ca-${process.pid}.crt`);
    fs.writeFileSync(certPath, '-----BEGIN CERTIFICATE-----\nTEST\n-----END CERTIFICATE-----\n');
    try {
      process.env.NODE_ENV = 'production';
      expect(() => assertProductionDatabaseTls(verifiedUrl(certPath))).not.toThrow();
    } finally {
      fs.unlinkSync(certPath);
    }
  });

  it('rejects missing sslmode in production', () => {
    process.env.NODE_ENV = 'production';
    expect(() =>
      assertProductionDatabaseTls('postgresql://u:p@h:6543/db?sslrootcert=/tmp/x.crt'),
    ).toThrow(/sslmode=verify-full/);
  });

  it('rejects weak sslmode values in production', () => {
    process.env.NODE_ENV = 'production';
    for (const mode of ['disable', 'allow', 'prefer', 'require', 'no-verify']) {
      expect(() =>
        assertProductionDatabaseTls(
          `postgresql://u:p@h:6543/db?sslmode=${mode}&sslrootcert=/tmp/x.crt`,
        ),
      ).toThrow(/verify-full/);
    }
  });

  it('rejects missing sslrootcert in production', () => {
    process.env.NODE_ENV = 'production';
    expect(() =>
      assertProductionDatabaseTls('postgresql://u:p@h:6543/db?sslmode=verify-full'),
    ).toThrow(/sslrootcert/);
  });

  it('rejects unreadable sslrootcert path in production', () => {
    process.env.NODE_ENV = 'production';
    expect(() =>
      assertProductionDatabaseTls(
        verifiedUrl('/tmp/lol-ledger-missing-ca-does-not-exist.crt'),
      ),
    ).toThrow(/missing or unreadable/);
  });

  it('rejects a directory path for sslrootcert in production', () => {
    const dirPath = fs.mkdtempSync(path.join(os.tmpdir(), 'supabase-ca-dir-'));
    try {
      process.env.NODE_ENV = 'production';
      expect(() =>
        assertProductionDatabaseTls(verifiedUrl(dirPath)),
      ).toThrow(/regular file/);
    } finally {
      fs.rmdirSync(dirPath);
    }
  });
});

describe('assertMigrationTls', () => {
  it('accepts a valid DIRECT_URL with verify-full and a readable regular-file CA even without NODE_ENV=production', () => {
    const certPath = path.join(os.tmpdir(), `supabase-migrate-ca-${process.pid}.crt`);
    fs.writeFileSync(certPath, '-----BEGIN CERTIFICATE-----\nTEST\n-----END CERTIFICATE-----\n');
    try {
      expect(() =>
        assertMigrationTls({
          NODE_ENV: 'development',
          DIRECT_URL: verifiedUrl(certPath),
        }),
      ).not.toThrow();
    } finally {
      fs.unlinkSync(certPath);
    }
  });

  it('rejects missing DIRECT_URL', () => {
    expect(() => assertMigrationTls({})).toThrow(/DIRECT_URL is required/);
  });

  it('rejects DIRECT_URL without sslmode=verify-full', () => {
    expect(() =>
      assertMigrationTls({
        DIRECT_URL: 'postgresql://u:p@db.example:5432/postgres?sslmode=require&sslrootcert=/tmp/ca.crt',
      }),
    ).toThrow(/DIRECT_URL sslmode must be verify-full/);
  });

  it('rejects DIRECT_URL with missing or directory sslrootcert', () => {
    const dirPath = fs.mkdtempSync(path.join(os.tmpdir(), 'supabase-migrate-dir-'));
    try {
      expect(() =>
        assertMigrationTls({
          DIRECT_URL: 'postgresql://u:p@db.example:5432/postgres?sslmode=verify-full',
        }),
      ).toThrow(/DIRECT_URL must include sslrootcert/);

      expect(() =>
        assertMigrationTls({
          DIRECT_URL: verifiedUrl(dirPath),
        }),
      ).toThrow(/regular file/);
    } finally {
      fs.rmdirSync(dirPath);
    }
  });
});
