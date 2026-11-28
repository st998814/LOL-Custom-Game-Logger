import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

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
});
