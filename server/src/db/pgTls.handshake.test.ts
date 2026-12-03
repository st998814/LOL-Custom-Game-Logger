import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const PG_SSL_REQUEST = Buffer.from([0x00, 0x00, 0x00, 0x08, 0x04, 0xd2, 0x16, 0x2f]);

function buildPgErrorPacket(message: string): Buffer {
  // PostgreSQL v3 ErrorResponse: 'E' + int32 length + 'M' + message\0 + \0
  const body = Buffer.concat([
    Buffer.from('M', 'utf8'),
    Buffer.from(message, 'utf8'),
    Buffer.from([0x00, 0x00]),
  ]);
  const header = Buffer.alloc(5);
  header.write('E', 0, 'utf8');
  header.writeInt32BE(body.length + 4, 1);
  return Buffer.concat([header, body]);
}

function runOpenssl(args: string[], cwd: string): void {
  execFileSync('openssl', args, { cwd, stdio: 'pipe' });
}

interface CertFixtures {
  dir: string;
  trustedCaPath: string;
  untrustedCaPath: string;
  validServerKey: Buffer;
  validServerCert: Buffer;
  mismatchServerKey: Buffer;
  mismatchServerCert: Buffer;
}

function generateCertFixtures(): CertFixtures {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-tls-handshake-'));

  // 1. Trusted CA
  runOpenssl(
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      'trusted-ca.key',
      '-out',
      'trusted-ca.crt',
      '-days',
      '1',
      '-subj',
      '/CN=Test Trusted CA',
    ],
    dir,
  );

  // 2. Untrusted CA (different root)
  runOpenssl(
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      'untrusted-ca.key',
      '-out',
      'untrusted-ca.crt',
      '-days',
      '1',
      '-subj',
      '/CN=Test Untrusted CA',
    ],
    dir,
  );

  // 3. Valid server cert signed by Trusted CA for localhost / 127.0.0.1
  fs.writeFileSync(
    path.join(dir, 'valid.ext'),
    'subjectAltName=DNS:localhost,IP:127.0.0.1\n',
  );
  runOpenssl(
    [
      'req',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      'valid-server.key',
      '-out',
      'valid-server.csr',
      '-subj',
      '/CN=localhost',
    ],
    dir,
  );
  runOpenssl(
    [
      'x509',
      '-req',
      '-in',
      'valid-server.csr',
      '-CA',
      'trusted-ca.crt',
      '-CAkey',
      'trusted-ca.key',
      '-CAcreateserial',
      '-out',
      'valid-server.crt',
      '-days',
      '1',
      '-extfile',
      'valid.ext',
    ],
    dir,
  );

  // 4. Hostname-mismatch server cert signed by Trusted CA for wrong-host.invalid
  fs.writeFileSync(
    path.join(dir, 'mismatch.ext'),
    'subjectAltName=DNS:wrong-host.invalid\n',
  );
  runOpenssl(
    [
      'req',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      'mismatch-server.key',
      '-out',
      'mismatch-server.csr',
      '-subj',
      '/CN=wrong-host.invalid',
    ],
    dir,
  );
  runOpenssl(
    [
      'x509',
      '-req',
      '-in',
      'mismatch-server.csr',
      '-CA',
      'trusted-ca.crt',
      '-CAkey',
      'trusted-ca.key',
      '-CAcreateserial',
      '-out',
      'mismatch-server.crt',
      '-days',
      '1',
      '-extfile',
      'mismatch.ext',
    ],
    dir,
  );

  return {
    dir,
    trustedCaPath: path.join(dir, 'trusted-ca.crt'),
    untrustedCaPath: path.join(dir, 'untrusted-ca.crt'),
    validServerKey: fs.readFileSync(path.join(dir, 'valid-server.key')),
    validServerCert: fs.readFileSync(path.join(dir, 'valid-server.crt')),
    mismatchServerKey: fs.readFileSync(path.join(dir, 'mismatch-server.key')),
    mismatchServerCert: fs.readFileSync(path.join(dir, 'mismatch-server.crt')),
  };
}

