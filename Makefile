# Tredeva Puja - developer shortcuts. Run `make help`.
# backend/ and frontend/ are independent npm projects; this Makefile only wraps
# the local infrastructure (Postgres+PostGIS, Redis) and repo-level checks.

DEV_COMPOSE := docker compose -f infra/docker-compose.dev.yml

.DEFAULT_GOAL := help

.PHONY: help emulators dev-up dev-down dev-reset dev-logs dev-ps dev-psql validate lint-scripts

help: ## Show this help
	@awk 'BEGIN {FS = ":.*## "} /^[a-zA-Z_-]+:.*## / {printf "  \033[36m%-14s\033[0m %s\n", $$1, $$2}' $(MAKEFILE_LIST)

# Firebase Auth Emulator for local sign-in without touching the real project (dev only).
# Backend:  FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 and FIREBASE_PROJECT_ID=$(FIREBASE_PROJECT)
# Frontend: NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_URL=http://127.0.0.1:9099
FIREBASE_PROJECT ?= tredev-53985
emulators: ## Start the Firebase Auth Emulator (UI on http://127.0.0.1:4040)
	npx --yes firebase-tools@15.37.0 emulators:start --only auth --project $(FIREBASE_PROJECT) --config infra/firebase/firebase.json

dev-up: ## Start local Postgres (PostGIS) and Redis, wait until healthy
	$(DEV_COMPOSE) up -d --wait
	@echo ""
	@echo "Postgres: postgresql://tredeva:tredeva@localhost:5432/tredeva_dev"
	@echo "Redis:    redis://localhost:6379"

dev-down: ## Stop local services (data is kept)
	$(DEV_COMPOSE) down

dev-reset: ## Stop local services and DELETE their data volumes
	$(DEV_COMPOSE) down -v

dev-logs: ## Follow local service logs
	$(DEV_COMPOSE) logs -f --tail 100

dev-ps: ## Show local service status
	$(DEV_COMPOSE) ps

dev-psql: ## Open psql in the local Postgres container
	$(DEV_COMPOSE) exec postgres psql -U tredeva -d tredeva_dev

validate: ## Validate compose files (needs docker) and run shellcheck if installed
	$(DEV_COMPOSE) config -q
	@cp infra/.env.example infra/.env.validate && sed -i.bak 's/=CHANGE_ME/=x/' infra/.env.validate \
		&& docker compose --env-file infra/.env.validate -f infra/docker-compose.yml config -q; \
		status=$$?; rm -f infra/.env.validate infra/.env.validate.bak; exit $$status
	@$(MAKE) --no-print-directory lint-scripts

lint-scripts: ## shellcheck + bash -n on infra/scripts
	@for f in infra/scripts/*.sh; do bash -n "$$f" || exit 1; done
	@if command -v shellcheck >/dev/null 2>&1; then shellcheck -x infra/scripts/*.sh && echo "shellcheck OK"; else echo "shellcheck not installed; skipped"; fi
