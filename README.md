# Swiggy Occasion

Modular monolith MVP for campus event food preordering and vendor management. See [PLAN.md](./PLAN.md) for the full approved architecture and Stitch UI mapping.

For Railway, follow the [two-service deployment guide](./RAILWAY.md) and keep the demo database separate from production.

## Local development

Use Node 22, Corepack (pnpm 9.15.4), Docker Compose v2 and a non-synced workspace. Start with .env.example as .env at the root for Compose and as apps/api/.env for Prisma and the API. Generate three independent random hex values for the database password and two signing secrets. Replace all REPLACE_WITH_RANDOM_ placeholders, including the password in DATABASE_URL. Keep the database settings in sync. Set NEXT_PUBLIC_API_URL in apps/web/.env.local if overriding the local API address. Never overwrite existing credentials.

```sh
corepack pnpm install --frozen-lockfile
docker compose up -d postgres
corepack pnpm db:generate
corepack pnpm db:migrate:deploy
corepack pnpm --filter @swiggy-occasion/shared build
# Optional, only on a fresh local demo database
corepack pnpm db:seed
corepack pnpm dev
```

Open [the web app](http://localhost:3000), [API docs](http://localhost:4000/api/docs) or [database readiness](http://localhost:4000/api/v1/health/ready). Demo identities and simulated payments are for isolated demonstrations only.

## Verification

Use fresh, disposable PostgreSQL 16 databases with names ending in `_test`. Export DATABASE_URL in the shell before migrations, seeding or tests. Check the database name in Prisma output. Never reset a shared database.

1. Run `corepack pnpm db:migrate:deploy` and `corepack pnpm db:seed`. Run `corepack pnpm api:generate` and rebuild the shared package. Check the generated OpenAPI and TypeScript changes together.
2. Run `corepack pnpm --filter @swiggy-occasion/api test:phase1`, then repeat for test:phase2 and test:phase3 in sequence.
3. Point DATABASE_URL at a second fresh test database, migrate and seed it. Install Chrome. Export NEXT_PUBLIC_API_URL as `http://localhost:4599/api/v1` and run `corepack pnpm --filter @swiggy-occasion/web build` before `corepack pnpm --filter @swiggy-occasion/web test:phase4`. The suite includes Phase 5 cross-role coverage. Leave ports 3599 and 4599 free. The API address is compiled into browser code.
4. Restore the normal API URL, then run `corepack pnpm build`, `corepack pnpm typecheck` and `corepack pnpm audit`.

## Production Compose

Use a separate ignored .env.production file. Set POSTGRES_DB, POSTGRES_USER and a random POSTGRES_PASSWORD. Match them in DATABASE_URL using host `postgres` and port 5432 with URL-encoded credentials. Use a unique POSTGRES_VOLUME per deployment. Generate independent random JWT_ACCESS_SECRET and JWT_REFRESH_SECRET values of at least 32 characters each.

Set WEB_ORIGIN to the public HTTPS web origin, include it in CORS_ORIGIN and set NEXT_PUBLIC_API_URL to the public HTTPS API base including /api/v1 before building. Proxy the web and API ports (WEB_PORT and API_PORT, default 3000 and 4000) behind TLS, restrict direct access and support Socket.IO upgrades. Keep DEMO_MODE, ALLOW_SIMULATED_PAYMENTS and ALLOW_SANDBOX_DEMO_IN_PROD explicitly false. The server rejects enabled demo or simulation flags in production without the sandbox override. No real payment processor is included.

```sh
docker compose --env-file .env.production -f docker-compose.prod.yml up --build --wait
docker compose --env-file .env.production -f docker-compose.prod.yml ps -a
```

Back up existing data before deployment. The migration job must exit successfully before the API starts. Verify healthy PostgreSQL, API and web services, HTTP 200 for /api/v1/health/ready and the web home page, 401 for unauthenticated /api/v1/auth/me and 404 for /api/v1/auth/demo-personas. Stop with the same Compose options and `down` to preserve data.
