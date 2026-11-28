# REQ-OPS-05 — Verified Supabase TLS (Compose) verification

Verification for [issue #54](https://github.com/st998814/LOL-Custom-Game-Logger/issues/54) on branch `feat/54-req-ops-05-supabase-tls`.

**Scope:** repository configuration + automated checks only.  
**Does not** claim Workstream B live EC2 acceptance (B6.4 Prisma `SELECT 1`, B7 stack up, laptop-off).

## Acceptance (repo)

- [x] Production fail-closed TLS assert (`sslmode=verify-full` + readable `sslrootcert`) in `server/src/db/pgTls.ts`
- [x] `api` / `worker` / `migrate` mount CA at `/run/certs/supabase-ca.crt` and set `NODE_EXTRA_CA_CERTS`
- [x] `bot` / `caddy` have no DB URLs and no CA mount
- [x] Env templates document `SUPABASE_CA_HOST_PATH` + SSL query params
- [x] Operator docs: install, rotation, safe validation, troubleshooting
- [ ] Live EC2: CA installed, URLs updated, Prisma read-only query, migrate dry-run config — **operator B6.4**

## Commands run (repo)

Date: 2026-11-28 · Host: developer laptop (not production EC2)

### Unit tests

```bash
cd server && env -u DATABASE_URL -u AGENT_API_KEY -u ADMIN_API_TOKEN npm test
```

| Result | Detail |
|--------|--------|
| Pass | 21 files / **181** tests (includes `pgTls.test.ts`) |

### Compose config (dummy env-file — no host `.env` dump)

```bash
# Create a throwaway CA file + env-file with placeholder credentials, then:
docker compose --env-file <dummy> --profile migrate config --quiet
```

| Check | Result |
|-------|--------|
| `config --quiet` | Pass |
| api/worker/migrate: `NODE_EXTRA_CA_CERTS` + CA target `/run/certs/supabase-ca.crt` | Pass |
| api/worker/migrate URLs include `sslmode=verify-full` | Pass (dummy env) |
| bot DB/CA references | **0** hits |

Prefer `--quiet` or redaction; never paste real `DATABASE_URL` into logs.

### Image build (`linux/arm64`)

```bash
docker build --platform linux/arm64 -t lol-ledger-server:local-arm64-tls ./server
```

| Result | **Not completed on laptop** — cross-build via QEMU ran >8 minutes with no finish; deferred to native `t4g` EC2 build (Workstream B). TLS changes do not alter Dockerfile layers beyond runtime mount/env. |

## EC2-only (not claimed here)

| Check | Owner |
|-------|--------|
| Host CA at `/etc/lol-ledger/certs/supabase-ca.crt` | Operator B6.4 |
| Append SSL params to real `DATABASE_URL` / `DIRECT_URL` (edit `.env`; do not overwrite blindly) | Operator B6.4 |
| `docker compose exec api test -r /run/certs/supabase-ca.crt` | Operator after containers exist |
| Prisma read-only `SELECT 1` with verify-full against production Supabase | Operator B6.4 |
| Migrate job TLS (config + non-destructive `migrate deploy` when B7 allows) | Operator B7 |
| Invalid CA / hostname failure observed live | Operator negative check |

## Related

- Playbook: [aws-ec2-compose-deploy.md](../../05-knowledge/playbooks/aws-ec2-compose-deploy.md)
- CA guide: [deploy/certs/README.md](../../../deploy/certs/README.md)
- Parent Workstream A: [REQ-OPS-05-workstream-a-verification.md](./REQ-OPS-05-workstream-a-verification.md)