function startPgTlsMockServer(
  key: Buffer,
  cert: Buffer,
): Promise<{ port: number; close: () => Promise<void> }> {
  return new Promise((resolve, reject) => {
    const server = net.createServer((socket) => {
      socket.once('data', (chunk) => {
        if (!chunk.equals(PG_SSL_REQUEST)) {
          socket.destroy();
          return;
        }
        // Accept PostgreSQL SSL upgrade
        socket.write('S', () => {
          const tlsSocket = new tls.TLSSocket(socket, {
            isServer: true,
            key,
            cert,
          });
          tlsSocket.on('error', () => {
            // Expected on negative TLS verification tests when client aborts handshake
            tlsSocket.destroy();
          });
          tlsSocket.once('data', () => {
            // Client completed TLS verification and sent PG StartupMessage
            tlsSocket.end(buildPgErrorPacket('TLS_HANDSHAKE_OK_NO_BACKEND'));
          });
        });
      });
    });

    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('Failed to bind mock PG TLS server'));
        return;
      }
      resolve({
        port: addr.port,
        close: () =>
          new Promise<void>((res) => {
            server.close(() => res());
          }),
      });
    });
  });
}

describe('pg URL-based TLS verify-full handshake verification', () => {
  let fixtures: CertFixtures;

  beforeAll(() => {
    fixtures = generateCertFixtures();
  });

  afterAll(() => {
    if (fixtures?.dir) {
      fs.rmSync(fixtures.dir, { recursive: true, force: true });
    }
  });

  it('accepts a server certificate signed by sslrootcert with a matching hostname', async () => {
    const mock = await startPgTlsMockServer(
      fixtures.validServerKey,
      fixtures.validServerCert,
    );
    const caParam = encodeURIComponent(fixtures.trustedCaPath);
    const client = new Client({
      connectionString: `postgresql://user:pass@localhost:${mock.port}/postgres?sslmode=verify-full&sslrootcert=${caParam}`,
    });

    try {
      await expect(client.connect()).rejects.toThrow(/TLS_HANDSHAKE_OK_NO_BACKEND/);
    } finally {
      await client.end().catch(() => {});
      await mock.close();
    }
  });

  it('rejects a server certificate signed by an untrusted CA under verify-full', async () => {
    const mock = await startPgTlsMockServer(
      fixtures.validServerKey,
      fixtures.validServerCert,
    );
    const untrustedCaParam = encodeURIComponent(fixtures.untrustedCaPath);
    const client = new Client({
      connectionString: `postgresql://user:pass@localhost:${mock.port}/postgres?sslmode=verify-full&sslrootcert=${untrustedCaParam}`,
    });

    try {
      await expect(client.connect()).rejects.toThrow(
        /unable to verify|self[- ]signed|UNABLE_TO_VERIFY_LEAF_SIGNATURE|SELF_SIGNED_CERT_IN_CHAIN/i,
      );
    } finally {
      await client.end().catch(() => {});
      await mock.close();
    }
  });

  it('rejects a hostname mismatch even when the server certificate is signed by sslrootcert', async () => {
    const mock = await startPgTlsMockServer(
      fixtures.mismatchServerKey,
      fixtures.mismatchServerCert,
    );
    const caParam = encodeURIComponent(fixtures.trustedCaPath);
    const client = new Client({
      connectionString: `postgresql://user:pass@localhost:${mock.port}/postgres?sslmode=verify-full&sslrootcert=${caParam}`,
    });

    try {
      await expect(client.connect()).rejects.toThrow(
        /Hostname\/IP does not match|ERR_TLS_CERT_ALTNAME_INVALID/i,
      );
    } finally {
      await client.end().catch(() => {});
      await mock.close();
    }
  });
});
