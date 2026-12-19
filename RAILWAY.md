# Railway deployment

These are future steps. Creating services or adding domains can incur charges.

## 1. Prepare the source

Use a private repository containing the workspace root, pnpm-lock.yaml, pnpm-workspace.yaml, the credential-free .npmrc, apps, packages, docker and both Railway JSON files. Review staged files and history for secrets first. Exclude .env files, local dependencies, Docker volumes, keys and database exports. Keep only the dummy .env.example template. Never add registry tokens to .npmrc.

Both [Dockerfiles](docker/) install their workspace dependencies from scratch with Node 22, pnpm 9.15.4 and a frozen lockfile. They build shared code before each application. No patching, host node_modules, local .next output or build-time database access is required.

## 2. Configure services before the first release

Once approved, use a dedicated Railway environment with PostgreSQL and two application services connected to the same source revision. Keep PostgreSQL private. Do not attach a development database or reuse local volumes. Stage settings before releasing. Use the repository root for both services, with no custom install, build or start overrides.

| Service | RAILWAY_DOCKERFILE_PATH | Public domain example | Deployment health path |
| --- | --- | --- | --- |
| API | docker/api.Dockerfile | api.example.com | /api/v1/health/ready |
| Web | docker/web.Dockerfile | app.example.com | / |

Set the Dockerfile variable and health path above for each service in the dashboard. Configure the API pre-deploy step from section 4 manually. The JSON files are legacy examples. Allow Railway to supply PORT. Leave API_PORT unset. Start with one always-on API replica because rate limits, realtime subscriptions and socket delivery are process-local.

Use the generated HTTPS domains or custom domains. The browser contacts only the web origin. Next.js forwards /api/v1/* and /socket.io to the configured API, including WebSocket upgrades. Access and refresh cookies are host-only, HttpOnly, Secure in production and SameSite=Lax. The access cookie covers /socket.io and the refresh cookie is restricted to /api/v1/auth. Retain these settings and the CSRF origin checks.

## 3. Set service variables

Replace both example domains. Enter values without quotes. Use Railway sealed variables for signing secrets. Generate **two different** cryptographically random values privately, for example with a password manager using 64 random hexadecimal characters each.

| API variable | Production value |
| --- | --- |
| NODE_ENV | production |
| DATABASE_URL | ${{Postgres.DATABASE_URL}} using the actual database service name |
| JWT_ACCESS_SECRET | First private random value |
| JWT_REFRESH_SECRET | Second private random value |
| CORS_ORIGIN | https://app.example.com |
| WEB_ORIGIN | https://app.example.com |
| DEMO_MODE | false |
| ALLOW_SIMULATED_PAYMENTS | false |
| ALLOW_SANDBOX_DEMO_IN_PROD | false |

CORS_ORIGIN must match the browser origin exactly, with no path, wildcard or trailing slash. WEB_ORIGIN controls QR links. On the web service also set **NEXT_PUBLIC_API_URL** to **https://api.example.com/api/v1**. This is the fixed server-side rewrite destination. Use the API domain here, never the web domain. When Railway generates the web domain, update both API origin variables to that web origin and apply those changes before login. Rebuild web after changing it. Keep database credentials and signing keys out of the web service and out of build arguments.

## 4. Release and verify

1. Back up any existing target database. Start PostgreSQL first, then API. The API pre-deploy command is `./node_modules/.bin/prisma migrate deploy --schema=prisma/schema.prisma` from /app/apps/api before startup. Stop on migration failure. Never use reset, db push or development migrations. Verify migration status with `./node_modules/.bin/prisma migrate status --schema=prisma/schema.prisma` in the API container.
2. Confirm /api/v1/health/ready returns HTTP 200 with database connected and /api/v1/health/live reports both demo flags false. Expect 404 for /api/v1/auth/demo-personas and 401 for unauthenticated /api/v1/auth/me.
3. Release web and check / and /login. With an authorized account verify sign-in, refresh, logout and a restricted page. Inspect browser network activity for credentialed HTTPS requests, a Socket.IO upgrade to wss://app.example.com/socket.io and live updates across sessions. Check allowed and denied origins. Verify independent clients have independent rate limits behind the edge before opening traffic. Do not blindly trust forwarded headers.
4. Monitor application errors and readiness separately after deployment. Railway health checks gate releases. Roll back to a compatible image if necessary and review database compatibility before doing so.

## Isolated demonstration only

Use a separate project, database, secrets and web origin with no production access or customer data. Keep NODE_ENV=production. Only there set DEMO_MODE, ALLOW_SIMULATED_PAYMENTS and ALLOW_SANDBOX_DEMO_IN_PROD to true. After migration, verify the target database and run `./node_modules/.bin/tsx prisma/seed.ts` **once** in the isolated API container. Never include seeding in a release command. Demo personas allow access without passwords.

A fresh production database has no provisioned users. Real accounts and memberships require secure provisioning. Only simulated payments are implemented, so production checkout cannot take real payments.

References: [Railway build configuration](https://docs.railway.com/builds/build-configuration), [service configuration](https://docs.railway.com/config-as-code/reference), [PostgreSQL](https://docs.railway.com/databases/postgresql), [variables](https://docs.railway.com/variables), [networking](https://docs.railway.com/networking/public-networking/specs-and-limits) and [health checks](https://docs.railway.com/deployments/healthchecks).
