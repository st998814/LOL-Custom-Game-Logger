# Supabase Project CA (production Postgres TLS)

Public trust material for **verified** connections from Compose `api`, `worker`, and `migrate` to Supabase PostgreSQL (`REQ-OPS-05` / `DEC-004`).

Do **not** commit `.crt` / `.pem` files from your project. This directory holds documentation only.

## Why

Production `DATABASE_URL` / `DIRECT_URL` must use:

```text
sslmode=verify-full&sslrootcert=/run/certs/supabase-ca.crt
```

Compose bind-mounts the **host** CA file to that fixed container path (read-only). The API/worker fail closed at boot if those URL params are missing or the CA file is unreadable (`server/src/db/pgTls.ts`).

## Install on the EC2 host

1. In **Supabase Dashboard → Project Settings → Database**, download the **SSL certificate** / Project CA for your project.
2. Install to the system path (preferred — not under `/home/ubuntu`):

```bash
sudo mkdir -p /etc/lol-ledger/certs
sudo cp /path/to/downloaded-ca.crt /etc/lol-ledger/certs/supabase-ca.crt
sudo chmod 644 /etc/lol-ledger/certs/supabase-ca.crt
sudo chown root:root /etc/lol-ledger/certs/supabase-ca.crt
```

3. In the host `.env` (never commit):

```env
SUPABASE_CA_HOST_PATH=/etc/lol-ledger/certs/supabase-ca.crt
```

Default in Compose is already `/etc/lol-ledger/certs/supabase-ca.crt` if unset.

4. Append TLS query params to **both** URLs (keep existing user/password/host; do not paste secrets into chat/logs):

```env
DATABASE_URL=...&sslmode=verify-full&sslrootcert=/run/certs/supabase-ca.crt
DIRECT_URL=...&sslmode=verify-full&sslrootcert=/run/certs/supabase-ca.crt
```

If the URL already has `?pgbouncer=true`, use `&sslmode=...`. Prefer editing with a secrets manager / local editor — never `echo "$DATABASE_URL"`.

## How containers receive the CA

| Host | Container (api / worker / migrate) |
|------|-------------------------------------|
| `$SUPABASE_CA_HOST_PATH` | `/run/certs/supabase-ca.crt` (long-syntax bind, `read_only: true`, `create_host_path: false`) |
| — | `NODE_EXTRA_CA_CERTS=/run/certs/supabase-ca.crt` |

`bot` and `caddy` do **not** mount the CA and must not receive DB URLs.

### `sslrootcert` vs `NODE_EXTRA_CA_CERTS`

- **`sslrootcert` + `sslmode=verify-full` (connection URL):** Authoritative for `pg` / `@prisma/adapter-pg` (`PrismaPg` uses URL-only TLS config — do not mix with a separate `ssl: {}` object) and PostgreSQL libpq-style URL parsing. Enforces both CA chain trust and hostname verification.
- **`NODE_EXTRA_CA_CERTS` (environment variable):** Extends Node.js's built-in TLS trust store for Node processes and Prisma CLI subprocesses. It does **not** enforce `sslmode=verify-full` on its own.
- **Prisma CLI migration compatibility:** The `migrate` service runs `npm run migrate:deploy` (`server/src/db/migratePreflight.ts` before `prisma migrate deploy`) so `DIRECT_URL` and the regular-file CA are validated fail-closed before Prisma CLI connects. On EC2 before B7, verify non-destructive Prisma CLI compatibility with:

```bash
docker compose --profile migrate run --rm migrate sh -lc \
  "npm run migrate:preflight && npx prisma migrate status"
```

## Safe validation (no secret echo)

```bash
# Operator preflight: verify CA is a readable regular file (do not rely solely on Compose)
CA_PATH="${SUPABASE_CA_HOST_PATH:-/etc/lol-ledger/certs/supabase-ca.crt}"
test -f "$CA_PATH" && test -r "$CA_PATH" && echo "CA: readable regular file ($CA_PATH)"

# Compose resolves without dumping passwords
docker compose --profile migrate config --quiet && echo 'compose: OK'

# Confirm mount target only (redact if you print full config)
docker compose --profile migrate config 2>/dev/null \
  | sed -E 's#(postgresql://)[^@]+@#\1REDACTED@#g' \
  | grep -E 'NODE_EXTRA_CA_CERTS|/run/certs/supabase-ca|sslmode'
```

Live Prisma check belongs on EC2 after containers start (Workstream B) — unit tests alone do not prove production TLS.

## Rotation

1. Download the new Project CA from Supabase.
2. Replace `/etc/lol-ledger/certs/supabase-ca.crt` (same path).
3. Recreate DB clients (no image rebuild required):

```bash
docker compose up -d --force-recreate api worker
# If migrate will run soon, the next migrate job picks up the new mount automatically.
```

4. Confirm `/readyz` and that containers are not crash-looping on TLS assert.

## Missing or invalid CA

| Situation | Expected behaviour |
|-----------|-------------------|
| CA file missing on host / unreadable in container | Production API/worker refuse to boot (`sslrootcert` assert) |
| Wrong CA / hostname mismatch | Connection fails (verify-full); no silent downgrade |
| `sslmode=require` / `disable` / omitted in production | Boot fails (fail-closed assert) |

Do not set `rejectUnauthorized: false`, `sslmode=disable`, or `NODE_TLS_REJECT_UNAUTHORIZED=0`.
