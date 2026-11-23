# Tredeva Puja

Booking platform for pujas, temple chadawa and recorded puja library. Web first, then
customer and pandit mobile apps. The step-by-step plan is in
[`docs/EXECUTION_PLAN.md`](docs/EXECUTION_PLAN.md).

## Repository layout

```
backend/    NestJS API and BullMQ worker (own package.json, Dockerfile)
frontend/   Next.js web app (own package.json, Dockerfile)
infra/      docker compose files, Caddyfile, VM scripts, Supabase migrations
docs/       execution plan and decisions
.github/    CI, deploy workflows, Dependabot
Makefile    local infra shortcuts
```

`backend/` and `frontend/` are independent npm projects. There is deliberately no root
workspace: run `npm ci` inside each.

## Run locally

Requirements: Node 22, Docker (with the compose plugin), make.

```bash
make dev-up                      # Postgres+PostGIS :5432 and Redis :6379

cd backend && npm ci && npm run start:dev      # API on http://localhost:4000
cd frontend && npm ci && npm run dev           # web on http://localhost:3000
```

Copy each app's `.env.example` to `.env` and point it at the local services:
`DATABASE_URL=postgresql://tredeva:tredeva@localhost:5432/tredeva_dev`,
`REDIS_URL=redis://localhost:6379`. Stop with `make dev-down` (`make dev-reset` also wipes data).
`make help` lists everything.

## How the pieces connect

```
Browser -> Cloudflare (CDN, WAF, SSL) -> Caddy on the Oracle ARM VM
                                           |-- web  (Next.js, :3000)
                                           '-- api  (NestJS, :4000) -- Redis (BullMQ, cache, sockets)
                                                     |
                                                     '-- Supabase Postgres + Storage (pooler :6543)
Firebase Auth: the web app signs users in; the API verifies the Firebase ID token.
```

- All business writes go through the NestJS API. The web app never writes to Supabase directly.
- Staging and production run the same compose stack from `infra/`, one environment per VM.
- GitHub Actions: pull requests run lint, typecheck, tests and build the arm64 images without
  pushing. A merge to `main` pushes images to GHCR and deploys to staging over SSH. Production is a
  manually triggered, reviewer-approved promotion of a SHA that is already on staging.

Details: [`infra/README.md`](infra/README.md) (VM, Cloudflare, deploys) and
[`.github/README.md`](.github/README.md) (secrets and variables).

## Configuration

The domain is not hardcoded anywhere: infrastructure reads `APP_DOMAIN` (and the derived
`WEB_HOST` / `API_HOST`) from the VM's `.env`. See [`infra/.env.example`](infra/.env.example).
