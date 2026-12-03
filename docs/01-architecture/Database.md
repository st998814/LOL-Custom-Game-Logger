# Database — Data tier

PostgreSQL is the **data tier**. It is reachable **only from the application tier** (`server/`) via Prisma. Presentation (`frontend/bot/`) and the edge agent (`capture_agent/`) must never hold `DATABASE_URL`.

See [SystemArchitecture.md](SystemArchitecture.md) §8 for entity overview.

## Hosting

Development uses **Supabase** (managed PostgreSQL). Any Postgres 14+ provider works as long as you supply compatible connection strings.

## Connection strings

Configure in `server/.env` (laptop) or host `.env` (Compose / EC2). Both are gitignored.

```env
# Runtime — transaction pooler (port 6543)
DATABASE_URL="postgresql://postgres.[project-ref]:[PASSWORD]@aws-0-[region].pooler.supabase.com:6543/postgres?pgbouncer=true"

# Migrations — direct / session connection (port 5432)
DIRECT_URL="postgresql://postgres.[project-ref]:[PASSWORD]@aws-0-[region].pooler.supabase.com:5432/postgres"
```

Copy both from **Supabase → Project Settings → Database → Connect**.

| Variable | Consumer | Notes |
|----------|----------|-------|
| `DATABASE_URL` | `src/db/prisma.ts` (API + worker) | Use pooler port **6543** with `?pgbouncer=true` |
| `DIRECT_URL` | `prisma.config.ts` (migrations only) | Use port **5432**; transaction pooler cannot take advisory locks |

URL-encode special characters in passwords, or paste pre-built strings from the Supabase dashboard.

### Production Compose — verified TLS

On EC2, append verified-TLS params and mount the Supabase Project CA (see [deploy/certs/README.md](../../deploy/certs/README.md) and root [`.env.example`](../../.env.example)):

```env
DATABASE_URL="...&sslmode=verify-full&sslrootcert=/run/certs/supabase-ca.crt"
DIRECT_URL="...&sslmode=verify-full&sslrootcert=/run/certs/supabase-ca.crt"
SUPABASE_CA_HOST_PATH=/etc/lol-ledger/certs/supabase-ca.crt
```

When `NODE_ENV=production`, `src/db/pgTls.ts` fails closed unless `sslmode=verify-full` is set and `sslrootcert` is a readable regular file. Migrations run `src/db/migratePreflight.ts` (`npm run migrate:deploy`) to enforce the same policy on `DIRECT_URL` before `prisma migrate deploy`. Keep the URL-only TLS configuration for `PrismaPg` (`sslrootcert` + `sslmode=verify-full` govern `pg` verification; `NODE_EXTRA_CA_CERTS` extends Node/Prisma CLI trust without enforcing `verify-full` on its own). Do not use `rejectUnauthorized: false` or `sslmode=disable`.

## Schema ownership

| Artifact | Path |
|----------|------|
| Prisma schema | `server/prisma/schema.prisma` |
| Migrations | `server/prisma/migrations/` |
| Generated client | `server/generated/prisma/` (run `npx prisma generate`; gitignored) |
| Runtime client | `server/src/db/prisma.ts` |

This project uses **Prisma 7**:

- Migration URL is in `server/prisma.config.ts` (`DIRECT_URL`), not in `schema.prisma`.
- Runtime uses `@prisma/adapter-pg` with `DATABASE_URL`.

Do **not** follow Supabase’s generic `prisma init` template that puts `url` / `directUrl` inside `schema.prisma` — that conflicts with this setup.

## Bootstrap (new database)

From `server/` (local laptop):

```bash
npm install
npx prisma generate
npx prisma migrate deploy
```

On the Compose / EC2 host, use the **one-shot migrate profile** (does not run on worker restart):

```bash
# Requires DIRECT_URL in host `.env` — see root `.env.example`
docker compose --profile migrate run --rm migrate
```

`DIRECT_URL` is passed only to that job. Long-running `api` / `worker` use `DATABASE_URL` only.

Existing migrations (applied in order):

| Migration | Purpose |
|-----------|---------|
| `20260128143135_first_prisma_migration` | `matches`, `players`, `match_players` |
| `20260213135140_game_id_bigint_to_int` | `game_id` BIGINT → INTEGER |
| `20260308095640_add_raw_events` | `raw_events` queue + `RawEventStatus` enum |

Verify:

```bash
npx prisma studio
```

## Core tables

| Table | Model | Purpose |
|-------|-------|---------|
| `raw_events` | `RawEvent` | Async ingest queue (`PENDING` → `PROCESSED` / `FAILED`) |
| `matches` | `Match` | One row per custom duel (`game_id` PK) |
| `players` | `Player` | Identity (`puuid`, `game_name`, `tag_line`) |
| `match_players` | `MatchPlayer` | Per-participant stats; unique `(game_id, team_id)` enforces 1v1 |

## Day-to-day commands

```bash
cd server

npx prisma generate          # After schema.prisma changes
npx prisma migrate deploy    # Apply migrations to remote DB
npx prisma migrate dev         # Create new migration (local dev)
npx prisma studio              # GUI browser for data
npx prisma db pull --print     # Compare DB to schema (debug)
```

## Troubleshooting

| Error | Cause | Fix |
|-------|-------|-----|
| `P1000: Authentication failed` | Wrong password or `[YOUR-PASSWORD]` placeholder | Reset DB password in Supabase; update `.env` |
| Advisory lock / migration fails on 6543 | `DIRECT_URL` points at pooler | Use port **5432** for `DIRECT_URL` |
| `DATABASE_URL is not defined` | Missing `.env` | Create `server/.env` |
| Project frozen / connection timeout | Supabase free tier paused | Dashboard → **Restore project** |
| Empty `generated/prisma` | Client not generated | `npx prisma generate` |

## Data migration (optional)

If replacing a frozen Supabase project and you have a dump from the old DB:

```bash
pg_dump "$OLD_DIRECT_URL" --data-only \
  --table=matches --table=players --table=match_players --table=raw_events \
  > data.sql

psql "$NEW_DIRECT_URL" < data.sql
```

Skip for greenfield dev — `migrate deploy` on an empty DB is enough.

## Related docs

- [Dev bootstrap](../05-knowledge/playbooks/dev-bootstrap.md)
- [server/README.md](../../server/README.md)
- [server/docs/ARCHITECTURE.md](../../server/docs/ARCHITECTURE.md)
