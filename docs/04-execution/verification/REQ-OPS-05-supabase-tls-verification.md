# REQ-OPS-05 — Verified Supabase TLS (Compose) verification

Verification for [issue #54](https://github.com/st998814/LOL-Custom-Game-Logger/issues/54) and [PR #55](https://github.com/st998814/LOL-Custom-Game-Logger/pull/55) on branch `feat/54-req-ops-05-supabase-tls`.

**Scope:** repository configuration + automated checks only.  
**Does not** claim Workstream B live EC2 acceptance (B6.4 Prisma `SELECT 1`, non-destructive `prisma migrate status`, B7 stack up, laptop-off). Production migrations and production stack startup are **not** executed in this PR.

## Acceptance (repo)

- [x] Production fail-closed TLS assert (`sslmode=verify-full` + readable regular-file `sslrootcert`) in `server/src/db/pgTls.ts`
- [x] Migration-specific TLS preflight (`server/src/db/migratePreflight.ts` via `npm run migrate:deploy`) enforces `DIRECT_URL` + regular-file CA before `prisma migrate deploy`
- [x] Real `pg.Client` URL-only `verify-full` TLS handshake tests (trusted CA, untrusted CA, hostname mismatch) in `server/src/db/pgTls.handshake.test.ts`
- [x] `api` / `worker` / `migrate` use long-syntax CA bind mounts (`read_only: true`, `create_host_path: false`) at `/run/certs/supabase-ca.crt` and set `NODE_EXTRA_CA_CERTS`
- [x] `bot` / `caddy` have no DB URLs and no CA mount
- [x] Env templates document `SUPABASE_CA_HOST_PATH` + SSL query params
- [x] Operator docs: regular-file CA preflight, `sslrootcert` vs `NODE_EXTRA_CA_CERTS` responsibilities, Prisma CLI migration compatibility, rotation, safe validation, troubleshooting
- [ ] Live EC2 acceptance gate (before B7): production images + real Supabase CA + non-destructive `prisma migrate status` — **operator B6.4**

## Commands run (repo)

Date: 2026-12-03 · Host: developer laptop (not production EC2)

### Full server test suite (unit + real `pg` TLS handshake tests)

```bash
cd server && env -u DATABASE_URL npm test
```

| Result | Detail |
|--------|--------|
| Pass | **22 test files passed (22) / 189 tests passed (189)** (includes `pgTls.test.ts` and `pgTls.handshake.test.ts`) |

### Real `pg` TLS `verify-full` handshake tests (targeted)

```bash
cd server && env -u DATABASE_URL npx vitest run src/db/pgTls.handshake.test.ts
```

| Result | Detail |
|--------|--------|
| Pass | **1 test file passed (1) / 3 tests passed (3)** — trusted CA + matching hostname passes; untrusted CA rejected; hostname mismatch rejected |

### Migration TLS preflight CLI fail-closed check

```bash
cd server && env -u DIRECT_URL npm run migrate:preflight
```

| Result | Detail |
|--------|--------|
| Pass (expected fail-closed) | Exited with code `1`: `Production migration TLS is fail-closed: DIRECT_URL is required` |

### Compose config (dummy env + temporary regular file — no host `.env` dump)

```bash
TMP_CA=$(mktemp) && \
  SUPABASE_CA_HOST_PATH="$TMP_CA" \
  DATABASE_URL="postgresql://u:p@h:6543/db?sslmode=verify-full&sslrootcert=/run/certs/supabase-ca.crt" \
  DIRECT_URL="postgresql://u:p@h:5432/db?sslmode=verify-full&sslrootcert=/run/certs/supabase-ca.crt" \
  AGENT_API_KEY="dummy" ADMIN_API_TOKEN="dummy" TG_BOT_API_TOKEN="dummy" \
  docker compose --profile migrate config --quiet && rm -f "$TMP_CA"
```

| Check | Result |
|-------|--------|
| `config --quiet` | Pass (`compose config: OK`) |
| `api`/`worker`/`migrate`: `target: /run/certs/supabase-ca.crt`, `read_only: true`, `create_host_path: false` | Pass |
| `bot`/`caddy`: DB/CA references | **0** hits |

Prefer `--quiet` or redaction; never paste real `DATABASE_URL` into logs.

### Image build (`linux/arm64`)

```bash
docker build --platform linux/arm64 -t lol-ledger-server:local-arm64-tls ./server
```

| Result | **Not completed on laptop** — cross-build via QEMU ran >8 minutes with no finish; deferred to native `t4g` EC2 build (Workstream B). |

## Changed files on branch (`feat/54-req-ops-05-supabase-tls`)

- `.env.example`
- `.gitignore`
- `deploy/README.md`
- `deploy/certs/README.md`
- `docker-compose.yml`
- `docs/01-architecture/Database.md`
- `docs/04-execution/verification/REQ-OPS-05-supabase-tls-verification.md`
- `docs/05-knowledge/playbooks/aws-ec2-compose-deploy.md`
- `server/.env.example`
- `server/package.json`
- `server/src/db/migratePreflight.ts`
- `server/src/db/pgTls.handshake.test.ts`
- `server/src/db/pgTls.test.ts`
- `server/src/db/pgTls.ts`
- `server/src/db/prisma.ts`

## EC2-only Acceptance Gate (before B7 — not claimed here)

| Check | Owner |
|-------|--------|
| Host CA regular-file preflight (`test -f` && `test -r` on `/etc/lol-ledger/certs/supabase-ca.crt`) | Operator B6.4 |
| Append SSL params to real `DATABASE_URL` / `DIRECT_URL` (edit `.env`; do not overwrite blindly) | Operator B6.4 |
| Production image connectivity check (`api`/`worker` Prisma read-only `SELECT 1` with `verify-full` against production Supabase) | Operator B6.4 |
| Non-destructive migration connectivity/status check (`docker compose --profile migrate run --rm migrate sh -lc "npm run migrate:preflight && npx prisma migrate status"`) | Operator B6.4 |
| Live Supabase negative TLS check (optional spot-check if desired alongside automated `pgTls.handshake.test.ts`) | Operator B6.4 |

## Related

- PR: [#55](https://github.com/st998814/LOL-Custom-Game-Logger/pull/55)
- Playbook: [aws-ec2-compose-deploy.md](../../05-knowledge/playbooks/aws-ec2-compose-deploy.md)
- CA guide: [deploy/certs/README.md](../../../deploy/certs/README.md)
- Parent Workstream A: [REQ-OPS-05-workstream-a-verification.md](./REQ-OPS-05-workstream-a-verification.md)
