## What and why

<!-- One or two sentences. Link the plan item / issue. -->

## Checklist (definition of done, plan section 7)

- [ ] Typed, linted, no secrets in code
- [ ] Tests added or updated (unit; integration for payment/webhook paths)
- [ ] Data changes: migration + rollback note, indexes, RLS deny policy
- [ ] Ops: request-ID logs, metrics, Sentry; alert if money or SLA is involved
- [ ] Security: input validation, authorization check, rate limit on sensitive endpoints
- [ ] i18n: Hindi and English strings
- [ ] Docs: OpenAPI updated; runbook entry if it can page someone

## Infra / deploy impact

- [ ] No new env vars, **or** `infra/.env.example`, `infra/docker-compose.yml` and `.github/README.md` are updated
- [ ] New `NEXT_PUBLIC_*` variable? Added as a build arg in the web Dockerfile and in `deploy.yml`
- [ ] Safe to roll back to the previous image tag (migrations are backward compatible)

## How I tested it

<!-- Commands run, screenshots for UI changes. -->
