# Deploy artifacts (Caddy + Compose)

## Caddyfile

[`Caddyfile`](./Caddyfile) terminates TLS and reverse-proxies **only** the public allowlist to `api:7871`.

| Public (via Caddy) | Not public (404 at edge) |
|--------------------|---------------------------|
| `GET /healthz`, `GET /readyz` | `GET /` |
| `POST /api/events` | `/api/admin/*` |
| `GET /api/user/status` | `/api/stats`, `/api/stats/*` |
| `POST /api/user/link` | `POST /api/user/link/complete` |
| `POST /api/user/register/link` (deprecated) | `POST /api/user/register/link/complete` |

Bot traffic uses Docker DNS `http://api:7871/api/` and never needs these paths on the public hostname.

Compose injects `DOMAIN` (see root `docker-compose.yml`). Ports **80** (ACME HTTP-01 + redirect) and **443** are published; API `7871` is not.

## Validate configuration

From the repo root (does not need the full stack up):

```bash
docker run --rm \
  -e DOMAIN=ledger.example.com \
  -v "$PWD/deploy/Caddyfile:/etc/caddy/Caddyfile:ro" \
  caddy:2.8.4-alpine \
  caddy validate --config /etc/caddy/Caddyfile
```

Or via Compose (starts a one-shot caddy container on the project network):

```bash
DOMAIN=ledger.example.com docker compose run --rm --no-deps caddy \
  caddy validate --config /etc/caddy/Caddyfile
```

Expect: `Valid configuration`.

## Secrets & one-shot migrations

1. Copy [`.env.example`](../.env.example) → `.env` on the host and fill real values (gitignored).
2. Install the Supabase Project CA and set `SUPABASE_CA_HOST_PATH` — see [certs/README.md](./certs/README.md).
3. Ensure `DATABASE_URL` and `DIRECT_URL` include `sslmode=verify-full&sslrootcert=/run/certs/supabase-ca.crt`.
4. Confirm least-privilege: bot/caddy never receive `DATABASE_URL` / `DIRECT_URL` or the CA mount; `DIRECT_URL` is migrate-only.
5. Apply schema **once** (or after new migrations), not on every worker restart:

```bash
docker compose --profile migrate run --rm migrate
```

This runs `npx prisma migrate deploy` in the Server image with `DIRECT_URL` only (Prisma 7 `prisma.config.ts`). The migrate service mounts the same CA and sets `NODE_EXTRA_CA_CERTS`.

6. Then start the long-running stack:

```bash
docker compose up -d --build
```

### Safe config checks (do not print passwords)

```bash
docker compose --profile migrate config --quiet

# Redacted peek at TLS wiring only
docker compose --profile migrate config 2>/dev/null \
  | sed -E 's#(postgresql://)[^@]+@#\1REDACTED@#g' \
  | grep -E 'NODE_EXTRA_CA_CERTS|/run/certs/supabase-ca|sslmode|^  (api|worker|migrate|bot):'
```

Prefer `--quiet` over dumping full `docker compose config` when `.env` holds real credentials.

## Local notes

- `DOMAIN=localhost` uses Caddy’s local/automatic HTTPS behaviour; for a real public host, set DNS A/AAAA to the EC2 instance first (Workstream B).
- Certificate state persists in the Compose volume `caddy_data`.
- Postgres TLS CA lifecycle (install / rotate / troubleshoot): [certs/README.md](./certs/README.md).
