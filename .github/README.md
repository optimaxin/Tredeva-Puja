# CI/CD

| Workflow | Trigger | What it does |
|---|---|---|
| `workflows/ci.yml` | pull request | backend and frontend jobs in parallel (lint, typecheck, test, build; backend e2e), then both Docker images built for `linux/arm64` **without pushing**, `docker compose config` on the dev and prod files, Caddyfile validation, shellcheck, and a non-blocking `npm audit --omit=dev --audit-level=high` report |
| `workflows/deploy.yml` | push to `main` | build and push arm64 images to GHCR tagged with the commit SHA, then deploy to the **staging** Environment over SSH |
| `workflows/deploy.yml` | manual (`workflow_dispatch`, input `image_tag`) | deploy that SHA to the **production** Environment. Required reviewers on the Environment are the manual approval |
| `actions/deploy-ssh` | used by both | uploads `infra/` files, runs `infra/scripts/deploy.sh` on the VM, smoke-tests the public URLs |

Both `backend/` and `frontend/` must expose these npm scripts: `lint`, `typecheck`, `test`, `build`
(`test:e2e` for the backend). The Dockerfile build context is each project's own folder.

## Production promotion

Run **Actions > Deploy > Run workflow**, enter the commit SHA that is live and verified on staging.
GitHub waits for a reviewer to approve the `production` Environment, then:
1. checks the api image for that SHA exists (it is promoted as-is, not rebuilt),
2. rebuilds only the web image with the production `NEXT_PUBLIC_*` values (Next.js bakes them in at
   build time) and tags it `<sha>-production`,
3. deploys both to the production VM.

## One-time GitHub setup

### Environments (Settings > Environments)
Create `staging` and `production`. On `production`, enable **Required reviewers** (and optionally
"Prevent self-review" and a deployment branch rule of `main`).

### Secrets (per Environment, so staging and production can point at different VMs)
| Secret | Value |
|---|---|
| `SSH_HOST` | VM public IP or hostname (use the IP or an unproxied DNS name; Cloudflare-proxied names cannot carry SSH) |
| `SSH_USER` | `deploy` |
| `SSH_KEY` | private key (ed25519) whose public half is in the VM's `deploy` authorized_keys. Generate a dedicated key: `ssh-keygen -t ed25519 -f tredeva_deploy -C github-actions` |
| `SSH_KNOWN_HOSTS` | output of `ssh-keyscan -t ed25519 <vm-ip>`, taken from a network you trust. It pins the host key so the deploy cannot be redirected |
| `GHCR_PULL_TOKEN` | *optional.* Classic PAT with `read:packages` for the VM to pull images. If unset, the workflow's `GITHUB_TOKEN` is used, which works when the packages belong to this repository |

### Variables (per Environment)
| Variable | Example | Notes |
|---|---|---|
| `WEB_URL` | `https://staging.example.com` | public URL, used for the smoke test and the deployment link |
| `API_URL` | `https://api-staging.example.com` | smoke test hits `/health/live` |
| `SSH_PORT` | `22` | optional |
| `GHCR_PULL_USER` | | optional; the owner of `GHCR_PULL_TOKEN`. Defaults to the actor |
| `NEXT_PUBLIC_APP_URL` | same as `WEB_URL` | build-time, public by design |
| `NEXT_PUBLIC_API_URL` | same as `API_URL` | build-time |
| `NEXT_PUBLIC_FIREBASE_API_KEY`, `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`, `NEXT_PUBLIC_FIREBASE_PROJECT_ID`, `NEXT_PUBLIC_FIREBASE_APP_ID`, `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID`, `NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET` | from the Firebase web app | build-time |
| `CSP_REPORT_URI` | optional | build-time (consumed by the web Dockerfile) |

The domain itself is not a GitHub variable: `APP_DOMAIN`, `WEB_HOST`, `API_HOST` and all runtime
secrets (`DATABASE_URL`, `REDIS_PASSWORD`, ...) live in `/opt/tredeva/app/.env` on the VM, so no
application secret passes through GitHub. If the web Dockerfile declares an `ARG` that is not listed in
`deploy.yml`, add it to both build-args blocks.

### Repository settings
- Settings > Actions > General > Workflow permissions: **Read repository contents** (jobs request
  `packages: write` themselves).
- After the first image push, open the package (Profile > Packages) and make sure it is linked to
  this repository, so `GITHUB_TOKEN` can pull it. Private packages stay private.
- Branch protection on `main`: require the CI jobs `Backend`, `Frontend`, `Docker image (api|web)`
  and `Infra` to pass.

## Notes
- Actions are pinned to major versions; Dependabot (`dependabot.yml`) keeps them, the npm
  projects, Dockerfile base images and the compose images current.
- `deploy.yml` assumes CI already passed on the PR. Add `needs:` on a test job if you allow
  direct pushes to `main`.
- Staging and production should be separate VMs. A second Oracle account/VM or the Phase 12 scale-out covers that.
